import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface WebPushPayload {
  title: string;
  body?: string;
  icon?: string;
  tag?: string;
  url?: string;
  taskId?: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export type SendWebPushResult =
  | { ok: true; status: number }
  | { ok: false; expired: boolean; status: number; error: string };

const DEFAULT_VAPID_SUBJECT = "mailto:notifications@wacrm.app";
const RECORD_SIZE = 4096;
const VAPID_TTL_SECONDS = 12 * 3600;

declare global {
  var __wacrmCachedVapidKeys: VapidKeys | undefined;
}

export function base64UrlEncode(buf: Uint8Array): string {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export function base64UrlDecode(str: string): Buffer {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(padLen), "base64");
}

/**
 * Generate a fresh P-256 VAPID keypair encoded as base64url raw keys
 * (65-byte uncompressed public key, 32-byte private scalar).
 */
export function generateVapidKeyPair(): {
  publicKey: string;
  privateKey: string;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = privateKey.export({ format: "jwk" }) as {
    x: string;
    y: string;
    d: string;
  };
  const pubJwk = publicKey.export({ format: "jwk" }) as {
    x: string;
    y: string;
  };
  const x = base64UrlDecode(pubJwk.x);
  const y = base64UrlDecode(pubJwk.y);
  const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y]);
  return {
    publicKey: base64UrlEncode(uncompressed),
    privateKey: jwk.d,
  };
}

function privateKeyObjectFromVapid(
  publicKeyBase64Url: string,
  privateKeyBase64Url: string,
): crypto.KeyObject {
  const pub = base64UrlDecode(publicKeyBase64Url);
  if (pub.length !== 65 || pub[0] !== 0x04) {
    throw new Error("Invalid VAPID public key");
  }
  const priv = base64UrlDecode(privateKeyBase64Url);
  if (priv.length !== 32) {
    throw new Error("Invalid VAPID private key");
  }
  return crypto.createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: base64UrlEncode(pub.subarray(1, 33)),
      y: base64UrlEncode(pub.subarray(33, 65)),
      d: base64UrlEncode(priv),
    },
    format: "jwk",
  });
}

/**
 * Build an ES256 VAPID JWT (`Authorization: vapid t=..., k=...`) per RFC 8292.
 */
export function buildVapidHeaders(
  endpoint: string,
  vapid: VapidKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): { Authorization: string; "Crypto-Key": string } {
  const origin = new URL(endpoint).origin;
  const header = base64UrlEncode(
    Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  );
  const claims = base64UrlEncode(
    Buffer.from(
      JSON.stringify({
        aud: origin,
        exp: nowSeconds + VAPID_TTL_SECONDS,
        sub: vapid.subject,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const keyObj = privateKeyObjectFromVapid(vapid.publicKey, vapid.privateKey);
  const signature = crypto.sign("sha256", Buffer.from(unsigned), {
    key: keyObj,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${unsigned}.${base64UrlEncode(signature)}`;
  return {
    Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    "Crypto-Key": `p256ecdsa=${vapid.publicKey}`,
  };
}

/**
 * Encrypt a push message payload per RFC 8291 (`aes128gcm`).
 */
export function encryptWebPushPayload(
  payloadText: string,
  keys: { p256dh: string; auth: string },
  saltInput?: Buffer,
  ephemeralEcdh?: crypto.ECDH,
): Buffer {
  const uaPublic = base64UrlDecode(keys.p256dh);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscription p256dh key");
  }
  const authSecret = base64UrlDecode(keys.auth);
  if (authSecret.length !== 16) {
    throw new Error("Invalid subscription auth secret");
  }

  const ecdh = ephemeralEcdh ?? crypto.createECDH("prime256v1");
  if (!ephemeralEcdh) ecdh.generateKeys();

  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const salt = saltInput ?? crypto.randomBytes(16);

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

  const paddedPlaintext = Buffer.concat([
    Buffer.from(payloadText, "utf8"),
    Buffer.from([0x02]),
  ]);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([
    cipher.update(paddedPlaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(RECORD_SIZE, 0);

  return Buffer.concat([
    salt,
    rsBuf,
    Buffer.from([asPublic.length]),
    asPublic,
    encrypted,
  ]);
}

function readEnvVapidKeys(): VapidKeys | null {
  const publicKey = (
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ??
    process.env.VAPID_PUBLIC_KEY ??
    ""
  ).trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  if (!publicKey || !privateKey) return null;
  const subject = (process.env.VAPID_SUBJECT ?? DEFAULT_VAPID_SUBJECT).trim();
  return { publicKey, privateKey, subject };
}

/**
 * Resolve VAPID keys from environment variables, or lazily generate & persist
 * a server keypair in `push_vapid_keys` (encrypted with ENCRYPTION_KEY) so
 * self-hosted deployments work without manual CLI key generation.
 */
export async function getOrCreateVapidKeys(
  adminDb: SupabaseClient,
): Promise<VapidKeys> {
  const envKeys = readEnvVapidKeys();
  if (envKeys) return envKeys;

  if (globalThis.__wacrmCachedVapidKeys) {
    return globalThis.__wacrmCachedVapidKeys;
  }

  const subject = (process.env.VAPID_SUBJECT ?? DEFAULT_VAPID_SUBJECT).trim();

  const { data: existing, error: readErr } = await adminDb
    .from("push_vapid_keys")
    .select("public_key, private_key_encrypted")
    .eq("id", "default")
    .maybeSingle();

  if (readErr) {
    throw new Error(`Failed to load VAPID keys: ${readErr.message}`);
  }

  if (existing?.public_key && existing?.private_key_encrypted) {
    const resolved: VapidKeys = {
      publicKey: existing.public_key as string,
      privateKey: decrypt(existing.private_key_encrypted as string),
      subject,
    };
    globalThis.__wacrmCachedVapidKeys = resolved;
    return resolved;
  }

  const generated = generateVapidKeyPair();
  const { error: insertErr } = await adminDb.from("push_vapid_keys").upsert(
    {
      id: "default",
      public_key: generated.publicKey,
      private_key_encrypted: encrypt(generated.privateKey),
    },
    { onConflict: "id", ignoreDuplicates: true },
  );

  if (insertErr) {
    throw new Error(`Failed to store VAPID keys: ${insertErr.message}`);
  }

  // Re-read in case a concurrent process won the race.
  const { data: finalRow, error: rereadErr } = await adminDb
    .from("push_vapid_keys")
    .select("public_key, private_key_encrypted")
    .eq("id", "default")
    .single();

  if (rereadErr || !finalRow) {
    throw new Error(
      `Failed to confirm VAPID keys: ${rereadErr?.message ?? "missing"}`,
    );
  }

  const resolved: VapidKeys = {
    publicKey: finalRow.public_key as string,
    privateKey: decrypt(finalRow.private_key_encrypted as string),
    subject,
  };
  globalThis.__wacrmCachedVapidKeys = resolved;
  return resolved;
}

export function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Send one encrypted Web Push notification to a browser push service endpoint.
 */
export async function sendWebPushNotification(
  subscription: PushSubscriptionInput,
  payload: WebPushPayload,
  vapid: VapidKeys,
  fetchImpl: typeof fetch = fetch,
  ttlSeconds = 3600,
): Promise<SendWebPushResult> {
  if (!isValidPushEndpoint(subscription.endpoint)) {
    return {
      ok: false,
      expired: true,
      status: 400,
      error: "Invalid push endpoint URL",
    };
  }

  const body = encryptWebPushPayload(JSON.stringify(payload), subscription.keys);
  const vapidHeaders = buildVapidHeaders(subscription.endpoint, vapid);

  const res = await fetchImpl(subscription.endpoint, {
    method: "POST",
    headers: {
      ...vapidHeaders,
      TTL: String(ttlSeconds),
      Urgency: "high",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
    },
    body: new Uint8Array(body),
  });

  if (res.ok) {
    return { ok: true, status: res.status };
  }

  const errorText = await res.text().catch(() => "");
  const expired = res.status === 404 || res.status === 410;
  return {
    ok: false,
    expired,
    status: res.status,
    error: errorText || `Push service returned HTTP ${res.status}`,
  };
}
