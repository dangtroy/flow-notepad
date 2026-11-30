-- Redesign phase 3: embeddings, Flow memory, and learning from corrections.
-- Additive only: new extension, column, tables and functions.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS embedding extensions.vector(768);
CREATE INDEX IF NOT EXISTS messages_embedding_hnsw
  ON public.messages USING hnsw (embedding extensions.vector_cosine_ops);

-- Similar notes for the signed-in user. Row-level security still applies.
CREATE OR REPLACE FUNCTION public.match_messages(
  query_embedding extensions.vector(768),
  p_conversation_id uuid,
  match_count int DEFAULT 6,
  exclude_id uuid DEFAULT NULL
)
RETURNS TABLE (id uuid, content text, similarity float, created_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public, extensions
AS $$
  SELECT m.id, m.content, 1 - (m.embedding <=> query_embedding) AS similarity, m.created_at
  FROM public.messages m
  WHERE m.user_id = auth.uid()
    AND m.conversation_id = p_conversation_id
    AND m.deleted_at IS NULL
    AND m.embedding IS NOT NULL
    AND (exclude_id IS NULL OR m.id <> exclude_id)
  ORDER BY m.embedding <=> query_embedding
  LIMIT LEAST(match_count, 50);
$$;

-- The same search for the nightly job, which runs without a signed-in user.
-- Only the service role may call it.
CREATE OR REPLACE FUNCTION public.match_messages_for_user(
  p_user_id uuid,
  query_embedding extensions.vector(768),
  p_conversation_id uuid,
  match_count int DEFAULT 6,
  exclude_id uuid DEFAULT NULL
)
RETURNS TABLE (id uuid, content text, similarity float, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT m.id, m.content, 1 - (m.embedding <=> query_embedding) AS similarity, m.created_at
  FROM public.messages m
  WHERE m.user_id = p_user_id
    AND m.conversation_id = p_conversation_id
    AND m.deleted_at IS NULL
    AND m.embedding IS NOT NULL
    AND (exclude_id IS NULL OR m.id <> exclude_id)
  ORDER BY m.embedding <=> query_embedding
  LIMIT LEAST(match_count, 50);
$$;
REVOKE ALL ON FUNCTION public.match_messages_for_user FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_messages_for_user TO service_role;

-- What Flow knows about each client (a client is a tag).
CREATE TABLE IF NOT EXISTS public.client_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES public.tags(id) ON DELETE CASCADE,
  aliases text[] NOT NULL DEFAULT '{}',
  people text[] NOT NULL DEFAULT '{}',
  products text[] NOT NULL DEFAULT '{}',
  recurring_tasks text[] NOT NULL DEFAULT '{}',
  cadence_days int,
  linger_days int,
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tag_id)
);

-- The user's shorthand: "fwfg" -> FWFG, "eli" -> Eli Ramos.
CREATE TABLE IF NOT EXISTS public.glossary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  term text NOT NULL,
  expansion text NOT NULL,
  kind text NOT NULL DEFAULT 'shorthand' CHECK (kind IN ('client', 'person', 'shorthand')),
  tag_id uuid REFERENCES public.tags(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'learned' CHECK (source IN ('learned', 'user')),
  hits int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS glossary_user_term ON public.glossary (user_id, lower(term));

-- Every correction the user makes to the AI, folded into memory nightly.
CREATE TABLE IF NOT EXISTS public.ai_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  conversation_id uuid,
  message_id uuid,
  tag_id uuid,
  kind text NOT NULL CHECK (kind IN (
    'cleanup_edit', 'tag_added', 'tag_removed', 'suggestion_rejected', 'undo',
    'nudge_dismissed', 'nudge_accepted', 'nudge_snoozed', 'nudge_answered'
  )),
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_feedback_unprocessed ON public.ai_feedback (user_id, created_at) WHERE processed_at IS NULL;

ALTER TABLE public.client_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.glossary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_feedback ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['client_profiles', 'glossary', 'ai_feedback'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "own rows" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "own rows" ON public.%I FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid())',
      t
    );
  END LOOP;
END $$;

-- A client profile may only point at the user's own tag.
CREATE OR REPLACE FUNCTION public.check_profile_tag_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.tags WHERE id = NEW.tag_id AND user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'tag does not belong to this user';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS client_profiles_owner ON public.client_profiles;
CREATE TRIGGER client_profiles_owner BEFORE INSERT OR UPDATE ON public.client_profiles
  FOR EACH ROW EXECUTE FUNCTION public.check_profile_tag_owner();
