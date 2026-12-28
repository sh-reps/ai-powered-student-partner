alter table public.profiles
  add column admission_number text,
  add constraint profiles_admission_number_check
    check (
      admission_number is null
      or (
        admission_number = upper(trim(admission_number))
        and char_length(admission_number) between 1 and 50
        and admission_number !~ '[[:space:]]'
      )
    );

create unique index profiles_admission_number_unique
  on public.profiles (lower(admission_number))
  where admission_number is not null;

create table public.student_import_batches (
  id uuid primary key default gen_random_uuid(),
  created_by uuid references auth.users (id) on delete set null,
  status text not null default 'processing'
    check (status in ('processing', 'completed', 'completed_with_errors', 'rolled_back', 'rollback_failed')),
  row_count integer not null check (row_count >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.student_import_batch_users (
  batch_id uuid not null references public.student_import_batches (id),
  user_id uuid not null,
  admission_number text not null,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (batch_id, user_id)
);

alter table public.student_import_batches enable row level security;
alter table public.student_import_batch_users enable row level security;
revoke all on public.student_import_batches, public.student_import_batch_users
  from public, anon, authenticated;
grant all on public.student_import_batches, public.student_import_batch_users
  to service_role;

create table public.admission_login_rate_limits (
  key_hash text primary key check (char_length(key_hash) = 64),
  attempt_count smallint not null check (attempt_count between 1 and 32767),
  window_started_at timestamptz not null
);

alter table public.admission_login_rate_limits enable row level security;
revoke all on public.admission_login_rate_limits from public, anon, authenticated;
grant all on public.admission_login_rate_limits to service_role;

create function public.consume_admission_login_attempt(p_key_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  attempts smallint;
begin
  if p_key_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid rate-limit key.';
  end if;

  insert into public.admission_login_rate_limits as limits (
    key_hash, attempt_count, window_started_at
  )
  values (p_key_hash, 1, now())
  on conflict (key_hash) do update
    set attempt_count = case
          when limits.window_started_at <= now() - interval '15 minutes' then 1
          else least(limits.attempt_count + 1, 32767)
        end,
        window_started_at = case
          when limits.window_started_at <= now() - interval '15 minutes' then now()
          else limits.window_started_at
        end
  returning attempt_count into attempts;

  return attempts <= 5;
end;
$$;

revoke all on function public.consume_admission_login_attempt(text) from public, anon, authenticated;
grant execute on function public.consume_admission_login_attempt(text) to service_role;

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
  )
  and coalesce(
    ((select auth.jwt()) -> 'app_metadata' ->> 'must_change_password')::boolean,
    false
  ) = false;
$$;
