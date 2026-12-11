import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getCurrentAccountMock } = vi.hoisted(() => ({
  getCurrentAccountMock: vi.fn(),
}));

vi.mock("@/lib/auth/account", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/account")>(
    "@/lib/auth/account",
  );
  return {
    ...actual,
    getCurrentAccount: getCurrentAccountMock,
  };
});

import { DELETE, GET, POST } from "./route";

describe("/api/notifications/push", () => {
  const originalEnv = { ...process.env };
  const upsertMock = vi.fn();
  const deleteEqMock = vi.fn();
  const selectLimitMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "BTestPublicKey";
    process.env.VAPID_PRIVATE_KEY = "TestPrivateKey";

    upsertMock.mockResolvedValue({ error: null });
    deleteEqMock.mockReturnValue({
      eq: vi.fn().mockResolvedValue({ error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ error: null }),
    });
    selectLimitMock.mockReturnValue({
      eq: vi.fn().mockResolvedValue({ data: [{ id: "sub-1" }], error: null }),
      then: (resolve: (v: unknown) => void) =>
        resolve({ data: [{ id: "sub-1" }], error: null }),
    });

    getCurrentAccountMock.mockResolvedValue({
      userId: "user-1",
      accountId: "acc-1",
      supabase: {
        from: () => ({
          select: () => ({
            eq: () => ({
              limit: selectLimitMock,
            }),
          }),
          upsert: upsertMock,
          delete: () => ({
            eq: deleteEqMock,
          }),
        }),
      },
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("GET returns push configuration and subscription status", async () => {
    const res = await GET(new Request("https://app.test/api/notifications/push"));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      configured: true,
      publicKey: "BTestPublicKey",
      subscribed: true,
    });
  });

  it("POST rejects invalid endpoints with 400", async () => {
    const res = await POST(
      new Request("https://app.test/api/notifications/push", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "ftp://invalid.example/push",
          keys: { p256dh: "abc", auth: "def" },
        }),
      }),
    );
    expect(res.status).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it("POST saves a valid push subscription", async () => {
    const res = await POST(
      new Request("https://app.test/api/notifications/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "user-agent": "Vitest",
        },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/abc",
          keys: { p256dh: "p256dh-key", auth: "auth-key" },
        }),
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(upsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        account_id: "acc-1",
        user_id: "user-1",
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        p256dh: "p256dh-key",
        auth: "auth-key",
      }),
      { onConflict: "user_id,endpoint" },
    );
  });

  it("DELETE removes subscription", async () => {
    const res = await DELETE(
      new Request("https://app.test/api/notifications/push", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        }),
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
  });
});
