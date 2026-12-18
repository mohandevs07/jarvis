-- Jarvis v2 upgrade: morning briefing settings + Google connection.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to re-run.

alter table public.profiles
  add column if not exists briefing_enabled boolean not null default true,
  add column if not exists briefing_time time not null default '08:00',
  add column if not exists last_briefing_on date;

-- Jarvis v2: Google (Calendar + Gmail) connection.
-- The refresh token is only readable by the server (service role): there is
-- deliberately no policy that lets the browser read this table.
create table if not exists public.google_connections (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  refresh_token text not null,
  scopes text,
  created_at timestamptz not null default now()
);
alter table public.google_connections enable row level security;
grant select, insert, update, delete on public.google_connections to service_role;
