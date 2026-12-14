import { NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/auth/cron';
import { supabaseAdmin } from '@/lib/automations/admin-client';
import { processDueScheduledMessages } from '@/lib/whatsapp/scheduled-messages';

/**
 * Drain due `scheduled_messages` rows whose `scheduled_at <= now()`.
 * Secured with `x-cron-secret` (`AUTOMATION_CRON_SECRET`) or
 * `Authorization: Bearer` (`CRON_SECRET` / `AUTOMATION_CRON_SECRET`),
 * matching `/api/automations/cron` and `/api/flows/cron`.
 */
export async function GET(request: Request) {
  const authError = authorizeCronRequest(request);
  if (authError) return authError;

  try {
    const result = await processDueScheduledMessages(supabaseAdmin());
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cron run failed';
    console.error('[scheduled-messages-cron] failed:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
