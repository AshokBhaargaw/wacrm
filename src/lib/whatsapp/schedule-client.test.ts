import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scheduleFollowUpAtDueTime } from "./schedule-client";

function createFakeSupabase(opts: {
  conversationId: string | null;
  lastCustomerAt?: string | null;
}): SupabaseClient {
  return {
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          if (table === "conversations") {
            return {
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: opts.conversationId ? { id: opts.conversationId } : null,
                  }),
                }),
              }),
            };
          }
          return {
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({
                    data: opts.lastCustomerAt
                      ? { created_at: opts.lastCustomerAt }
                      : null,
                  }),
                }),
              }),
            }),
          };
        },
      }),
    }),
  } as unknown as SupabaseClient;
}

describe("scheduleFollowUpAtDueTime", () => {
  it("schedules immediately at task.due_at when due_at is in the future", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        scheduled_message: { id: "sm-1", status: "pending" },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const supabase = createFakeSupabase({
        conversationId: "conv-1",
        lastCustomerAt: "2026-12-11T18:00:00.000Z",
      });
      const res = await scheduleFollowUpAtDueTime({
        supabase,
        task: {
          title: "Hello, aap Ramdevra pahuch gye?",
          due_at: "2026-12-11T19:00:00.000Z",
        },
        contactId: "contact-1",
        now: new Date("2026-12-11T18:30:00.000Z"),
      });

      expect(res).toEqual({
        status: "scheduled",
        scheduledMessage: { id: "sm-1", status: "pending" },
      });
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/whatsapp/scheduled",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            conversation_id: "conv-1",
            message_type: "text",
            content_text: "Hello, aap Ramdevra pahuch gye?",
            scheduled_at: "2026-12-11T19:00:00.000Z",
          }),
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("returns needs_future_time when due_at is in the past", async () => {
    const supabase = createFakeSupabase({
      conversationId: "conv-1",
      lastCustomerAt: "2026-12-11T18:00:00.000Z",
    });
    const res = await scheduleFollowUpAtDueTime({
      supabase,
      task: {
        title: "Hello, aap kal aa re ho na?",
        due_at: "2026-12-11T17:00:00.000Z",
      },
      contactId: "contact-1",
      now: new Date("2026-12-11T18:30:00.000Z"),
    });

    expect(res).toEqual({
      status: "needs_future_time",
      target: {
        conversationId: "conv-1",
        sessionExpiresAt: new Date("2026-12-12T18:00:00.000Z"),
      },
    });
  });

  it("returns no_conversation when the contact has no conversation", async () => {
    const supabase = createFakeSupabase({ conversationId: null });
    const res = await scheduleFollowUpAtDueTime({
      supabase,
      task: {
        title: "Hello",
        due_at: "2026-12-11T19:00:00.000Z",
      },
      contactId: "contact-1",
      now: new Date("2026-12-11T18:30:00.000Z"),
    });

    expect(res).toEqual({ status: "no_conversation" });
  });
});
