update public.user_roles
set role = 'student_coordinator'
where role = 'coordinator';

alter table public.profiles
  add column admission_year smallint,
  add column skills text[] not null default '{}',
  add column interests text[] not null default '{}',
  add column github_url text,
  add column linkedin_url text,
  add column title text,
  add column profile_completed boolean not null default false,
  add column onboarding_dismissed_at timestamptz,
  add column is_suspended boolean not null default false,
  add constraint profiles_skills_check
    check (cardinality(skills) <= 30),
  add constraint profiles_interests_check
    check (cardinality(interests) <= 30),
  add constraint profiles_title_check
    check (title is null or char_length(trim(title)) between 1 and 100),
  add constraint profiles_admission_year_check
    check (admission_year is null or admission_year between 1950 and 2200),
  add constraint profiles_github_url_check
    check (github_url is null or github_url ~* '^https://(www\.)?github\.com/[^/]+/?$'),
  add constraint profiles_linkedin_url_check
    check (linkedin_url is null or linkedin_url ~* '^https://(www\.)?linkedin\.com/(in|company)/[^/]+/?$'),
  add constraint profiles_completed_fields_check
    check (not profile_completed or (char_length(trim(full_name)) > 0 and department is not null and char_length(trim(department)) > 0));

revoke update on public.profiles from authenticated;
grant update (
  full_name,
  department,
  bio,
  admission_year,
  skills,
  interests,
  github_url,
  linkedin_url,
  title,
  profile_completed,
  onboarding_dismissed_at
) on public.profiles to authenticated;

create or replace function public.has_any_role(required_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = (select auth.uid())
      and role = any(required_roles)
  );
$$;

revoke all on function public.has_any_role(public.app_role[]) from public;
grant execute on function public.has_any_role(public.app_role[]) to authenticated;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and not is_suspended
  );
$$;

revoke all on function public.is_active_user() from public;
grant execute on function public.is_active_user() to authenticated;

create function public.list_teacher_directory()
returns table (
  teacher_id uuid,
  full_name text,
  department text,
  title text,
  bio text,
  github_url text,
  linkedin_url text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_active_user() then
    raise exception 'An active account is required.';
  end if;

  return query
    select p.id, p.full_name, p.department, p.title, p.bio, p.github_url, p.linkedin_url
    from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where r.role = 'teacher'
      and not p.is_suspended
    order by p.full_name;
end;
$$;

revoke all on function public.list_teacher_directory() from public;
grant execute on function public.list_teacher_directory() to authenticated;

drop policy "Users can update their own profile" on public.profiles;
create policy "Active users can update their own profile"
  on public.profiles for update to authenticated
  using (
    (select auth.uid()) = id
    and public.is_active_user()
  )
  with check (
    (select auth.uid()) = id
    and public.is_active_user()
  );

drop policy "Authenticated users can read syllabus" on public.syllabus_entries;
drop policy "Coordinators can add syllabus" on public.syllabus_entries;
drop policy "Coordinators can update syllabus" on public.syllabus_entries;
drop policy "Coordinators can delete syllabus" on public.syllabus_entries;
create policy "Active authenticated users can read syllabus"
  on public.syllabus_entries for select to authenticated
  using (public.is_active_user());
create policy "Academic staff can add syllabus"
  on public.syllabus_entries for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and created_by = (select auth.uid())
  );
create policy "Academic staff can update syllabus"
  on public.syllabus_entries for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );
create policy "Academic staff can delete syllabus"
  on public.syllabus_entries for delete to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

drop policy "Authenticated users can read announcements" on public.announcements;
drop policy "Coordinators can add announcements" on public.announcements;
drop policy "Coordinators can update announcements" on public.announcements;
drop policy "Coordinators can delete announcements" on public.announcements;
create policy "Active authenticated users can read announcements"
  on public.announcements for select to authenticated
  using (public.is_active_user());
create policy "Academic staff can add announcements"
  on public.announcements for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and created_by = (select auth.uid())
  );
create policy "Academic staff can update announcements"
  on public.announcements for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );
create policy "Academic staff can delete announcements"
  on public.announcements for delete to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

drop policy "Authenticated users can read events" on public.events;
drop policy "Coordinators can add events" on public.events;
drop policy "Coordinators can update events" on public.events;
drop policy "Coordinators can delete events" on public.events;
create policy "Active authenticated users can read events"
  on public.events for select to authenticated
  using (public.is_active_user());
create policy "Academic staff can add events"
  on public.events for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and created_by = (select auth.uid())
  );
create policy "Academic staff can update events"
  on public.events for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );
create policy "Academic staff can delete events"
  on public.events for delete to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

drop policy "Authenticated users can view student partner attachments" on storage.objects;
drop policy "Coordinators can upload student partner attachments" on storage.objects;
drop policy "Coordinators can delete student partner attachments" on storage.objects;
create policy "Active users can view academic attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
    and public.is_active_user()
  );
create policy "Academic staff can upload academic attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-partner-attachments'
    and public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
create policy "Academic staff can delete academic attachments"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
  );
