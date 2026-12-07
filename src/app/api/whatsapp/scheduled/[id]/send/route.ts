import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  claimScheduledMessage,
  dispatchScheduledMessageRow,
} from '@/lib/whatsapp/scheduled-messages';
import type { ScheduledMessage } from '@/types';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const { supabase, accountId, userId } = await requireRole('agent');
    if (!isUuid(id)) {
      return NextResponse.json({ error: t('common.notFound') }, { status: 404 });
    }

    const limit = checkRateLimit(`send:${userId}`, RATE_LIMITS.send);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const { data: row, error: loadErr } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (loadErr) {
      return NextResponse.json({ error: loadErr.message }, { status: 500 });
    }
    if (!row) {
      return NextResponse.json({ error: t('common.notFound') }, { status: 404 });
    }

    const claimed = await claimScheduledMessage(supabase, id, accountId, [
      'pending',
      'failed',
    ]);
    if (!claimed) {
      return NextResponse.json(
        { error: 'Scheduled message is already processing or completed' },
        { status: 409 },
      );
    }

    const outcome = await dispatchScheduledMessageRow(
      supabase,
      row as ScheduledMessage,
    );
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 502 });
    }

    return NextResponse.json({
      ok: true,
      message_id: outcome.messageId,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
