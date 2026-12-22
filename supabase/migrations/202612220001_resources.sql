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
  batch text not null check (batch in ('2019', '2024')),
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
  uploaded_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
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

alter table public.departments enable row level security;
alter table public.courses enable row level security;
alter table public.resources enable row level security;

grant select, insert on public.departments to authenticated;
grant select, insert on public.courses to authenticated;
grant select, insert, update, delete on public.resources to authenticated;

create policy "Authenticated users can read departments"
  on public.departments for select to authenticated
  using (true);

create policy "Authenticated users can add departments"
  on public.departments for insert to authenticated
  with check (true);

create policy "Authenticated users can read courses"
  on public.courses for select to authenticated
  using (true);

create policy "Authenticated users can add courses"
  on public.courses for insert to authenticated
  with check (true);

create policy "Users can read approved resources and their own"
  on public.resources for select to authenticated
  using (
    status = 'approved'
    or uploaded_by = (select auth.uid())
    or public.has_role('coordinator')
  );

create policy "Students can submit pending resources"
  on public.resources for insert to authenticated
  with check (
    not public.has_role('coordinator')
    and uploaded_by = (select auth.uid())
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and rejection_reason is null
    and split_part(file_path, '/', 1) = (select auth.uid())::text
  );

create policy "Coordinators can publish resources"
  on public.resources for insert to authenticated
  with check (
    public.has_role('coordinator')
    and uploaded_by = (select auth.uid())
    and status = 'approved'
    and reviewed_by = (select auth.uid())
    and reviewed_at is not null
    and rejection_reason is null
    and split_part(file_path, '/', 1) = (select auth.uid())::text
  );

create policy "Coordinators can edit resources"
  on public.resources for update to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

create policy "Coordinators can delete resources"
  on public.resources for delete to authenticated
  using (public.has_role('coordinator'));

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

create policy "Users can read accessible resource files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'resource-files'
    and exists (
      select 1
      from public.resources as resource
      where resource.file_path = storage.objects.name
        and (
          resource.status = 'approved'
          or resource.uploaded_by = (select auth.uid())
          or public.has_role('coordinator')
        )
    )
  );

create policy "Users can upload resource files to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'resource-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and lower(storage.extension(name)) = 'pdf'
  );

create policy "Users can delete their own resource files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'resource-files'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.has_role('coordinator')
    )
  );
