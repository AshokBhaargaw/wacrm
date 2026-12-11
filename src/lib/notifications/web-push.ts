import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  icon?: string;
  badge?: string;
  taskId?: string;
}

export interface SendPushResult {
  sent: number;
  failed: number;
  removed: number;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export type SendWebPushResult =
  | { ok: true; status: number }
  | { ok: false; expired: boolean; status: number; error: string };

const DEFAULT_VAPID_SUBJECT = "mailto:noreply@wacrm.app";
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
 * VAPID public key exposed to the browser via env vars (when configured).
 */
export function getVapidPublicKey(): string | null {
  const key = (
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ??
    process.env.VAPID_PUBLIC_KEY ??
    ""
  ).trim();
  return key ? key : null;
}

function getVapidPrivateKey(): string | null {
  const key = process.env.VAPID_PRIVATE_KEY?.trim();
  return key ? key : null;
}

function getVapidSubject(): string {
  const explicit = process.env.VAPID_SUBJECT?.trim();
  if (explicit) return explicit;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (siteUrl && (siteUrl.startsWith("https://") || siteUrl.startsWith("mailto:"))) {
    return siteUrl;
  }
  return DEFAULT_VAPID_SUBJECT;
}

/**
 * True when both VAPID keys are configured via env vars.
 */
export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

/**
 * Convert a base64url VAPID public key to the Uint8Array expected by
 * `PushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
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
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: getVapidSubject() };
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

  const subject = getVapidSubject();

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
    if (parsed.protocol === "https:") return true;
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
}

/**
 * Send one encrypted Web Push notification to a browser push service endpoint.
 */
export async function sendWebPushNotification(
  subscription: PushSubscriptionInput,
  payload: PushNotificationPayload,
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

  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
    icon: payload.icon ?? "/icons/icon-192.png",
    badge: payload.badge ?? "/icons/icon-192.png",
    ...(payload.taskId ? { taskId: payload.taskId } : {}),
  });

  const body = encryptWebPushPayload(serialized, subscription.keys);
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = any;

/**
 * Deliver a Web Push notification to all subscribed devices in `accountId`
 * (or a specific subset of `userIds`). Never throws — expired (404/410)
 * subscriptions are pruned automatically, and any delivery errors are logged.
 */
export async function sendPushToUsers({
  supabaseAdmin,
  accountId,
  userIds,
  payload,
  fetchImpl,
}: {
  supabaseAdmin: AdminClient;
  accountId: string;
  userIds?: string[];
  payload: PushNotificationPayload;
  fetchImpl?: typeof fetch;
}): Promise<SendPushResult> {
  let vapid: VapidKeys;
  try {
    vapid = await getOrCreateVapidKeys(supabaseAdmin as SupabaseClient);
  } catch (err) {
    console.warn(
      "[web-push] VAPID keys unavailable:",
      err instanceof Error ? err.message : err,
    );
    return { sent: 0, failed: 0, removed: 0 };
  }

  try {
    let query = supabaseAdmin
      .from("push_subscriptions")
      .select("id, user_id, endpoint, p256dh, auth")
      .eq("account_id", accountId);

    if (userIds && userIds.length > 0) {
      query = query.in("user_id", userIds);
    }

    const { data, error } = await query;
    if (error) {
      console.error("[web-push] failed to load subscriptions:", error.message);
      return { sent: 0, failed: 0, removed: 0 };
    }

    const rows = (data ?? []) as PushSubscriptionRow[];
    if (rows.length === 0) {
      return { sent: 0, failed: 0, removed: 0 };
    }

    const staleIds: string[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.all(
      rows.map(async (sub) => {
        try {
          const res = await sendWebPushNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            vapid,
            fetchImpl,
          );
          if (res.ok) {
            sent += 1;
          } else if (res.expired) {
            staleIds.push(sub.id);
          } else {
            failed += 1;
            console.warn(
              "[web-push] delivery failed:",
              res.status,
              res.error,
            );
          }
        } catch (err) {
          failed += 1;
          console.warn(
            "[web-push] delivery threw:",
            err instanceof Error ? err.message : err,
          );
        }
      }),
    );

    if (staleIds.length > 0) {
      const { error: delError } = await supabaseAdmin
        .from("push_subscriptions")
        .delete()
        .in("id", staleIds);
      if (delError) {
        console.warn(
          "[web-push] failed to prune stale subscriptions:",
          delError.message,
        );
      }
    }

    return { sent, failed, removed: staleIds.length };
  } catch (err) {
    console.error("[web-push] unexpected error:", err);
    return { sent: 0, failed: 0, removed: 0 };
  }
}
