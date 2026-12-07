import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const h = vi.hoisted(() => ({
  role: 'agent' as 'viewer' | 'agent' | 'admin' | 'owner',
  accountId: 'acct-1',
  userId: 'user-1',
  conversationFound: true,
  insertedRow: null as Record<string, unknown> | null,
  listedRows: [] as Record<string, unknown>[],
  processCronMock: vi.fn(),
}));

vi.mock('@/lib/i18n/translate', () => ({
  getT: () => (key: string) => key,
}));

vi.mock('@/lib/automations/admin-client', () => ({
  supabaseAdmin: () => ({}),
}));

vi.mock('@/lib/auth/account', () => {
  class ForbiddenError extends Error {
    readonly status = 403 as const;
  }
  class UnauthorizedError extends Error {
    readonly status = 401 as const;
  }
  return {
    ForbiddenError,
    UnauthorizedError,
    toErrorResponse: (err: unknown) => {
      if (err instanceof ForbiddenError || err instanceof UnauthorizedError) {
        return NextResponse.json({ error: err.message }, { status: err.status });
      }
      return NextResponse.json({ error: 'internal' }, { status: 500 });
    },
    requireRole: vi.fn(async (minRole: string) => {
      if (minRole === 'agent' && h.role === 'viewer') {
        throw new ForbiddenError('Forbidden');
      }
      return {
        accountId: h.accountId,
        userId: h.userId,
        role: h.role,
        account: { id: h.accountId, name: 'Acme' },
        supabase: {
          from(table: string) {
            let isInsert = false;
            const b: Record<string, unknown> = {
              select: () => b,
              eq: () => b,
              in: () => b,
              order: () =>
                Promise.resolve({ data: h.listedRows, error: null }),
              insert: (payload: Record<string, unknown>) => {
                isInsert = true;
                h.insertedRow = {
                  id: '11111111-1111-4111-8111-111111111111',
                  ...payload,
                };
                return b;
              },
              maybeSingle: () => {
                if (table === 'conversations') {
                  return Promise.resolve({
                    data: h.conversationFound ? { id: 'conv-1' } : null,
                    error: null,
                  });
                }
                return Promise.resolve({ data: null, error: null });
              },
              single: () => {
                if (isInsert) {
                  return Promise.resolve({ data: h.insertedRow, error: null });
                }
                return Promise.resolve({ data: null, error: null });
              },
            };
            return b;
          },
        },
      };
    }),
  };
});

vi.mock('@/lib/whatsapp/scheduled-messages', async () => {
  const { SendMessageError } = await import('@/lib/whatsapp/send-message');
  return {
    parseScheduledAt: (raw: unknown, now = new Date()) => {
      if (typeof raw !== 'string' || !raw.trim()) {
        throw new SendMessageError('bad_request', 'scheduled_at is required', 400);
      }
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) {
        throw new SendMessageError('bad_request', 'scheduled_at must be a valid ISO timestamp', 400);
      }
      if (d.getTime() <= now.getTime()) {
        throw new SendMessageError('bad_request', 'scheduled_at must be in the future', 400);
      }
      return d.toISOString();
    },
    processDueScheduledMessages: h.processCronMock,
  };
});

import { GET, POST } from './route';
import { GET as cronGET } from './cron/route';

const CONV_ID = '22222222-2222-4222-8222-222222222222';

describe('/api/whatsapp/scheduled', () => {
  beforeEach(() => {
    h.role = 'agent';
    h.conversationFound = true;
    h.insertedRow = null;
    h.listedRows = [];
    h.processCronMock.mockReset();
    process.env.AUTOMATION_CRON_SECRET = 'test-cron-secret';
  });

  it('rejects GET without a valid conversation_id UUID', async () => {
    const res = await GET(new Request('http://localhost/api/whatsapp/scheduled?conversation_id=bad'));
    expect(res.status).toBe(400);
  });

  it('returns scheduled messages for a valid conversation', async () => {
    h.listedRows = [{ id: 's1', content_text: 'Hi later' }];
    const res = await GET(
      new Request(`http://localhost/api/whatsapp/scheduled?conversation_id=${CONV_ID}`),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scheduled_messages: h.listedRows });
  });

  it('blocks viewers from scheduling messages', async () => {
    h.role = 'viewer';
    const res = await POST(
      new Request('http://localhost/api/whatsapp/scheduled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: CONV_ID,
          message_type: 'text',
          content_text: 'Hello',
          scheduled_at: new Date(Date.now() + 60_000).toISOString(),
        }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it('rejects past scheduled_at timestamps', async () => {
    const res = await POST(
      new Request('http://localhost/api/whatsapp/scheduled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: CONV_ID,
          message_type: 'text',
          content_text: 'Hello',
          scheduled_at: '2020-01-01T00:00:00.000Z',
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it('creates a pending scheduled message for valid future input', async () => {
    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    const res = await POST(
      new Request('http://localhost/api/whatsapp/scheduled', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: CONV_ID,
          message_type: 'text',
          content_text: 'Follow up tomorrow',
          scheduled_at: futureIso,
        }),
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.scheduled_message.status).toBe('pending');
    expect(body.scheduled_message.content_text).toBe('Follow up tomorrow');
    expect(body.scheduled_message.scheduled_at).toBe(futureIso);
  });
});

describe('GET /api/whatsapp/scheduled/cron', () => {
  it('returns 503 when AUTOMATION_CRON_SECRET is unset', async () => {
    delete process.env.AUTOMATION_CRON_SECRET;
    const res = await cronGET(
      new Request('http://localhost/api/whatsapp/scheduled/cron'),
    );
    expect(res.status).toBe(503);
  });

  it('returns 401 when x-cron-secret does not match', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'secret-1';
    const res = await cronGET(
      new Request('http://localhost/api/whatsapp/scheduled/cron', {
        headers: { 'x-cron-secret': 'wrong' },
      }),
    );
    expect(res.status).toBe(401);
  });

  it('processes due messages when authorized', async () => {
    process.env.AUTOMATION_CRON_SECRET = 'secret-1';
    h.processCronMock.mockResolvedValue({
      processed: 2,
      sent: 2,
      failed: 0,
      stalledFailed: 0,
    });
    const res = await cronGET(
      new Request('http://localhost/api/whatsapp/scheduled/cron', {
        headers: { 'x-cron-secret': 'secret-1' },
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      processed: 2,
      sent: 2,
      failed: 0,
      stalledFailed: 0,
    });
  });
});
