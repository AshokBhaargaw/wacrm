import type { SupabaseClient } from '@supabase/supabase-js';
import type { ScheduledMessage, ScheduledMessageStatus } from '@/types';
import {
  sendMessageToConversation,
  SendMessageError,
} from '@/lib/whatsapp/send-message';

const STALL_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Validate and normalize a scheduled send timestamp.
 * Must be a valid ISO-8601 / Date-parsable string strictly in the future.
 */
export function parseScheduledAt(raw: unknown, now = new Date()): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new SendMessageError(
      'bad_request',
      'scheduled_at is required',
      400,
    );
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new SendMessageError(
      'bad_request',
      'scheduled_at must be a valid ISO timestamp',
      400,
    );
  }
  if (parsed.getTime() <= now.getTime()) {
    throw new SendMessageError(
      'bad_request',
      'scheduled_at must be in the future',
      400,
    );
  }
  return parsed.toISOString();
}

/**
 * Atomically claim a scheduled_messages row for delivery so overlapping
 * cron runs or a concurrent manual "send now" click cannot double-send.
 */
export async function claimScheduledMessage(
  db: SupabaseClient,
  id: string,
  accountId: string,
  allowedStatuses: ScheduledMessageStatus[] = ['pending'],
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const { data, error } = await db
    .from('scheduled_messages')
    .update({
      status: 'processing',
      claimed_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', id)
    .eq('account_id', accountId)
    .in('status', allowedStatuses)
    .select('id')
    .maybeSingle();

  if (error) {
    console.error('[scheduled-messages] claim failed:', error.message);
    return false;
  }
  return Boolean(data);
}

/**
 * Mark rows stuck in `processing` past STALL_TIMEOUT_MS as `failed` rather
 * than re-queueing them, so an interrupted worker never risks double-sending
 * a message that already reached Meta.
 */
export async function failStalledScheduledMessages(
  db: SupabaseClient,
  now = new Date(),
): Promise<number> {
  const cutoffIso = new Date(now.getTime() - STALL_TIMEOUT_MS).toISOString();
  const nowIso = now.toISOString();
  const { data, error } = await db
    .from('scheduled_messages')
    .update({
      status: 'failed',
      claimed_at: null,
      error_message: 'Timed out while sending scheduled message',
      updated_at: nowIso,
    })
    .eq('status', 'processing')
    .lt('claimed_at', cutoffIso)
    .select('id');

  if (error) {
    console.error('[scheduled-messages] stalled sweep failed:', error.message);
    return 0;
  }
  return data?.length ?? 0;
}

/**
 * Deliver a claimed scheduled_messages row via sendMessageToConversation and
 * record the terminal status (`sent` or `failed`) back on the row.
 */
export async function dispatchScheduledMessageRow(
  db: SupabaseClient,
  row: ScheduledMessage,
): Promise<{ ok: true; messageId: string } | { ok: false; error: string }> {
  const nowIso = new Date().toISOString();
  try {
    const result = await sendMessageToConversation(db, row.account_id, {
      conversationId: row.conversation_id,
      messageType: row.message_type,
      contentText: row.content_text ?? undefined,
      mediaUrl: row.media_url ?? undefined,
      filename: row.filename ?? undefined,
      templateName: row.template_name ?? undefined,
      templateLanguage: row.template_language ?? undefined,
      templateParams: row.template_params ?? undefined,
      templateMessageParams: row.template_message_params ?? undefined,
      interactivePayload: row.interactive_payload ?? undefined,
      replyToMessageId: row.reply_to_message_id ?? undefined,
      senderId: row.created_by ?? undefined,
    });

    await db
      .from('scheduled_messages')
      .update({
        status: 'sent',
        sent_message_id: result.messageId,
        error_message: null,
        claimed_at: null,
        updated_at: nowIso,
      })
      .eq('id', row.id)
      .eq('account_id', row.account_id);

    return { ok: true, messageId: result.messageId };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to send scheduled message';
    await db
      .from('scheduled_messages')
      .update({
        status: 'failed',
        error_message: message,
        claimed_at: null,
        updated_at: nowIso,
      })
      .eq('id', row.id)
      .eq('account_id', row.account_id);

    return { ok: false, error: message };
  }
}

export interface ProcessScheduledResult {
  processed: number;
  sent: number;
  failed: number;
  stalledFailed: number;
}

/**
 * Drain due pending scheduled_messages rows whose scheduled_at <= now.
 */
export async function processDueScheduledMessages(
  db: SupabaseClient,
  limit = 50,
  now = new Date(),
  accountId?: string,
): Promise<ProcessScheduledResult> {
  const stalledFailed = await failStalledScheduledMessages(db, now);

  let query = db
    .from('scheduled_messages')
    .select('*')
    .eq('status', 'pending')
    .lte('scheduled_at', now.toISOString());

  if (accountId) {
    query = query.eq('account_id', accountId);
  }

  const { data: due, error } = await query
    .order('scheduled_at', { ascending: true })
    .limit(limit);

  if (error) {
    throw new Error(error.message);
  }
  if (!due || due.length === 0) {
    return { processed: 0, sent: 0, failed: 0, stalledFailed };
  }

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const row of due as ScheduledMessage[]) {
    const claimed = await claimScheduledMessage(db, row.id, row.account_id, [
      'pending',
    ]);
    if (!claimed) continue;

    processed += 1;
    const outcome = await dispatchScheduledMessageRow(db, row);
    if (outcome.ok) sent += 1;
    else failed += 1;
  }

  return { processed, sent, failed, stalledFailed };
}
