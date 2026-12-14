import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildFollowUpTaskPayload,
  createFollowUpTaskFromMessage,
  isScheduleOutside24hWindow,
  scheduleFollowUpAtDueTime,
} from "./schedule-client";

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

describe("isScheduleOutside24hWindow", () => {
  it("flags targets at or past sessionExpiresAt", () => {
    const expiresAt = new Date("2026-12-15T12:00:00.000Z");
    expect(
      isScheduleOutside24hWindow({
        target: new Date("2026-12-15T11:59:00.000Z"),
        sessionExpiresAt: expiresAt,
      }),
    ).toBe(false);
    expect(
      isScheduleOutside24hWindow({
        target: new Date("2026-12-15T12:00:00.000Z"),
        sessionExpiresAt: expiresAt,
      }),
    ).toBe(true);
  });

  it("flags targets over 24h from now when warnAfter24h is enabled without sessionExpiresAt", () => {
    const nowMs = Date.parse("2026-12-14T12:00:00.000Z");
    expect(
      isScheduleOutside24hWindow({
        target: new Date("2026-12-15T12:00:00.000Z"),
        sessionExpiresAt: null,
        warnAfter24h: true,
        nowMs,
      }),
    ).toBe(false);
    expect(
      isScheduleOutside24hWindow({
        target: new Date("2026-12-15T12:01:00.000Z"),
        sessionExpiresAt: null,
        warnAfter24h: true,
        nowMs,
      }),
    ).toBe(true);
  });

  it("stays false for templates (no sessionExpiresAt and warnAfter24h false)", () => {
    expect(
      isScheduleOutside24hWindow({
        target: new Date("2027-01-14T14:00:00.000Z"),
        sessionExpiresAt: null,
        warnAfter24h: false,
      }),
    ).toBe(false);
  });
});

describe("buildFollowUpTaskPayload & createFollowUpTaskFromMessage", () => {
  it("builds a follow_up task payload and preserves long message bodies in description", () => {
    expect(
      buildFollowUpTaskPayload({
        text: "  Hello, Kal kitne baje aaOge?  ",
        dueAtIso: "2027-01-14T14:24:00.000Z",
        contactId: "c-1",
      }),
    ).toEqual({
      title: "Hello, Kal kitne baje aaOge?",
      description: null,
      task_type: "follow_up",
      priority: "medium",
      due_at: "2027-01-14T14:24:00.000Z",
      contact_id: "c-1",
    });

    const longText = "a".repeat(250);
    const longPayload = buildFollowUpTaskPayload({
      text: longText,
      dueAtIso: "2027-01-14T14:24:00.000Z",
    });
    expect(longPayload.title).toHaveLength(200);
    expect(longPayload.title.endsWith("…")).toBe(true);
    expect(longPayload.description).toBe(longText);
  });

  it("posts the follow-up task to /api/tasks", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          task: {
            id: "t-1",
            title: "Hello, Kal kitne baje aaOge?",
            due_at: "2027-01-14T14:24:00.000Z",
          },
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    try {
      const res = await createFollowUpTaskFromMessage({
        text: "Hello, Kal kitne baje aaOge?",
        dueAtIso: "2027-01-14T14:24:00.000Z",
        contactId: "c-1",
      });
      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks",
        expect.objectContaining({ method: "POST" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
