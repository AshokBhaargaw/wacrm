-- ============================================================
-- 063_task_due_notifications.sql — Due-time task push & in-app notifications
--
-- Adds:
--   1. `tasks.due_notified_at` + reset trigger when rescheduled/reopened
--   2. `notifications.type = 'task_due'` and `notifications.task_id`
--   3. `push_subscriptions` for Web Push (Service Worker + PushManager)
--   4. `push_vapid_keys` for zero-config auto-generated VAPID keys
-- ============================================================

-- 1. Track whether a task's due-time notification has already fired
ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS due_notified_at TIMESTAMPTZ;

-- Avoid firing a burst for tasks that were already long overdue before
-- this migration was applied; tasks due within the last 5 minutes or
-- in the future remain eligible.
UPDATE tasks
SET due_notified_at = NOW()
WHERE status = 'pending'
  AND due_notified_at IS NULL
  AND due_at < NOW() - INTERVAL '5 minutes';

CREATE INDEX IF NOT EXISTS idx_tasks_due_notify
  ON tasks(due_at ASC)
  WHERE status = 'pending' AND due_notified_at IS NULL;

CREATE OR REPLACE FUNCTION public.reset_task_due_notified_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.due_at IS DISTINCT FROM OLD.due_at THEN
    NEW.due_notified_at := NULL;
  ELSIF OLD.status = 'completed'
    AND NEW.status = 'pending'
    AND NEW.due_at > NOW() THEN
    NEW.due_notified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS reset_task_due_notified_at ON tasks;
CREATE TRIGGER reset_task_due_notified_at
  BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION public.reset_task_due_notified_at();

-- 2. Extend `notifications` to support `task_due` alerts
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES tasks(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_notifications_task
  ON notifications(task_id)
  WHERE task_id IS NOT NULL;

DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.notifications'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%conversation_assigned%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT %I', v_conname);
  END LOOP;
END $$;

ALTER TABLE notifications
  DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications
  ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due'));

-- 3. Web Push subscriptions (per user device/browser)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL CHECK (char_length(btrim(endpoint)) > 0),
  p256dh TEXT NOT NULL CHECK (char_length(btrim(p256dh)) > 0),
  auth TEXT NOT NULL CHECK (char_length(btrim(auth)) > 0),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_account
  ON push_subscriptions(user_id, account_id);

DROP TRIGGER IF EXISTS set_updated_at ON push_subscriptions;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select ON push_subscriptions;
CREATE POLICY push_subscriptions_select ON push_subscriptions
  FOR SELECT USING (auth.uid() = user_id AND is_account_member(account_id));

DROP POLICY IF EXISTS push_subscriptions_insert ON push_subscriptions;
CREATE POLICY push_subscriptions_insert ON push_subscriptions
  FOR INSERT WITH CHECK (auth.uid() = user_id AND is_account_member(account_id));

DROP POLICY IF EXISTS push_subscriptions_update ON push_subscriptions;
CREATE POLICY push_subscriptions_update ON push_subscriptions
  FOR UPDATE
  USING (auth.uid() = user_id AND is_account_member(account_id))
  WITH CHECK (auth.uid() = user_id AND is_account_member(account_id));

DROP POLICY IF EXISTS push_subscriptions_delete ON push_subscriptions;
CREATE POLICY push_subscriptions_delete ON push_subscriptions
  FOR DELETE USING (auth.uid() = user_id AND is_account_member(account_id));

-- 4. Server-managed VAPID keypair fallback (service_role only)
CREATE TABLE IF NOT EXISTS push_vapid_keys (
  id TEXT PRIMARY KEY DEFAULT 'default',
  public_key TEXT NOT NULL,
  private_key_encrypted TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE push_vapid_keys ENABLE ROW LEVEL SECURITY;
