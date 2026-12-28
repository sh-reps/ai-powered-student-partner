create table public.behavior_reports (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid references auth.users (id) on delete set null,
  description text not null check (char_length(trim(description)) between 1 and 10000),
  evidence_path text,
  status text not null default 'new'
    check (status in ('new', 'reviewing', 'resolved', 'dismissed')),
  resolution_notes text not null default '' check (char_length(resolution_notes) <= 5000),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.behavior_reports enable row level security;
grant select on public.behavior_reports to authenticated;
grant insert (submitted_by, description, evidence_path)
  on public.behavior_reports to authenticated;
grant update (status, resolution_notes, reviewed_by, reviewed_at)
  on public.behavior_reports to authenticated;

create policy "Reporters can read their own reports"
  on public.behavior_reports for select to authenticated
  using (
    public.is_active_user()
    and submitted_by = (select auth.uid())
  );
create policy "Main coordinators can read all reports"
  on public.behavior_reports for select to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['main_coordinator']::public.app_role[])
  );
create policy "Coordinators can submit behavior reports"
  on public.behavior_reports for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
    and submitted_by = (select auth.uid())
    and (
      evidence_path is null
      or evidence_path like ('reports/' || (select auth.uid())::text || '/%')
    )
  );
create policy "Main coordinators can review behavior reports"
  on public.behavior_reports for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['main_coordinator']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['main_coordinator']::public.app_role[])
  );

create table public.account_action_audit (
  id uuid primary key default gen_random_uuid(),
  target_user_id uuid not null,
  target_email text not null,
  action text not null check (action in ('suspend', 'reactivate', 'delete_requested', 'delete', 'delete_failed')),
  performed_by uuid references auth.users (id) on delete set null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.account_action_audit enable row level security;
grant select on public.account_action_audit to authenticated;

create policy "Main coordinators can read account action audit"
  on public.account_action_audit for select to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['main_coordinator']::public.app_role[])
  );

create function public.list_admin_accounts()
returns table (
  user_id uuid,
  email text,
  full_name text,
  department text,
  admission_year smallint,
  semester smallint,
  role public.app_role,
  is_suspended boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
    or not public.has_any_role(array['main_coordinator']::public.app_role[])
  then
    raise exception 'Main coordinator access is required.';
  end if;

  return query
    select p.id, u.email::text, p.full_name, p.department, p.admission_year,
      p.semester, r.role, p.is_suspended
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    join auth.users u on u.id = p.id
    order by p.full_name, u.email;
end;
$$;

revoke all on function public.list_admin_accounts() from public;
grant execute on function public.list_admin_accounts() to authenticated;

create function public.set_account_suspension(
  p_target_user_id uuid,
  p_suspend boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
  target_role public.app_role;
  active_admin_count integer;
begin
  if not public.is_active_user()
    or not public.has_any_role(array['main_coordinator']::public.app_role[])
  then
    raise exception 'Main coordinator access is required.';
  end if;

  if p_target_user_id = (select auth.uid()) then
    raise exception 'You cannot suspend your own account.';
  end if;

  select u.email::text, r.role
    into target_email, target_role
    from auth.users u
    join public.user_roles r on r.user_id = u.id
    where u.id = p_target_user_id;

  if target_email is null then
    raise exception 'The selected account does not exist.';
  end if;

  if p_suspend and target_role = 'main_coordinator' then
    perform 1
      from public.profiles p
      join public.user_roles r on r.user_id = p.id
      where r.role = 'main_coordinator'
        and not p.is_suspended
      order by p.id
      for update of p;

    select count(*) into active_admin_count
      from public.user_roles r
      join public.profiles p on p.id = r.user_id
      where r.role = 'main_coordinator'
        and not p.is_suspended
        and r.user_id <> p_target_user_id;
    if active_admin_count = 0 then
      raise exception 'At least one other active main coordinator must remain.';
    end if;
  end if;

  update public.profiles
    set is_suspended = p_suspend
    where id = p_target_user_id;

  insert into public.account_action_audit (
    target_user_id,
    target_email,
    action,
    performed_by
  )
  values (
    p_target_user_id,
    target_email,
    case when p_suspend then 'suspend' else 'reactivate' end,
    (select auth.uid())
  );
end;
$$;

revoke all on function public.set_account_suspension(uuid, boolean) from public;
grant execute on function public.set_account_suspension(uuid, boolean) to authenticated;

create function public.prepare_account_deletion(
  p_target_user_id uuid,
  p_actor_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_email text;
  target_role public.app_role;
  active_admin_count integer;
  pending_admin_deletions integer;
  syllabus_count integer;
  announcement_count integer;
  event_count integer;
  audit_id uuid;
begin
  if not exists (
    select 1
    from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where r.user_id = p_actor_user_id
      and r.role = 'main_coordinator'
      and not p.is_suspended
  ) then
    raise exception 'Main coordinator access is required.';
  end if;

  if p_target_user_id = p_actor_user_id then
    raise exception 'You cannot delete your own account.';
  end if;

  select u.email::text, r.role into target_email, target_role
    from auth.users u
    join public.user_roles r on r.user_id = u.id
    where u.id = p_target_user_id;

  if target_email is null then
    raise exception 'The selected account does not exist.';
  end if;

  if target_role = 'main_coordinator' then
    perform 1
      from public.profiles p
      join public.user_roles r on r.user_id = p.id
      where r.role = 'main_coordinator'
        and not p.is_suspended
      order by p.id
      for update of p;

    select count(*) into active_admin_count
      from public.user_roles r
      join public.profiles p on p.id = r.user_id
      where r.role = 'main_coordinator'
        and not p.is_suspended
        and r.user_id <> p_target_user_id;
    select count(*) into pending_admin_deletions
      from public.account_action_audit a
      join public.user_roles r on r.user_id = a.target_user_id
      where a.action = 'delete_requested'
        and r.role = 'main_coordinator'
        and a.target_user_id <> p_target_user_id;
    if active_admin_count - pending_admin_deletions <= 0 then
      raise exception 'At least one other active main coordinator must remain.';
    end if;
  end if;

  update public.syllabus_entries set created_by = p_actor_user_id
    where created_by = p_target_user_id;
  get diagnostics syllabus_count = row_count;

  update public.announcements set created_by = p_actor_user_id
    where created_by = p_target_user_id;
  get diagnostics announcement_count = row_count;

  update public.events set created_by = p_actor_user_id
    where created_by = p_target_user_id;
  get diagnostics event_count = row_count;

  insert into public.account_action_audit (
    target_user_id,
    target_email,
    action,
    performed_by,
    details
  )
  values (
    p_target_user_id,
    target_email,
    'delete_requested',
    p_actor_user_id,
    jsonb_build_object(
      'syllabus_records_reassigned', syllabus_count,
      'announcements_reassigned', announcement_count,
      'events_reassigned', event_count
    )
  )
  returning id into audit_id;

  return audit_id;
end;
$$;

revoke all on function public.prepare_account_deletion(uuid, uuid) from public, anon, authenticated;
grant execute on function public.prepare_account_deletion(uuid, uuid) to service_role;

create function public.complete_account_deletion(
  p_audit_id uuid,
  p_succeeded boolean,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.account_action_audit
    set action = case when p_succeeded then 'delete' else 'delete_failed' end,
        details = details || case
          when p_succeeded then jsonb_build_object('completed_at', now())
          else jsonb_build_object('error', left(coalesce(p_error, 'Unknown deletion error.'), 1000))
        end
    where id = p_audit_id
      and action = 'delete_requested';

  if not found then
    raise exception 'No pending account deletion audit entry was found.';
  end if;
end;
$$;

revoke all on function public.complete_account_deletion(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.complete_account_deletion(uuid, boolean, text) to service_role;

create policy "Report owners and main coordinators can read evidence"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and (storage.foldername(name))[1] = 'reports'
    and public.is_active_user()
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or public.has_any_role(array['main_coordinator']::public.app_role[])
    )
  );
create policy "Coordinators can upload report evidence"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-partner-attachments'
    and (storage.foldername(name))[1] = 'reports'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  );
create policy "Report owners and main coordinators can delete evidence"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and (storage.foldername(name))[1] = 'reports'
    and public.is_active_user()
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or public.has_any_role(array['main_coordinator']::public.app_role[])
    )
  );
