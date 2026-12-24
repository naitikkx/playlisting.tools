-- ============================================================
-- Curator notes — saved notes for the Notes panel
--
-- The user's own free text, pinned to their account and not to a playlist.
-- Same access model as placement_jobs (migration 009): the browser may READ its
-- own rows through RLS, and only the `notes` edge function may write.
--
-- Safe to run more than once. Runs as one transaction: all of it or none.
-- Needs migration 009 (it reuses the set_updated_at() function from there).
-- Run BEFORE deploying the `notes` function.
-- ============================================================

BEGIN;

-- ────────────────────────────────────────────────────────────
-- 1. The table
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.curator_notes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES public.profiles (id) ON DELETE CASCADE,

  -- The function checks these limits first and explains them nicely. The CHECKs
  -- are the backstop: they hold even for code that forgets to ask.
  title      TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 80),
  body       TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  color      TEXT NOT NULL DEFAULT 'yellow' CHECK (color IN (
               'yellow', 'red', 'green', 'blue', 'purple', 'neutral'
             )),

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The panel asks for "my notes, newest first". An index in that same order hands
-- them over already sorted.
CREATE INDEX IF NOT EXISTS idx_curator_notes_user
  ON public.curator_notes (user_id, created_at DESC);

DROP TRIGGER IF EXISTS curator_notes_updated_at ON public.curator_notes;
CREATE TRIGGER curator_notes_updated_at
  BEFORE UPDATE ON public.curator_notes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ────────────────────────────────────────────────────────────
-- 2. Who may touch it
-- GRANT decides what a role may do at all, RLS decides on which rows. There is
-- deliberately no INSERT, UPDATE or DELETE policy: browsers only read.
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.curator_notes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.curator_notes FROM anon, authenticated;
GRANT SELECT ON public.curator_notes TO authenticated;
GRANT ALL ON public.curator_notes TO service_role;

DROP POLICY IF EXISTS "Users can view their own notes" ON public.curator_notes;
CREATE POLICY "Users can view their own notes"
  ON public.curator_notes FOR SELECT
  USING (auth.uid() = user_id);

-- Tell the Data API about the new table right away.
NOTIFY pgrst, 'reload schema';

COMMIT;
