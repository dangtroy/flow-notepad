-- Redesign phase 1: clients outline and saved-link tracking. Additive only.

-- null = decide automatically (any tag outside the Tasks group that has notes);
-- true / false = the user said so in Settings.
ALTER TABLE public.tags ADD COLUMN IF NOT EXISTS is_client boolean;

-- When a link card in this note was last opened; null = unread.
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS link_opened_at timestamptz;
