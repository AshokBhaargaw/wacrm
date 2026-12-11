import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  buildVapidHeaders,
  encryptWebPushPayload,
  generateVapidKeyPair,
  isValidPushEndpoint,
  sendWebPushNotification,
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

describe("web-push crypto & delivery", () => {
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

  it("validates HTTPS push endpoints", () => {
    expect(isValidPushEndpoint("https://fcm.googleapis.com/fcm/send/1")).toBe(true);
    expect(isValidPushEndpoint("http://localhost:8080/push")).toBe(false);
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
      { title: "Due" },
      vapid,
      okFetch as unknown as typeof fetch,
    );
    expect(resOk).toEqual({ ok: true, status: 201 });
    expect(okFetch).toHaveBeenCalledTimes(1);

    const goneFetch = vi
      .fn()
      .mockResolvedValue(new Response("Gone", { status: 410 }));
    const resGone = await sendWebPushNotification(
      sub,
      { title: "Due" },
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
});
