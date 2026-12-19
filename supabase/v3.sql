-- Jarvis v3 upgrade: proactive nudges + laptop control.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to re-run.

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
