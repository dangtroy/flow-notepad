-- The pad tidy-up runs hourly instead of nightly. It only rebuilds a pad that
-- has new notes since its last tidy-up, so quiet hours cost nothing.
SELECT cron.unschedule('flow-pad') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'flow-pad');
SELECT cron.schedule('flow-pad', '20 * * * *',
  $$SELECT public.flow_dispatch('pad', 'https://flow.dangtroy.workers.dev/api/internal/nightly')$$);
