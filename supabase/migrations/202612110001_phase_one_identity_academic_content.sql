create type public.app_role as enum ('student', 'coordinator');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null check (char_length(trim(full_name)) between 1 and 100),
  department text check (department is null or char_length(department) <= 120),
  semester smallint check (semester is null or semester between 1 and 12),
  bio text not null default '' check (char_length(bio) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role public.app_role not null default 'student',
  created_at timestamptz not null default now()
);

create function public.has_role(required_role public.app_role)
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
      and role = required_role
  );
$$;

revoke all on function public.has_role(public.app_role) from public;
grant execute on function public.has_role(public.app_role) to authenticated;

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  submitted_name text;
begin
  submitted_name := nullif(trim(new.raw_user_meta_data ->> 'full_name'), '');

  insert into public.profiles (id, full_name)
  values (new.id, coalesce(submitted_name, 'Student'));

  insert into public.user_roles (user_id, role)
  values (new.id, 'student');

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create trigger set_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create table public.syllabus_entries (
  id uuid primary key default gen_random_uuid(),
  semester smallint not null check (semester between 1 and 12),
  subject_code text not null check (char_length(trim(subject_code)) between 1 and 30),
  subject_name text not null check (char_length(trim(subject_name)) between 1 and 150),
  title text not null check (char_length(trim(title)) between 1 and 150),
  content text not null check (char_length(trim(content)) between 1 and 10000),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 200),
  body text not null check (char_length(trim(body)) between 1 and 10000),
  published_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 1 and 200),
  details text not null check (char_length(trim(details)) between 1 and 10000),
  starts_at timestamptz not null,
  ends_at timestamptz,
  location text check (location is null or char_length(location) <= 200),
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_end_after_start check (ends_at is null or ends_at > starts_at)
);

create trigger set_syllabus_entries_updated_at
  before update on public.syllabus_entries
  for each row execute function public.set_updated_at();

create trigger set_announcements_updated_at
  before update on public.announcements
  for each row execute function public.set_updated_at();

create trigger set_events_updated_at
  before update on public.events
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.syllabus_entries enable row level security;
alter table public.announcements enable row level security;
alter table public.events enable row level security;

grant select, update on public.profiles to authenticated;
grant select on public.user_roles to authenticated;
grant select, insert, update, delete on public.syllabus_entries to authenticated;
grant select, insert, update, delete on public.announcements to authenticated;
grant select, insert, update, delete on public.events to authenticated;

create policy "Users can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Users can read their own role"
  on public.user_roles for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "Authenticated users can read syllabus"
  on public.syllabus_entries for select to authenticated
  using (true);

create policy "Coordinators can add syllabus"
  on public.syllabus_entries for insert to authenticated
  with check (
    public.has_role('coordinator')
    and created_by = (select auth.uid())
  );

create policy "Coordinators can update syllabus"
  on public.syllabus_entries for update to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

create policy "Coordinators can delete syllabus"
  on public.syllabus_entries for delete to authenticated
  using (public.has_role('coordinator'));

create policy "Authenticated users can read announcements"
  on public.announcements for select to authenticated
  using (true);

create policy "Coordinators can add announcements"
  on public.announcements for insert to authenticated
  with check (
    public.has_role('coordinator')
    and created_by = (select auth.uid())
  );

create policy "Coordinators can update announcements"
  on public.announcements for update to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

create policy "Coordinators can delete announcements"
  on public.announcements for delete to authenticated
  using (public.has_role('coordinator'));

create policy "Authenticated users can read events"
  on public.events for select to authenticated
  using (true);

create policy "Coordinators can add events"
  on public.events for insert to authenticated
  with check (
    public.has_role('coordinator')
    and created_by = (select auth.uid())
  );

create policy "Coordinators can update events"
  on public.events for update to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

create policy "Coordinators can delete events"
  on public.events for delete to authenticated
  using (public.has_role('coordinator'));
