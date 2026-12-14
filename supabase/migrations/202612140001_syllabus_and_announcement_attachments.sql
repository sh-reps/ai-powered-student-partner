alter table public.syllabus_entries
  add column pdf_path text;

alter table public.announcements
  add column poster_path text;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'student-partner-attachments',
  'student-partner-attachments',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Authenticated users can view student partner attachments"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
  );

create policy "Coordinators can upload student partner attachments"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-partner-attachments'
    and public.has_role('coordinator')
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

create policy "Coordinators can delete student partner attachments"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-partner-attachments'
    and public.has_role('coordinator')
    and (storage.foldername(name))[1] in ('syllabus', 'announcements')
  );
