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
-- If you need to change them later, see the "update" lines at the bottom.
select vault.create_secret('https://YOUR-APP.vercel.app', 'jarvis_app_url');
select vault.create_secret('PASTE-YOUR-CRON-SECRET-HERE', 'jarvis_cron_secret');

-- Remove an older copy of the job if you are re-running this file
select cron.unschedule('jarvis-reminders')
where exists (select 1 from cron.job where jobname = 'jarvis-reminders');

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

-- To change the URL or secret later, run:
--   select vault.update_secret((select id from vault.secrets where name = 'jarvis_app_url'), 'https://NEW-URL.vercel.app');
--   select vault.update_secret((select id from vault.secrets where name = 'jarvis_cron_secret'), 'NEW-SECRET');
-- To see recent runs:
--   select * from cron.job_run_details order by start_time desc limit 10;
