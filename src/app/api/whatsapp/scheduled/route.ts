import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import {
  SendMessageError,
  validateSendMessageParams,
} from '@/lib/whatsapp/send-message';
import { parseScheduledAt } from '@/lib/whatsapp/scheduled-messages';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await requireRole('viewer');
    const url = new URL(request.url);
    const conversationId = url.searchParams.get('conversation_id') ?? '';

    if (!isUuid(conversationId)) {
      return NextResponse.json(
        { error: 'conversation_id must be a valid UUID' },
        { status: 400 },
      );
    }

    const { data, error } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('account_id', accountId)
      .eq('conversation_id', conversationId)
      .in('status', ['pending', 'processing', 'failed'])
      .order('scheduled_at', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ scheduled_messages: data ?? [] });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent');

    const limit = checkRateLimit(`scheduled:${userId}`, RATE_LIMITS.send);
    if (!limit.success) {
      return rateLimitResponse(limit);
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: t('common.invalidJson') },
        { status: 400 },
      );
    }

    const {
      conversation_id,
      message_type,
      content_text,
      media_url,
      filename,
      template_name,
      template_language,
      template_params,
      template_message_params,
      interactive_payload,
      reply_to_message_id,
      scheduled_at,
    } = body as Record<string, unknown>;

    if (typeof conversation_id !== 'string' || !isUuid(conversation_id)) {
      return NextResponse.json(
        { error: 'conversation_id must be a valid UUID' },
        { status: 400 },
      );
    }

    let normalizedScheduledAt: string;
    try {
      validateSendMessageParams({
        messageType: typeof message_type === 'string' ? message_type : '',
        contentText: typeof content_text === 'string' ? content_text : null,
        mediaUrl: typeof media_url === 'string' ? media_url : null,
        templateName:
          typeof template_name === 'string' ? template_name : null,
        interactivePayload:
          (interactive_payload as Parameters<
            typeof validateSendMessageParams
          >[0]['interactivePayload']) ?? null,
      });
      normalizedScheduledAt = parseScheduledAt(scheduled_at);
    } catch (err) {
      if (err instanceof SendMessageError) {
        return NextResponse.json(
          { error: err.message },
          { status: err.status },
        );
      }
      throw err;
    }

    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversation_id)
      .eq('account_id', accountId)
      .maybeSingle();

    if (convErr || !conversation) {
      return NextResponse.json(
        { error: t('common.conversationNotFound') },
        { status: 404 },
      );
    }

    if (reply_to_message_id != null) {
      if (
        typeof reply_to_message_id !== 'string' ||
        !isUuid(reply_to_message_id)
      ) {
        return NextResponse.json(
          { error: 'reply_to_message_id must be a valid UUID' },
          { status: 400 },
        );
      }
      const { data: parent, error: parentErr } = await supabase
        .from('messages')
        .select('id')
        .eq('id', reply_to_message_id)
        .eq('conversation_id', conversation_id)
        .maybeSingle();
      if (parentErr || !parent) {
        return NextResponse.json(
          { error: 'reply_to_message_id not found in this conversation' },
          { status: 400 },
        );
      }
    }

    const { data: inserted, error: insertErr } = await supabase
      .from('scheduled_messages')
      .insert({
        account_id: accountId,
        conversation_id,
        created_by: userId,
        message_type,
        content_text: typeof content_text === 'string' ? content_text : null,
        media_url: typeof media_url === 'string' ? media_url : null,
        filename: typeof filename === 'string' ? filename : null,
        template_name: typeof template_name === 'string' ? template_name : null,
        template_language:
          typeof template_language === 'string' ? template_language : null,
        template_params: Array.isArray(template_params)
          ? template_params
          : null,
        template_message_params:
          template_message_params && typeof template_message_params === 'object'
            ? template_message_params
            : null,
        interactive_payload:
          interactive_payload && typeof interactive_payload === 'object'
            ? interactive_payload
            : null,
        reply_to_message_id:
          typeof reply_to_message_id === 'string' ? reply_to_message_id : null,
        scheduled_at: normalizedScheduledAt,
        status: 'pending',
      })
      .select('*')
      .single();

    if (insertErr || !inserted) {
      return NextResponse.json(
        { error: insertErr?.message ?? t('common.insertFailed') },
        { status: 500 },
      );
    }

    return NextResponse.json(
      { scheduled_message: inserted },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
