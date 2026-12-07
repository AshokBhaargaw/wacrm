import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/whatsapp/send-message', () => {
  class SendMessageError extends Error {
    readonly code: string;
    readonly status: number;
    constructor(code: string, message: string, status: number) {
      super(message);
      this.name = 'SendMessageError';
      this.code = code;
      this.status = status;
    }
  }
  return {
    SendMessageError,
    sendMessageToConversation: sendMock,
  };
});

import {
  parseScheduledAt,
  processDueScheduledMessages,
} from './scheduled-messages';
import type { ScheduledMessage } from '@/types';

interface FakeState {
  rows: ScheduledMessage[];
  claimShouldFailForIds: Set<string>;
}

function makeFakeDb(state: FakeState): SupabaseClient {
  return {
    from(table: string) {
      if (table !== 'scheduled_messages') {
        throw new Error(`Unexpected table: ${table}`);
      }
      let mode: 'select' | 'update' = 'select';
      let patch: Partial<ScheduledMessage> = {};
      const filters: Array<(r: ScheduledMessage) => boolean> = [];
      let orderAsc = true;
      let limitVal = Infinity;

      const exec = (): { data: unknown; error: null } => {
        const matched = state.rows.filter((r) => filters.every((f) => f(r)));
        if (mode === 'update') {
          const updated: ScheduledMessage[] = [];
          for (const r of matched) {
            if (
              patch.status === 'processing' &&
              state.claimShouldFailForIds.has(r.id)
            ) {
              continue;
            }
            Object.assign(r, patch);
            updated.push({ ...r });
          }
          return { data: updated, error: null };
        }
        const sorted = matched
          .slice()
          .sort((a, b) =>
            orderAsc
              ? a.scheduled_at.localeCompare(b.scheduled_at)
              : b.scheduled_at.localeCompare(a.scheduled_at),
          )
          .slice(0, limitVal);
        return { data: sorted.map((r) => ({ ...r })), error: null };
      };

      const builder: Record<string, unknown> = {
        select() {
          return builder;
        },
        update(values: Partial<ScheduledMessage>) {
          mode = 'update';
          patch = values;
          return builder;
        },
        eq(col: keyof ScheduledMessage, val: unknown) {
          filters.push((r) => r[col] === val);
          return builder;
        },
        in(col: keyof ScheduledMessage, vals: unknown[]) {
          filters.push((r) => vals.includes(r[col]));
          return builder;
        },
        lte(col: keyof ScheduledMessage, val: string) {
          filters.push((r) => String(r[col] ?? '') <= val);
          return builder;
        },
        lt(col: keyof ScheduledMessage, val: string) {
          filters.push((r) => String(r[col] ?? '') < val);
          return builder;
        },
        order(_col: string, opts?: { ascending?: boolean }) {
          orderAsc = opts?.ascending ?? true;
          return builder;
        },
        limit(n: number) {
          limitVal = n;
          return builder;
        },
        maybeSingle() {
          const res = exec();
          const list = res.data as unknown[];
          return Promise.resolve({ data: list[0] ?? null, error: null });
        },
        then(
          onFulfilled?: (v: { data: unknown; error: null }) => unknown,
          onRejected?: (e: unknown) => unknown,
        ) {
          return Promise.resolve(exec()).then(onFulfilled, onRejected);
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

function makeRow(overrides: Partial<ScheduledMessage> = {}): ScheduledMessage {
  return {
    id: 'sched-1',
    account_id: 'acct-1',
    conversation_id: 'conv-1',
    created_by: 'user-1',
    message_type: 'text',
    content_text: 'Hello later',
    scheduled_at: '2026-01-01T10:00:00.000Z',
    status: 'pending',
    created_at: '2026-01-01T09:00:00.000Z',
    updated_at: '2026-01-01T09:00:00.000Z',
    ...overrides,
  };
}

describe('parseScheduledAt', () => {
  const now = new Date('2026-01-01T10:00:00.000Z');

  it('rejects empty, invalid, and past timestamps', () => {
    expect(() => parseScheduledAt('', now)).toThrow('scheduled_at is required');
    expect(() => parseScheduledAt('not-a-date', now)).toThrow(
      'scheduled_at must be a valid ISO timestamp',
    );
    expect(() =>
      parseScheduledAt('2026-01-01T10:00:00.000Z', now),
    ).toThrow('scheduled_at must be in the future');
    expect(() =>
      parseScheduledAt('2026-01-01T09:59:00.000Z', now),
    ).toThrow('scheduled_at must be in the future');
  });

  it('normalizes a valid future timestamp to ISO UTC', () => {
    expect(parseScheduledAt('2026-01-01T12:30:00+02:00', now)).toBe(
      '2026-01-01T10:30:00.000Z',
    );
  });
});

describe('processDueScheduledMessages', () => {
  beforeEach(() => {
    sendMock.mockReset();
  });

  it('delivers due rows, records sent_message_id, skips unclaimed, and marks failures', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const state: FakeState = {
      claimShouldFailForIds: new Set(['sched-raced']),
      rows: [
        makeRow({
          id: 'sched-ok',
          scheduled_at: '2026-01-01T11:55:00.000Z',
          content_text: 'Ping 1',
        }),
        makeRow({
          id: 'sched-fail',
          scheduled_at: '2026-01-01T11:56:00.000Z',
          content_text: 'Ping 2',
        }),
        makeRow({
          id: 'sched-raced',
          scheduled_at: '2026-01-01T11:57:00.000Z',
        }),
        makeRow({
          id: 'sched-future',
          scheduled_at: '2026-01-01T13:00:00.000Z',
        }),
        makeRow({
          id: 'sched-stalled',
          status: 'processing',
          claimed_at: '2026-01-01T11:40:00.000Z',
        }),
      ],
    };

    sendMock
      .mockResolvedValueOnce({ messageId: 'msg-101', whatsappMessageId: 'wamid-1' })
      .mockRejectedValueOnce(new Error('Meta 24h window closed'));

    const result = await processDueScheduledMessages(makeFakeDb(state), 50, now);

    expect(result).toEqual({
      processed: 2,
      sent: 1,
      failed: 1,
      stalledFailed: 1,
    });
    expect(sendMock).toHaveBeenCalledTimes(2);

    const byId = new Map(state.rows.map((r) => [r.id, r]));
    expect(byId.get('sched-ok')?.status).toBe('sent');
    expect(byId.get('sched-ok')?.sent_message_id).toBe('msg-101');
    expect(byId.get('sched-fail')?.status).toBe('failed');
    expect(byId.get('sched-fail')?.error_message).toBe('Meta 24h window closed');
    expect(byId.get('sched-raced')?.status).toBe('pending');
    expect(byId.get('sched-future')?.status).toBe('pending');
    expect(byId.get('sched-stalled')?.status).toBe('failed');
  });

  it('scopes processing to accountId when provided', async () => {
    const now = new Date('2026-01-01T12:00:00.000Z');
    const state: FakeState = {
      claimShouldFailForIds: new Set(),
      rows: [
        makeRow({
          id: 'sched-acct1',
          account_id: 'acct-1',
          scheduled_at: '2026-01-01T11:55:00.000Z',
        }),
        makeRow({
          id: 'sched-acct2',
          account_id: 'acct-2',
          scheduled_at: '2026-01-01T11:55:00.000Z',
        }),
      ],
    };

    sendMock.mockResolvedValue({
      messageId: 'msg-200',
      whatsappMessageId: 'wamid-2',
    });

    const result = await processDueScheduledMessages(
      makeFakeDb(state),
      50,
      now,
      'acct-1',
    );

    expect(result).toEqual({
      processed: 1,
      sent: 1,
      failed: 0,
      stalledFailed: 0,
    });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const byId = new Map(state.rows.map((r) => [r.id, r]));
    expect(byId.get('sched-acct1')?.status).toBe('sent');
    expect(byId.get('sched-acct2')?.status).toBe('pending');
  });
});
