-- ============================================================
-- M4 Slice 1: token_usage — per-user LLM token accounting
--
-- Every AI chat turn logs its token spend here so we can see cost per user /
-- per query type and optimize later with data, not guesses. Written by the
-- ai-chat edge function (service role); users can read their own.
-- ============================================================

CREATE TABLE IF NOT EXISTS token_usage (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  provider     TEXT NOT NULL DEFAULT 'gemini',
  model        TEXT,
  tokens_in    INTEGER NOT NULL DEFAULT 0,
  tokens_out   INTEGER NOT NULL DEFAULT 0,
  tokens_total INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_token_usage_user
  ON token_usage (user_id, created_at DESC);

ALTER TABLE token_usage ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own token usage"
  ON token_usage FOR SELECT
  USING (auth.uid() = user_id);
