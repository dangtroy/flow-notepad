-- Redesign phase 4: "Flow noticed" nudges. Additive only.

CREATE TABLE IF NOT EXISTS public.nudges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'lingering', 'follow_up', 'missing_detail', 'duplicate_task', 'duplicate_tag', 'conflicting_dates'
  )),
  message_id uuid REFERENCES public.messages(id) ON DELETE CASCADE,
  tag_id uuid REFERENCES public.tags(id) ON DELETE CASCADE,
  related_ids uuid[] NOT NULL DEFAULT '{}',
  question text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  score real NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'answered', 'dismissed', 'snoozed')),
  snooze_until timestamptz,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  -- A nudge is raised once: dismissing it means it never comes back.
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS nudges_open ON public.nudges (user_id, conversation_id, score DESC) WHERE status IN ('open', 'snoozed');

ALTER TABLE public.nudges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own rows" ON public.nudges;
CREATE POLICY "own rows" ON public.nudges FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
