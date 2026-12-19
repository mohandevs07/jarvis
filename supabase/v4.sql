-- Jarvis v3.1 upgrade: the laptop helper speaks briefings and nudges out loud.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to re-run.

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
