-- Background work is dispatched per user and task, so each Worker call stays
-- within Cloudflare's 50-subrequest limit. Replaces the single 'flow-nightly'
-- call from 20261130141000.

CREATE OR REPLACE FUNCTION public.flow_dispatch(p_task text, p_url text)
RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions
AS $$
DECLARE
  uid uuid;
  sent int := 0;
  secret text := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'flow_nightly_secret');
BEGIN
  FOR uid IN SELECT DISTINCT user_id FROM public.user_preferences LOOP
    -- Embedding: only users who still have notes without a vector.
    IF p_task = 'embed' AND NOT EXISTS (
      SELECT 1 FROM public.messages m WHERE m.user_id = uid AND m.deleted_at IS NULL AND m.embedding IS NULL
    ) THEN
      CONTINUE;
    END IF;
    PERFORM net.http_post(
      url := p_url,
      headers := jsonb_build_object('content-type', 'application/json', 'x-flow-cron', secret),
      body := jsonb_build_object('userId', uid, 'task', p_task),
      timeout_milliseconds := 60000
    );
    sent := sent + 1;
  END LOOP;
  RETURN sent;
END $$;
REVOKE ALL ON FUNCTION public.flow_dispatch FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule('flow-nightly') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'flow-nightly');
SELECT cron.schedule('flow-learn', '0 9 * * *',
  $$SELECT public.flow_dispatch('fold', 'https://flow.dangtroy.workers.dev/api/internal/nightly')$$);
SELECT cron.schedule('flow-nudges', '10 9 * * *',
  $$SELECT public.flow_dispatch('nudges', 'https://flow.dangtroy.workers.dev/api/internal/nightly')$$);
SELECT cron.schedule('flow-embed', '*/30 * * * *',
  $$SELECT public.flow_dispatch('embed', 'https://flow.dangtroy.workers.dev/api/internal/nightly')$$);
