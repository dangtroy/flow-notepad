-- Redesign phase 4: run the Worker's nightly job (learning, embeddings,
-- nudges) every day at 09:00 UTC.
--
-- The shared secret lives in Supabase Vault as 'flow_nightly_secret' and on
-- the Worker as NIGHTLY_SECRET. It is created outside migrations so it never
-- lands in git:  select vault.create_secret('<random hex>', 'flow_nightly_secret');

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.schedule('flow-nightly', '0 9 * * *', $job$
  SELECT net.http_post(
    url := 'https://flow.dangtroy.workers.dev/api/internal/nightly',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-flow-cron', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'flow_nightly_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);
