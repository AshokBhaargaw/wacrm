import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { processDueScheduledMessages } from '@/lib/whatsapp/scheduled-messages';

/**
 * Trigger delivery of any due `scheduled_messages` rows for the caller's
 * account. Used by the open Inbox thread when a scheduled item's `scheduled_at`
 * arrives so scheduled sends work in local dev / single-user sessions even if
 * no external cron pinger is configured.
 */
export async function POST() {
  try {
    const { supabase, accountId } = await requireRole('agent');
    const result = await processDueScheduledMessages(
      supabase,
      20,
      new Date(),
      accountId,
    );
    return NextResponse.json(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
