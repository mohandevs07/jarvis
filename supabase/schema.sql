-- Jarvis v1 database schema
-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
-- Safe to re-run: it uses "if not exists" / "or replace" where possible.

-- ---------- Profiles (one per user) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  about text,                       -- free text Jarvis reads: who you are, goals, how you like to be talked to
  timezone text not null default 'UTC',
  briefing_enabled boolean not null default true,  -- daily morning briefing notification
  briefing_time time not null default '08:00',      -- local time in `timezone`
  last_briefing_on date,                            -- local date of the last briefing sent
  created_at timestamptz not null default now()
);

-- Columns added after v1 (no-op on a fresh install)
alter table public.profiles
  add column if not exists briefing_enabled boolean not null default true,
  add column if not exists briefing_time time not null default '08:00',
  add column if not exists last_briefing_on date;

-- Create a profile automatically when a user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Long-term memory (facts Jarvis remembers about you) ----------
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists memories_user_idx on public.memories (user_id, created_at desc);

-- ---------- Chat history ----------
create table if not exists public.messages (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists messages_user_idx on public.messages (user_id, id desc);

-- ---------- Tasks ----------
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  notes text,
  due_at timestamptz,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  status text not null default 'todo' check (status in ('todo', 'done')),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists tasks_user_idx on public.tasks (user_id, status, due_at);

-- ---------- Reminders (sent as push notifications) ----------
create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  task_id uuid references public.tasks (id) on delete cascade,
  title text not null,
  body text,
  remind_at timestamptz not null,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reminders_due_idx on public.reminders (remind_at) where sent_at is null;
create index if not exists reminders_user_idx on public.reminders (user_id, remind_at);

-- ---------- Push subscriptions (one per device/browser) ----------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

-- ---------- Google connection (v2). Server-only: no browser policy on purpose ----------
create table if not exists public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  refresh_token text not null,
  scopes text,
  created_at timestamptz not null default now()
);
alter table public.google_connections enable row level security;

-- ---------- API access ----------
-- Newer Supabase projects don't expose new tables to the API automatically.
-- Grant access explicitly; Row Level Security below still limits each user to their own rows.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ---------- Row Level Security: each user only sees their own rows ----------
alter table public.profiles enable row level security;
alter table public.memories enable row level security;
alter table public.messages enable row level security;
alter table public.tasks enable row level security;
alter table public.reminders enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

do $$
declare t text;
begin
  foreach t in array array['memories', 'messages', 'tasks', 'reminders', 'push_subscriptions'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
  end loop;
end $$;
