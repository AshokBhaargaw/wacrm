import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { SendMessageError } from '@/lib/whatsapp/send-message';
import { parseScheduledAt } from '@/lib/whatsapp/scheduled-messages';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

function notFound() {
  return NextResponse.json({ error: t('common.notFound') }, { status: 404 });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const { supabase, accountId } = await requireRole('agent');
    if (!isUuid(id)) return notFound();

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: t('common.invalidJson') },
        { status: 400 },
      );
    }

    const { data: existing, error: loadErr } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (loadErr) {
      return NextResponse.json({ error: loadErr.message }, { status: 500 });
    }
    if (!existing) return notFound();
    if (existing.status !== 'pending' && existing.status !== 'failed') {
      return NextResponse.json(
        { error: 'Only pending or failed scheduled messages can be updated' },
        { status: 409 },
      );
    }

    const { scheduled_at, content_text } = body as Record<string, unknown>;
    const update: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (scheduled_at !== undefined) {
      try {
        update.scheduled_at = parseScheduledAt(scheduled_at);
      } catch (err) {
        if (err instanceof SendMessageError) {
          return NextResponse.json(
            { error: err.message },
            { status: err.status },
          );
        }
        throw err;
      }
      // Rescheduling a failed item re-queues it as pending.
      if (existing.status === 'failed') {
        update.status = 'pending';
        update.error_message = null;
      }
    }

    if (content_text !== undefined) {
      if (existing.message_type !== 'text') {
        return NextResponse.json(
          { error: 'Only text scheduled messages support editing content_text' },
          { status: 400 },
        );
      }
      if (typeof content_text !== 'string' || !content_text.trim()) {
        return NextResponse.json(
          { error: 'content_text cannot be empty' },
          { status: 400 },
        );
      }
      update.content_text = content_text.trim();
    }

    if (Object.keys(update).length === 1) {
      return NextResponse.json({ scheduled_message: existing });
    }

    const { data: updated, error: updateErr } = await supabase
      .from('scheduled_messages')
      .update(update)
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', ['pending', 'failed'])
      .select('*')
      .maybeSingle();

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }
    if (!updated) return notFound();

    return NextResponse.json({ scheduled_message: updated });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const { supabase, accountId } = await requireRole('agent');
    if (!isUuid(id)) return notFound();

    const { data: cancelled, error } = await supabase
      .from('scheduled_messages')
      .update({
        status: 'cancelled',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('account_id', accountId)
      .in('status', ['pending', 'failed'])
      .select('id')
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!cancelled) return notFound();

    return NextResponse.json({ ok: true, id: cancelled.id });
  } catch (err) {
    return toErrorResponse(err);
  }
}
