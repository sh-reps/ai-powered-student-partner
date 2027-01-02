-- Moderated KTU-Notes-style resource library integrated with Phase 3 roles & active-user checks.

create table public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 2 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index departments_name_unique
  on public.departments (lower(trim(name)));

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  batch text not null check (batch ~ '^[0-9]{4}$'),
  department_id uuid not null references public.departments (id) on delete restrict,
  semester smallint not null check (semester between 1 and 8),
  code text not null check (char_length(trim(code)) between 1 and 30),
  name text not null check (char_length(trim(name)) between 1 and 150),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index courses_batch_department_code_unique
  on public.courses (batch, department_id, upper(trim(code)));

create index courses_department_batch_semester_idx
  on public.courses (department_id, batch, semester);

create table public.resources (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete restrict,
  type text not null check (type in ('syllabus', 'notes', 'pyq')),
  title text not null check (char_length(trim(title)) between 1 and 200),
  file_path text not null check (
    char_length(file_path) between 1 and 1024
    and array_length(string_to_array(file_path, '/'), 1) = 2
  ),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  uploaded_by uuid default auth.uid() references auth.users (id) on delete set null,
  uploaded_by_name text not null default '',
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  rejection_reason text check (
    rejection_reason is null or char_length(rejection_reason) <= 1000
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint resources_review_state_check check (
    (status = 'pending' and reviewed_at is null and rejection_reason is null)
    or (status = 'approved' and reviewed_at is not null and rejection_reason is null)
    or (
      status = 'rejected'
      and reviewed_at is not null
      and nullif(trim(rejection_reason), '') is not null
    )
  )
);

create index resources_course_type_status_idx
  on public.resources (course_id, type, status);

create index resources_uploader_created_idx
  on public.resources (uploaded_by, created_at desc);

create trigger set_departments_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

create trigger set_courses_updated_at
  before update on public.courses
  for each row execute function public.set_updated_at();

create trigger set_resources_updated_at
  before update on public.resources
  for each row execute function public.set_updated_at();

create function public.prepare_resource_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uploader_name text;
begin
  if tg_op = 'INSERT' then
    select p.full_name
    into uploader_name
    from public.profiles p
    where p.id = new.uploaded_by;
    new.uploaded_by_name := coalesce(nullif(trim(uploader_name), ''), 'Member');

    if new.status = 'approved' then
      new.reviewed_by := coalesce(new.reviewed_by, (select auth.uid()));
      new.reviewed_at := coalesce(new.reviewed_at, now());
      new.rejection_reason := null;
    end if;
  elsif tg_op = 'UPDATE' then
    new.uploaded_by_name := old.uploaded_by_name;
    if new.status = 'approved' and old.status is distinct from 'approved' then
      new.reviewed_by := (select auth.uid());
      new.reviewed_at := now();
      new.rejection_reason := null;
    elsif new.status = 'rejected' and old.status is distinct from 'rejected' then
      new.reviewed_by := (select auth.uid());
      new.reviewed_at := now();
    end if;
  end if;

  return new;
end;
$$;

create trigger prepare_resource_submission_trigger
  before insert or update on public.resources
  for each row execute function public.prepare_resource_submission();

alter table public.departments enable row level security;
alter table public.courses enable row level security;
alter table public.resources enable row level security;

grant select, insert on public.departments to authenticated;
grant select, insert on public.courses to authenticated;
grant select, insert, update, delete on public.resources to authenticated;

create policy "Active users can read departments"
  on public.departments for select to authenticated
  using (public.is_active_user());

create policy "Active users can add departments"
  on public.departments for insert to authenticated
  with check (public.is_active_user());

create policy "Active users can read courses"
  on public.courses for select to authenticated
  using (public.is_active_user());

create policy "Active users can add courses"
  on public.courses for insert to authenticated
  with check (public.is_active_user());

create policy "Active users can read approved or own resources"
  on public.resources for select to authenticated
  using (
    public.is_active_user()
    and (
      status = 'approved'
      or uploaded_by = (select auth.uid())
      or public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    )
  );

create policy "Students can submit pending resources"
  on public.resources for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student']::public.app_role[])
    and uploaded_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and rejection_reason is null
    and split_part(file_path, '/', 1) = (select auth.uid())::text
  );

create policy "Academic staff can publish resources"
  on public.resources for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and uploaded_by = (select auth.uid())
    and status in ('approved', 'pending')
    and rejection_reason is null
    and split_part(file_path, '/', 1) = (select auth.uid())::text
  );

create policy "Academic staff can edit or review resources"
  on public.resources for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

create policy "Students can edit their pending resources"
  on public.resources for update to authenticated
  using (
    public.is_active_user()
    and uploaded_by = (select auth.uid())
    and status = 'pending'
  )
  with check (
    public.is_active_user()
    and uploaded_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and rejection_reason is null
    and split_part(file_path, '/', 1) = (select auth.uid())::text
  );

create policy "Academic staff can delete resources"
  on public.resources for delete to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

create policy "Students can withdraw their unapproved resources"
  on public.resources for delete to authenticated
  using (
    public.is_active_user()
    and uploaded_by = (select auth.uid())
    and status in ('pending', 'rejected')
  );

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'resource-files',
  'resource-files',
  false,
  10485760,
  array['application/pdf']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Active users can read accessible resource files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'resource-files'
    and public.is_active_user()
    and exists (
      select 1
      from public.resources as resource
      where resource.file_path = storage.objects.name
        and (
          resource.status = 'approved'
          or resource.uploaded_by = (select auth.uid())
          or public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
        )
    )
  );

create policy "Active users can upload resource files to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'resource-files'
    and public.is_active_user()
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) = 'pdf'
  );

create policy "Active users can delete their own resource files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'resource-files'
    and public.is_active_user()
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    )
  );

-- Reassign approved or pending resources during permanent account deletion.
create or replace function public.prepare_account_deletion(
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
  resource_count integer;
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

  update public.resources set uploaded_by = p_actor_user_id
    where uploaded_by = p_target_user_id;
  get diagnostics resource_count = row_count;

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
      'events_reassigned', event_count,
      'resources_reassigned', resource_count
    )
  )
  returning id into audit_id;

  return audit_id;
end;
$$;
