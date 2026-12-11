function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export interface PushStatusResponse {
  configured: boolean;
  publicKey: string | null;
  subscribed: boolean;
}

export function isPushManagerSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function getReadyRegistration(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushManagerSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    return (await reg?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export async function fetchPushStatus(): Promise<PushStatusResponse> {
  const sub = await getExistingPushSubscription();
  const endpoint = sub?.endpoint ?? null;

  const url = endpoint
    ? `/api/notifications/push?endpoint=${encodeURIComponent(endpoint)}`
    : "/api/notifications/push";
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) {
    return { configured: false, publicKey: null, subscribed: false };
  }
  return (await res.json()) as PushStatusResponse;
}

export async function subscribeToWebPush(publicKey: string): Promise<void> {
  if (!isPushManagerSupported()) return;

  const reg = await getReadyRegistration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const applicationServerKey = urlBase64ToUint8Array(publicKey);
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      // Cast needed for TS DOM lib BufferSource compatibility across versions.
      applicationServerKey: applicationServerKey as unknown as BufferSource,
    });
  }

  const json = sub.toJSON();
  const endpoint = json.endpoint ?? sub.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error("Browser returned an incomplete push subscription");
  }

  const res = await fetch("/api/notifications/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
    }),
  });

  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || "Failed to save push subscription");
  }
}

export async function ensureWebPushSubscribed(): Promise<{
  subscribed: boolean;
}> {
  if (!isPushManagerSupported() || window.Notification.permission !== "granted") {
    return { subscribed: false };
  }
  try {
    const status = await fetchPushStatus();
    if (!status.configured || !status.publicKey) {
      return { subscribed: false };
    }
    if (!status.subscribed) {
      await subscribeToWebPush(status.publicKey);
    }
    return { subscribed: true };
  } catch {
    return { subscribed: false };
  }
}

export async function unsubscribeFromWebPush(): Promise<void> {
  let endpoint: string | undefined;
  if (isPushManagerSupported()) {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        endpoint = sub.endpoint;
        await sub.unsubscribe().catch(() => {});
      }
    } catch {
      // Best-effort local unsubscribe.
    }
  }

  await fetch("/api/notifications/push", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
}

/**
 * Show a local notification, preferring `ServiceWorkerRegistration.showNotification`
 * (required on Android Chrome / mobile PWAs where `new Notification(...)` throws
 * `TypeError: Illegal constructor`) and falling back to `new Notification(...)`.
 */
export async function showLocalNotification(
  title: string,
  options: NotificationOptions & { url?: string },
  onFallbackClick?: () => void,
): Promise<void> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    throw new Error("Notifications unsupported");
  }

  const { url, ...notifOptions } = options;

  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title, {
        ...notifOptions,
        icon: notifOptions.icon ?? "/icons/icon-192.png",
        badge: notifOptions.badge ?? "/icons/icon-192.png",
        data: url ? { url } : notifOptions.data,
      });
      return;
    } catch {
      // Fall back to window.Notification below.
    }
  }

  const notification = new Notification(title, notifOptions);
  if (onFallbackClick) {
    notification.onclick = () => {
      onFallbackClick();
      notification.close();
    };
  }
}
