import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidHeaders,
  encryptWebPushPayload,
  generateVapidKeyPair,
  isValidPushEndpoint,
  isWebPushConfigured,
  sendPushToUsers,
  sendWebPushNotification,
  urlBase64ToUint8Array,
} from "./web-push";

function decryptAes128GcmForTest(
  encryptedBody: Buffer,
  uaEcdh: crypto.ECDH,
  authSecret: Buffer,
): string {
  const salt = encryptedBody.subarray(0, 16);
  const rs = encryptedBody.readUInt32BE(16);
  expect(rs).toBe(4096);
  const idlen = encryptedBody[20];
  expect(idlen).toBe(65);
  const asPublic = encryptedBody.subarray(21, 21 + idlen);
  const ciphertextWithTag = encryptedBody.subarray(21 + idlen);

  const uaPublic = uaEcdh.getPublicKey();
  const sharedSecret = uaEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(
    crypto.hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32),
  );
  const cek = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0", "utf8"),
      16,
    ),
  );
  const nonce = Buffer.from(
    crypto.hkdfSync(
      "sha256",
      ikm,
      salt,
      Buffer.from("Content-Encoding: nonce\0", "utf8"),
      12,
    ),
  );

  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16);
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16);
  const decipher = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(tag);
  const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  expect(padded[padded.length - 1]).toBe(0x02);
  return padded.subarray(0, padded.length - 1).toString("utf8");
}

function makeSubKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    p256dh: base64UrlEncode(ecdh.getPublicKey()),
    auth: base64UrlEncode(crypto.randomBytes(16)),
  };
}

function createMockSupabase(rows: unknown[], deletedInCalls: string[][] = []) {
  return {
    from: (table: string) => {
      if (table === "push_vapid_keys") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: null, error: new Error("no db keys") }),
            }),
          }),
        };
      }
      if (table !== "push_subscriptions") {
        throw new Error(`Unexpected table ${table}`);
      }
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

describe("web-push crypto & delivery", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    const keys = generateVapidKeyPair();
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = "mailto:test@example.com";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("reports configured only when both VAPID env keys are present", () => {
    expect(isWebPushConfigured()).toBe(true);
    delete process.env.VAPID_PRIVATE_KEY;
    expect(isWebPushConfigured()).toBe(false);
  });

  it("decodes base64url VAPID key to Uint8Array", () => {
    const arr = urlBase64ToUint8Array("AQAB");
    expect(Array.from(arr)).toEqual([1, 0, 1]);
  });

  it("generates valid P-256 VAPID keys and signs a verifiable ES256 JWT", () => {
    const keys = generateVapidKeyPair();
    expect(base64UrlDecode(keys.publicKey)).toHaveLength(65);
    expect(base64UrlDecode(keys.privateKey)).toHaveLength(32);

    const headers = buildVapidHeaders(
      "https://fcm.googleapis.com/fcm/send/abc",
      { ...keys, subject: "mailto:admin@example.com" },
      1_700_000_000,
    );

    expect(headers.Authorization).toMatch(/^vapid t=[^.]+.[^.]+.[^,]+, k=/);
    const token = headers.Authorization.slice("vapid t=".length).split(",")[0];
    const [h, c, s] = token.split(".");
    const claims = JSON.parse(base64UrlDecode(c).toString("utf8")) as {
      aud: string;
      exp: number;
      sub: string;
    };
    expect(claims).toEqual({
      aud: "https://fcm.googleapis.com",
      exp: 1_700_000_000 + 12 * 3600,
      sub: "mailto:admin@example.com",
    });

    const pubBuf = base64UrlDecode(keys.publicKey);
    const pubKeyObj = crypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: base64UrlEncode(pubBuf.subarray(1, 33)),
        y: base64UrlEncode(pubBuf.subarray(33, 65)),
      },
      format: "jwk",
    });
    const verified = crypto.verify(
      "sha256",
      Buffer.from(`${h}.${c}`),
      { key: pubKeyObj, dsaEncoding: "ieee-p1363" },
      base64UrlDecode(s),
    );
    expect(verified).toBe(true);
  });

  it("encrypts payloads using RFC 8291 aes128gcm round-trip", () => {
    const uaEcdh = crypto.createECDH("prime256v1");
    uaEcdh.generateKeys();
    const authSecret = crypto.randomBytes(16);

    const payload = JSON.stringify({
      title: "Task due: Call Priya",
      body: "Follow up on quote",
      url: "/tasks?task=123",
    });

    const body = encryptWebPushPayload(payload, {
      p256dh: base64UrlEncode(uaEcdh.getPublicKey()),
      auth: base64UrlEncode(authSecret),
    });

    const decrypted = decryptAes128GcmForTest(body, uaEcdh, authSecret);
    expect(JSON.parse(decrypted)).toEqual(JSON.parse(payload));
  });

  it("validates HTTPS and localhost push endpoints", () => {
    expect(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/1")).toBe(true);
    expect(isValidPushEndpoint("http://localhost:8080/push")).toBe(true);
    expect(isValidPushEndpoint("ftp://invalid.example/push")).toBe(false);
    expect(isValidPushEndpoint("not-a-url")).toBe(false);
  });

  it("reports expired=true on 410 Gone and ok=true on 201 Created", async () => {
    const uaEcdh = crypto.createECDH("prime256v1");
    uaEcdh.generateKeys();
    const vapid = {
      ...generateVapidKeyPair(),
      subject: "mailto:test@example.com",
    };
    const sub = {
      endpoint: "https://push.example.com/sub/1",
      keys: {
        p256dh: base64UrlEncode(uaEcdh.getPublicKey()),
        auth: base64UrlEncode(crypto.randomBytes(16)),
      },
    };

    const okFetch = vi.fn().mockResolvedValue(new Response(null, { status: 201 }));
    const resOk = await sendWebPushNotification(
      sub,
      { title: "Due", body: "Now", url: "/tasks" },
      vapid,
      okFetch as unknown as typeof fetch,
    );
    expect(resOk).toEqual({ ok: true, status: 201 });

    const goneFetch = vi
      .fn()
      .mockResolvedValue(new Response("Gone", { status: 410 }));
    const resGone = await sendWebPushNotification(
      sub,
      { title: "Due", body: "Now", url: "/tasks" },
      vapid,
      goneFetch as unknown as typeof fetch,
    );
    expect(resGone).toEqual({
      ok: false,
      expired: true,
      status: 410,
      error: "Gone",
    });
  });

  it("sendPushToUsers delivers to account subscriptions and prunes 410s", async () => {
    const deleted: string[][] = [];
    const subs = [
      {
        id: "sub-1",
        user_id: "u-1",
        endpoint: "https://push.example/1",
        ...makeSubKeys(),
      },
      {
        id: "sub-2",
        user_id: "u-2",
        endpoint: "https://push.example/2",
        ...makeSubKeys(),
      },
      {
        id: "sub-3",
        user_id: "u-3",
        endpoint: "https://push.example/3",
        ...makeSubKeys(),
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/2")) return new Response("Gone", { status: 410 });
      if (url.endsWith("/3")) return new Response("Err", { status: 500 });
      return new Response(null, { status: 201 });
    });

    const result = await sendPushToUsers({
      supabaseAdmin: createMockSupabase(subs, deleted),
      accountId: "acc-1",
      payload: { title: "Alice", body: "Hello!", url: "/inbox?c=c1", tag: "c1" },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toEqual({ sent: 1, failed: 1, removed: 1 });
    expect(deleted).toEqual([["sub-2"]]);
  });
});
