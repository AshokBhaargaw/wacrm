-- ============================================================
-- 064_contact_name_prefix
--
-- Allow each account to configure an optional prefix automatically
-- prepended to the saved contact name when a new customer messages on
-- WhatsApp and is auto-created by the inbound webhook (e.g. "WA - ").
--
-- Stored on `accounts` (like `default_currency` and
-- `reply_target_minutes`) so the setting persists across WhatsApp
-- configuration resets.
--
-- RLS: no change needed. `accounts_select` allows all account members
-- to read, and `accounts_update` (migration 017) already restricts
-- updates to admins+.
-- ============================================================

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS new_contact_name_prefix TEXT NOT NULL DEFAULT '';

ALTER TABLE accounts
  DROP CONSTRAINT IF EXISTS accounts_new_contact_name_prefix_length;
ALTER TABLE accounts
  ADD CONSTRAINT accounts_new_contact_name_prefix_length
  CHECK (char_length(new_contact_name_prefix) <= 64);
