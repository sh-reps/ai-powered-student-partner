-- Restrict batch/department/course creation to academic staff and expand supported study document formats.

drop policy "Active users can add departments" on public.departments;
create policy "Academic staff can add departments"
  on public.departments for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

drop policy "Active users can add courses" on public.courses;
create policy "Academic staff can add courses"
  on public.courses for insert to authenticated
  with check (
    public.is_active_user()
    and public.has_any_role(array['student_coordinator', 'main_coordinator', 'teacher']::public.app_role[])
  );

update storage.buckets
set
  file_size_limit = 20971520,
  allowed_mime_types = array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'text/csv',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]
where id = 'resource-files';

drop policy "Active users can upload resource files to their own folder" on storage.objects;
create policy "Active users can upload resource files to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'resource-files'
    and public.is_active_user()
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) in (
      'pdf', 'doc', 'docx', 'ppt', 'pptx',
      'xls', 'xlsx', 'txt', 'csv',
      'jpg', 'jpeg', 'png', 'webp'
    )
  );
