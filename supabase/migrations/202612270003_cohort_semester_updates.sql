create table public.semester_update_audit (
  id uuid primary key default gen_random_uuid(),
  department text,
  admission_year smallint,
  changed_by uuid references auth.users (id) on delete set null,
  excluded_student_ids uuid[] not null default '{}',
  changes jsonb not null,
  reason text not null default 'Cohort semester advancement.',
  created_at timestamptz not null default now()
);

alter table public.semester_update_audit enable row level security;
grant select on public.semester_update_audit to authenticated;

create policy "Coordinators can read semester update audit"
  on public.semester_update_audit for select to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  );

create function public.list_student_cohorts()
returns table (
  department text,
  admission_year smallint,
  student_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
    or not public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  then
    raise exception 'Coordinator access is required.';
  end if;

  return query
    select p.department, p.admission_year, count(*)::bigint
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where r.role = 'student'
      and not p.is_suspended
      and p.department is not null
      and p.admission_year is not null
    group by p.department, p.admission_year
    order by p.department, p.admission_year;
end;
$$;

revoke all on function public.list_student_cohorts() from public;
grant execute on function public.list_student_cohorts() to authenticated;

create function public.preview_cohort_semester_update(
  p_department text,
  p_admission_year smallint
)
returns table (
  student_id uuid,
  full_name text,
  current_semester smallint,
  next_semester smallint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
    or not public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  then
    raise exception 'Coordinator access is required.';
  end if;

  if nullif(trim(p_department), '') is null or p_admission_year is null or p_admission_year not between 1950 and 2200 then
    raise exception 'Choose a valid department and admission year.';
  end if;

  return query
    select p.id, p.full_name, p.semester, (p.semester + 1)::smallint
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where r.role = 'student'
      and not p.is_suspended
      and p.department = trim(p_department)
      and p.admission_year = p_admission_year
      and p.semester between 1 and 11
    order by p.full_name, p.id;
end;
$$;

revoke all on function public.preview_cohort_semester_update(text, smallint) from public;
grant execute on function public.preview_cohort_semester_update(text, smallint) to authenticated;

create function public.apply_cohort_semester_update(
  p_department text,
  p_admission_year smallint,
  p_excluded_student_ids uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  change_set jsonb;
  audit_id uuid;
begin
  if not public.is_active_user()
    or not public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  then
    raise exception 'Coordinator access is required.';
  end if;

  if nullif(trim(p_department), '') is null or p_admission_year is null or p_admission_year not between 1950 and 2200 then
    raise exception 'Choose a valid department and admission year.';
  end if;

  with eligible as (
    select p.id, p.semester
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where r.role = 'student'
      and not p.is_suspended
      and p.department = trim(p_department)
      and p.admission_year = p_admission_year
      and p.semester between 1 and 11
      and not (p.id = any(coalesce(p_excluded_student_ids, '{}')))
  ), updated as (
    update public.profiles p
    set semester = eligible.semester + 1
    from eligible
    where p.id = eligible.id
    returning jsonb_build_object(
      'student_id', p.id,
      'from_semester', eligible.semester,
      'to_semester', p.semester
    ) as change
  )
  select coalesce(jsonb_agg(updated.change), '[]'::jsonb)
  into change_set
  from updated;

  if jsonb_array_length(change_set) = 0 then
    raise exception 'No eligible students were selected for this update.';
  end if;

  insert into public.semester_update_audit (
    department,
    admission_year,
    changed_by,
    excluded_student_ids,
    changes,
    reason
  )
  values (
    trim(p_department),
    p_admission_year,
    (select auth.uid()),
    coalesce(p_excluded_student_ids, '{}'),
    change_set,
    'Cohort semester advancement.'
  )
  returning id into audit_id;

  return audit_id;
end;
$$;

revoke all on function public.apply_cohort_semester_update(text, smallint, uuid[]) from public;
grant execute on function public.apply_cohort_semester_update(text, smallint, uuid[]) to authenticated;

create function public.list_cohort_students(
  p_department text,
  p_admission_year smallint
)
returns table (
  student_id uuid,
  full_name text,
  current_semester smallint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user()
    or not public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  then
    raise exception 'Coordinator access is required.';
  end if;
  if nullif(trim(p_department), '') is null or p_admission_year is null or p_admission_year not between 1950 and 2200 then
    raise exception 'Choose a valid department and admission year.';
  end if;

  return query
    select p.id, p.full_name, p.semester
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where r.role = 'student'
      and not p.is_suspended
      and p.department = trim(p_department)
      and p.admission_year = p_admission_year
    order by p.full_name, p.id;
end;
$$;

revoke all on function public.list_cohort_students(text, smallint) from public;
grant execute on function public.list_cohort_students(text, smallint) to authenticated;

create function public.set_individual_student_semester(
  p_student_id uuid,
  p_new_semester smallint,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_semester smallint;
  student_department text;
  student_admission_year smallint;
  audit_id uuid;
begin
  if not public.is_active_user()
    or not public.has_any_role(array['student_coordinator', 'main_coordinator']::public.app_role[])
  then
    raise exception 'Coordinator access is required.';
  end if;
  if p_student_id = (select auth.uid()) then
    raise exception 'You cannot change your own semester.';
  end if;
  if p_new_semester not between 1 and 12 then
    raise exception 'Semester must be from 1 to 12.';
  end if;
  if char_length(trim(coalesce(p_reason, ''))) not between 3 and 500 then
    raise exception 'Provide a reason between 3 and 500 characters.';
  end if;

  select p.semester, p.department, p.admission_year
    into old_semester, student_department, student_admission_year
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where p.id = p_student_id
      and r.role = 'student'
      and not p.is_suspended;
  if not found then
    raise exception 'The selected active student account was not found.';
  end if;
  if old_semester = p_new_semester then
    raise exception 'The student is already in that semester.';
  end if;

  update public.profiles set semester = p_new_semester where id = p_student_id;

  insert into public.semester_update_audit (
    department,
    admission_year,
    changed_by,
    changes,
    reason
  )
  values (
    student_department,
    student_admission_year,
    (select auth.uid()),
    jsonb_build_array(jsonb_build_object(
      'student_id', p_student_id,
      'from_semester', old_semester,
      'to_semester', p_new_semester
    )),
    trim(p_reason)
  )
  returning id into audit_id;

  return audit_id;
end;
$$;

revoke all on function public.set_individual_student_semester(uuid, smallint, text) from public;
grant execute on function public.set_individual_student_semester(uuid, smallint, text) to authenticated;
