import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sendNotificationMock, setVapidDetailsMock } = vi.hoisted(() => ({
  sendNotificationMock: vi.fn(),
  setVapidDetailsMock: vi.fn(),
}));

vi.mock("web-push", () => ({
  sendNotification: sendNotificationMock,
  setVapidDetails: setVapidDetailsMock,
  default: {
    sendNotification: sendNotificationMock,
    setVapidDetails: setVapidDetailsMock,
  },
}));

import {
  isWebPushConfigured,
  sendPushToUsers,
  urlBase64ToUint8Array,
} from "./web-push";

function createMockSupabase(rows: unknown[], deletedInCalls: string[][] = []) {
  return {
    from: (table: string) => {
      if (table !== "push_subscriptions") throw new Error(`Unexpected table ${table}`);
      return {
        select: () => ({
          eq: () => ({
            in: () => Promise.resolve({ data: rows, error: null }),
            then: (resolve: (val: unknown) => void) =>
              resolve({ data: rows, error: null }),
          }),
        }),
        delete: () => ({
          in: (_col: string, ids: string[]) => {
            deletedInCalls.push(ids);
            return Promise.resolve({ error: null });
          },
        }),
      };
    },
  };
}

describe("web-push helper", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "BTestPublicKey";
    process.env.VAPID_PRIVATE_KEY = "TestPrivateKey";
    process.env.VAPID_SUBJECT = "mailto:test@example.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("reports configured only when both VAPID keys are present", () => {
    expect(isWebPushConfigured()).toBe(true);
    delete process.env.VAPID_PRIVATE_KEY;
    expect(isWebPushConfigured()).toBe(false);
  });

  it("early-exits when VAPID keys are missing", async () => {
    delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const result = await sendPushToUsers({
      supabaseAdmin: createMockSupabase([]),
      accountId: "acc-1",
      payload: { title: "Hi", body: "World", url: "/inbox" },
    });
    expect(result).toEqual({ sent: 0, failed: 0, removed: 0 });
    expect(sendNotificationMock).not.toHaveBeenCalled();
  });

  it("sends push notifications and prunes 410/404 stale subscriptions", async () => {
    const deleted: string[][] = [];
    const subs = [
      {
        id: "sub-1",
        user_id: "u-1",
        endpoint: "https://push.example/1",
        p256dh: "key1",
        auth: "auth1",
      },
      {
        id: "sub-2",
        user_id: "u-2",
        endpoint: "https://push.example/2",
        p256dh: "key2",
        auth: "auth2",
      },
      {
        id: "sub-3",
        user_id: "u-3",
        endpoint: "https://push.example/3",
        p256dh: "key3",
        auth: "auth3",
      },
    ];

    sendNotificationMock
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ statusCode: 410 })
      .mockRejectedValueOnce({ statusCode: 500 });

    const result = await sendPushToUsers({
      supabaseAdmin: createMockSupabase(subs, deleted),
      accountId: "acc-1",
      payload: { title: "Alice", body: "Hello!", url: "/inbox?c=c1", tag: "c1" },
    });

    expect(setVapidDetailsMock).toHaveBeenCalledWith(
      "mailto:test@example.com",
      "BTestPublicKey",
      "TestPrivateKey",
    );
    expect(result).toEqual({ sent: 1, failed: 1, removed: 1 });
    expect(deleted).toEqual([["sub-2"]]);
  });

  it("decodes base64url VAPID key to Uint8Array", () => {
    const arr = urlBase64ToUint8Array("AQAB");
    expect(Array.from(arr)).toEqual([1, 0, 1]);
  });
});
