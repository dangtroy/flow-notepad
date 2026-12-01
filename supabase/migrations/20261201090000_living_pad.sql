-- The living pad: one document per notepad that Flow keeps organised from the
-- stream. Open loops and This week are read live from tasks and reminders;
-- these tables hold what Flow writes itself. Additive only.

CREATE TABLE IF NOT EXISTS public.pad_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  section text NOT NULL CHECK (section IN ('now', 'questions', 'ideas', 'reference', 'about')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  tag_ids uuid[] NOT NULL DEFAULT '{}',
  -- The stream notes this line came from, so every line can be traced back.
  source_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  -- Written or edited by the user: Flow never rewrites or resolves it.
  locked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS pad_items_open ON public.pad_items (user_id, conversation_id, section) WHERE status = 'open';

-- One row per change set Flow made, so "Flow updated: +1 question" can be undone.
CREATE TABLE IF NOT EXISTS public.pad_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  source_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'rebuild')),
  summary text NOT NULL,
  -- [{op: 'add'|'update'|'resolve', itemId, before?: {body, status, tag_ids}}]
  changes jsonb NOT NULL DEFAULT '[]',
  undone_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pad_updates_recent ON public.pad_updates (user_id, conversation_id, created_at DESC);

ALTER TABLE public.pad_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pad_updates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own rows" ON public.pad_items;
CREATE POLICY "own rows" ON public.pad_items FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS "own rows" ON public.pad_updates;
CREATE POLICY "own rows" ON public.pad_updates FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- Nightly tidy-up of each pad (rewrite "Now", merge duplicates, close stale lines).
SELECT cron.unschedule('flow-pad') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'flow-pad');
SELECT cron.schedule('flow-pad', '20 9 * * *',
  $$SELECT public.flow_dispatch('pad', 'https://flow.dangtroy.workers.dev/api/internal/nightly')$$);
