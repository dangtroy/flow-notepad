-- Email into Flow: a private key per person that lets their own Gmail
-- (via a small Apps Script in their Google account) add notes. Only a hash
-- of the key is stored. Additive only.

CREATE TABLE IF NOT EXISTS public.inbound_keys (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  key_hash text NOT NULL UNIQUE,
  key_hint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

ALTER TABLE public.inbound_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own rows" ON public.inbound_keys;
CREATE POLICY "own rows" ON public.inbound_keys FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- The same email is never added twice.
CREATE UNIQUE INDEX IF NOT EXISTS messages_email_id
  ON public.messages (user_id, ((metadata ->> 'email_id')))
  WHERE metadata ? 'email_id';
