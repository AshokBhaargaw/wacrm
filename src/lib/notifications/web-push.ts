import { sendNotification, setVapidDetails } from "web-push";

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  icon?: string;
  badge?: string;
}

export interface SendPushResult {
  sent: number;
  failed: number;
  removed: number;
}

/**
 * VAPID public key exposed to the browser for `pushManager.subscribe`.
 * Empty/null disables Web Push without erroring.
 */
export function getVapidPublicKey(): string | null {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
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
  return "mailto:noreply@wacrm.app";
}

/**
 * True when both VAPID keys are configured. Callers use this to
 * early-exit cleanly on deployments that haven't enabled Web Push.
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
}: {
  supabaseAdmin: AdminClient;
  accountId: string;
  userIds?: string[];
  payload: PushNotificationPayload;
}): Promise<SendPushResult> {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) {
    return { sent: 0, failed: 0, removed: 0 };
  }

  try {
    setVapidDetails(getVapidSubject(), publicKey, privateKey);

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

    const serialized = JSON.stringify({
      title: payload.title,
      body: payload.body,
      url: payload.url,
      tag: payload.tag,
      icon: payload.icon ?? "/icons/icon-192.png",
      badge: payload.badge ?? "/icons/icon-192.png",
    });

    const staleIds: string[] = [];
    let sent = 0;
    let failed = 0;

    await Promise.all(
      rows.map(async (sub) => {
        try {
          await sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            serialized,
          );
          sent += 1;
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(sub.id);
          } else {
            failed += 1;
            console.warn(
              "[web-push] delivery failed:",
              statusCode ?? (err as Error)?.message ?? err,
            );
          }
        }
      }),
    );

    if (staleIds.length > 0) {
      const { error: delError } = await supabaseAdmin
        .from("push_subscriptions")
        .delete()
        .in("id", staleIds);
      if (delError) {
        console.warn("[web-push] failed to prune stale subscriptions:", delError.message);
      }
    }

    return { sent, failed, removed: staleIds.length };
  } catch (err) {
    console.error("[web-push] unexpected error:", err);
    return { sent: 0, failed: 0, removed: 0 };
  }
}
