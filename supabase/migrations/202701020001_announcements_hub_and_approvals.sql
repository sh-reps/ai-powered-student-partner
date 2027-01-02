-- Extend announcements into a unified event-announcement hub with approval workflow.

alter table public.announcements
  add column event_at timestamptz,
  add column closing_at timestamptz,
  add column conducted_by text,
  add column registration_url text,
  add column chief_guest text,
  add column instructions text,
  add column venue text,
  add column event_type text not null default 'College events',
  add column status text not null default 'approved',
  add column submitted_by_name text not null default '',
  add column reviewed_by uuid references auth.users (id) on delete set null,
  add column reviewed_at timestamptz,
  add column rejection_reason text not null default '';

update public.announcements a
set
  event_at = coalesce(a.event_at, a.published_at),
  conducted_by = coalesce(nullif(trim(a.conducted_by), ''), 'Campus Coordinator'),
  submitted_by_name = coalesce(
    nullif(trim(a.submitted_by_name), ''),
    (select p.full_name from public.profiles p where p.id = a.created_by),
    'Coordinator'
  )
where a.event_at is null
   or a.conducted_by is null
   or trim(a.conducted_by) = ''
   or trim(a.submitted_by_name) = '';

alter table public.announcements
  alter column event_at set not null,
  alter column conducted_by set not null,
  add constraint announcements_conducted_by_check
    check (char_length(trim(conducted_by)) between 1 and 150),
  add constraint announcements_registration_url_check
    check (registration_url is null or registration_url ~* '^https?://[^[:space:]]+$'),
  add constraint announcements_chief_guest_check
    check (chief_guest is null or char_length(trim(chief_guest)) between 1 and 150),
  add constraint announcements_instructions_check
    check (instructions is null or char_length(instructions) <= 5000),
  add constraint announcements_venue_check
    check (venue is null or char_length(trim(venue)) between 1 and 200),
  add constraint announcements_event_type_check
    check (
      event_type in (
        'Workshop',
        'Hackathon',
        'Webinars',
        'Techfest events',
        'Sports',
        'Arts',
        'Others',
        'Talks',
        'College events'
      )
    ),
  add constraint announcements_status_check
    check (status in ('pending', 'approved', 'rejected')),
  add constraint announcements_rejection_reason_check
    check (char_length(rejection_reason) <= 500);

create index announcements_status_event_at_idx
  on public.announcements (status, event_at);

create function public.prepare_announcement_submission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  author_name text;
begin
  if tg_op = 'INSERT' then
    select p.full_name
    into author_name
    from public.profiles p
    where p.id = new.created_by;
    new.submitted_by_name := coalesce(nullif(trim(author_name), ''), 'Member');

    if new.status = 'approved' then
      new.reviewed_by := coalesce(new.reviewed_by, (select auth.uid()));
      new.reviewed_at := coalesce(new.reviewed_at, now());
    end if;
  elsif tg_op = 'UPDATE' then
    new.submitted_by_name := old.submitted_by_name;
    if new.status = 'approved' and old.status is distinct from 'approved' then
      new.published_at := now();
      new.reviewed_by := (select auth.uid());
      new.reviewed_at := now();
      new.rejection_reason := '';
    elsif new.status = 'rejected' and old.status is distinct from 'rejected' then
      new.reviewed_by := (select auth.uid());
      new.reviewed_at := now();
    end if;
  end if;

  return new;
end;
$$;

create trigger prepare_announcement_submission_trigger
  before insert or update on public.announcements
  for each row execute function public.prepare_announcement_submission();

-- Replace announcement RLS policies to support student submissions and coordinator approvals.
drop policy "Active authenticated users can read announcements" on public.announcements;
drop policy "Academic staff can add announcements" on public.announcements;
drop policy "Academic staff can update announcements" on public.announcements;
drop policy "Academic staff can delete announcements" on public.announcements;

create policy "Active users can read approved or own announcements"
  on public.announcements for select to authenticated
  using (
    public.is_active_user()
    and (
      status = 'approved'
      or created_by = (select auth.uid())
      or public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    )
  );

create policy "Academic staff can add announcements directly"
  on public.announcements for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
    and created_by = (select auth.uid())
    and status in ('approved', 'pending')
    and (
      poster_path is null
      or poster_path like ('announcements/' || (select auth.uid())::text || '/%')
    )
  );

create policy "Students can submit pending announcements"
  on public.announcements for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student']::public.app_role[])
    and created_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and rejection_reason = ''
    and (
      poster_path is null
      or poster_path like ('announcements/' || (select auth.uid())::text || '/%')
    )
  );

create policy "Academic staff can update any announcement"
  on public.announcements for update to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  )
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

create policy "Students can edit their pending announcements"
  on public.announcements for update to authenticated
  using (
    public.is_active_user()
    and created_by = (select auth.uid())
    and status = 'pending'
  )
  with check (
    public.is_active_user()
    and created_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and rejection_reason = ''
    and (
      poster_path is null
      or poster_path like ('announcements/' || (select auth.uid())::text || '/%')
    )
  );

create policy "Academic staff can delete any announcement"
  on public.announcements for delete to authenticated
  using (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

create policy "Students can withdraw their unapproved announcements"
  on public.announcements for delete to authenticated
  using (
    public.is_active_user()
    and created_by = (select auth.uid())
    and status in ('pending', 'rejected')
  );

-- Allow active students to upload and clean up posters in their own announcements/ folder.
create policy "Students can upload announcement posters"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-partner-attachments'
    and public.is_active_user()
    and (storage.foldername(name))[1] = 'announcements'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

create policy "Students can delete their own announcement posters"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and public.is_active_user()
    and (storage.foldername(name))[1] = 'announcements'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );
