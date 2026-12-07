-- ============================================================
-- 061_scheduled_messages.sql — Scheduled 1-to-1 inbox messages
--
-- Queues outbound messages scheduled from the inbox composer or
-- template picker so GET /api/whatsapp/scheduled/cron can deliver
-- them via sendMessageToConversation when scheduled_at arrives.
-- ============================================================

CREATE TABLE IF NOT EXISTS scheduled_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  message_type TEXT NOT NULL CHECK (
    message_type IN ('text', 'template', 'interactive', 'image', 'video', 'document', 'audio')
  ),
  content_text TEXT,
  media_url TEXT,
  filename TEXT,
  template_name TEXT,
  template_language TEXT,
  template_params JSONB,
  template_message_params JSONB,
  interactive_payload JSONB,
  reply_to_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')
  ),
  claimed_at TIMESTAMPTZ,
  sent_message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due
  ON scheduled_messages(scheduled_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_scheduled_messages_conv
  ON scheduled_messages(conversation_id, scheduled_at)
  WHERE status IN ('pending', 'processing', 'failed');

CREATE INDEX IF NOT EXISTS idx_scheduled_messages_stalled
  ON scheduled_messages(claimed_at)
  WHERE status = 'processing';

ALTER TABLE scheduled_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS scheduled_messages_select ON scheduled_messages;
CREATE POLICY scheduled_messages_select ON scheduled_messages
  FOR SELECT USING (is_account_member(account_id));

DROP POLICY IF EXISTS scheduled_messages_insert ON scheduled_messages;
CREATE POLICY scheduled_messages_insert ON scheduled_messages
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS scheduled_messages_update ON scheduled_messages;
CREATE POLICY scheduled_messages_update ON scheduled_messages
  FOR UPDATE USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS scheduled_messages_delete ON scheduled_messages;
CREATE POLICY scheduled_messages_delete ON scheduled_messages
  FOR DELETE USING (is_account_member(account_id, 'agent'));

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'scheduled_messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE scheduled_messages;
  END IF;
END $$;
