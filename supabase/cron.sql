-- Jarvis reminder scheduler (free, runs inside Supabase)
-- Every minute, Supabase calls your Vercel app's /api/cron/reminders endpoint,
-- which sends any due reminders as push notifications.
--
-- BEFORE RUNNING: replace the two placeholder values below
--   1) your Vercel URL, e.g. https://jarvis-mohan.vercel.app
--   2) the same CRON_SECRET you put in Vercel's environment variables
-- Then run this in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Store the URL and secret in Supabase Vault (encrypted), not in the job text.
-- Safe to re-run: existing values are updated instead of duplicated.
do $$
declare
  app_url text := 'https://YOUR-APP.vercel.app';
  cron_secret text := 'PASTE-YOUR-CRON-SECRET-HERE';
begin
  if exists (select 1 from vault.secrets where name = 'jarvis_app_url') then
    perform vault.update_secret((select id from vault.secrets where name = 'jarvis_app_url'), app_url);
  else
    perform vault.create_secret(app_url, 'jarvis_app_url');
  end if;
  if exists (select 1 from vault.secrets where name = 'jarvis_cron_secret') then
    perform vault.update_secret((select id from vault.secrets where name = 'jarvis_cron_secret'), cron_secret);
  else
    perform vault.create_secret(cron_secret, 'jarvis_cron_secret');
  end if;
end $$;

-- Scheduling a job with an existing name replaces it, so re-running is fine.
select cron.schedule(
  'jarvis-reminders',
  '* * * * *',  -- every minute
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_app_url') || '/api/cron/reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'jarvis_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);

-- To change the URL or secret later, edit the values at the top and run this file again.
-- To see recent runs:
--   select * from cron.job_run_details order by start_time desc limit 10;
