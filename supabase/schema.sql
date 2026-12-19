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

-- ---------- v3: proactive nudges + laptop control ----------
-- ---------- Proactive nudges ----------
alter table public.profiles
  add column if not exists nudges_enabled boolean not null default true;

-- Marks messages Jarvis sent on its own (briefings, nudges) so the app can read them aloud.
alter table public.messages
  add column if not exists kind text;

-- One row per nudge already sent, so nothing is sent twice. Server-only.
create table if not exists public.nudges (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.nudges enable row level security;
grant select, insert, update, delete on public.nudges to service_role;

-- ---------- Laptop control ----------
-- A paired laptop. The helper app proves who it is with a token; only its SHA-256 is stored.
create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default 'Laptop',
  token_hash text not null unique,
  last_seen timestamptz,
  info jsonb,
  created_at timestamptz not null default now()
);
alter table public.devices enable row level security;
drop policy if exists "devices: own rows" on public.devices;
create policy "devices: own rows" on public.devices
  for select using (user_id = auth.uid());
drop policy if exists "devices: delete own" on public.devices;
create policy "devices: delete own" on public.devices
  for delete using (user_id = auth.uid());
grant select, delete on public.devices to authenticated;
grant select, insert, update, delete on public.devices to service_role;

-- Commands Jarvis asks the laptop to run. The helper only runs a fixed list of actions.
create table if not exists public.device_commands (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  action text not null,
  args jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
  result jsonb,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index if not exists device_commands_pending_idx on public.device_commands (device_id, id) where status = 'pending';
alter table public.device_commands enable row level security;
drop policy if exists "device_commands: own rows" on public.device_commands;
create policy "device_commands: own rows" on public.device_commands
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.device_commands to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- The helper calls these two functions with its token (no login needed).
-- Commands older than 60 seconds are dropped, so nothing old runs when the laptop wakes up.
create or replace function public.device_poll(p_token text, p_info jsonb default null)
returns table (id bigint, action text, args jsonb)
language plpgsql security definer set search_path = public as $$
declare
  d public.devices;
begin
  select * into d from public.devices
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then
    raise exception 'unknown device' using errcode = '28000';
  end if;
  update public.devices set last_seen = now(), info = coalesce(p_info, info) where devices.id = d.id;
  update public.device_commands c set status = 'failed', result = '{"error":"expired"}', done_at = now()
    where c.device_id = d.id and c.status = 'pending' and c.created_at < now() - interval '60 seconds';
  return query
    update public.device_commands c set status = 'running'
    where c.device_id = d.id and c.status = 'pending'
    returning c.id, c.action, c.args;
end $$;

create or replace function public.device_result(p_token text, p_id bigint, p_ok boolean, p_result jsonb)
returns void
language plpgsql security definer set search_path = public as $$
declare
  d_id uuid;
begin
  select devices.id into d_id from public.devices
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if d_id is null then
    raise exception 'unknown device' using errcode = '28000';
  end if;
  update public.device_commands
    set status = case when p_ok then 'done' else 'failed' end, result = p_result, done_at = now()
    where device_commands.id = p_id and device_id = d_id and status = 'running';
end $$;

revoke all on function public.device_poll(text, jsonb) from public;
revoke all on function public.device_result(text, bigint, boolean, jsonb) from public;
grant execute on function public.device_poll(text, jsonb) to anon, authenticated;
grant execute on function public.device_result(text, bigint, boolean, jsonb) to anon, authenticated;

-- ---------- v3.1: laptop speaks briefings and nudges ----------
alter table public.devices
  add column if not exists announce boolean not null default true,
  add column if not exists last_announced_id bigint;

drop policy if exists "devices: update own" on public.devices;
create policy "devices: update own" on public.devices
  for update using (user_id = auth.uid()) with check (user_id = auth.uid());
grant update (announce, name) on public.devices to authenticated;

-- New briefings and nudges for this laptop to say out loud, each only once.
-- First call just marks where to start, so old messages are never read out.
-- Briefings older than 12 hours and nudges older than 30 minutes are skipped as stale.
create or replace function public.device_announcements(p_token text)
returns table (id bigint, kind text, content text, created_at timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  d public.devices;
  top bigint;
begin
  select * into d from public.devices
    where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found then
    raise exception 'unknown device' using errcode = '28000';
  end if;
  select coalesce(max(m.id), 0) into top from public.messages m where m.user_id = d.user_id;
  update public.devices set last_announced_id = top where devices.id = d.id;
  if d.last_announced_id is null or not d.announce then
    return;
  end if;
  return query
    select m.id, m.kind, m.content, m.created_at
    from public.messages m
    where m.user_id = d.user_id
      and m.id > d.last_announced_id and m.id <= top
      and m.role = 'assistant'
      and ((m.kind = 'briefing' and m.created_at > now() - interval '12 hours')
        or (m.kind = 'nudge' and m.created_at > now() - interval '30 minutes'))
    order by m.id;
end $$;

revoke all on function public.device_announcements(text) from public;
grant execute on function public.device_announcements(text) to anon, authenticated;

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
