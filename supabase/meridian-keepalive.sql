-- Run once in the Supabase SQL editor. Reapplying updates the same named job.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'meridian-health-check',
  '*/10 * * * *',
  $$select net.http_get(
      url := 'https://meridian-retail-intelligence.onrender.com/api/health',
      timeout_milliseconds := 60000
  );$$
);
