"use client";

/**
 * Browser-side Web Push helpers (Service Worker + PushManager).
 * All functions guard for SSR and unsupported browser contexts.
 */

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isWebPushSupported()) return null;
  try {
    return await navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  } catch {
    return null;
  }
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isWebPushSupported()) return null;
  try {
    const existingReg = await navigator.serviceWorker.getRegistration("/");
    if (!existingReg) return null;
    return await existingReg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeDeviceToWebPush(): Promise<{
  subscribed: boolean;
  reason?: string;
}> {
  if (!isWebPushSupported()) {
    return { subscribed: false, reason: "unsupported" };
  }
  if (window.Notification.permission !== "granted") {
    return { subscribed: false, reason: "permission_not_granted" };
  }

  try {
    const reg = await registerPushServiceWorker();
    if (!reg) {
      return { subscribed: false, reason: "sw_registration_failed" };
    }
    const readyReg = await navigator.serviceWorker.ready;

    let sub = await readyReg.pushManager.getSubscription();
    if (!sub) {
      const keyRes = await fetch("/api/push/vapid-key", { cache: "no-store" });
      if (!keyRes.ok) {
        return { subscribed: false, reason: "vapid_key_unavailable" };
      }
      const { publicKey } = (await keyRes.json()) as { publicKey?: string };
      if (!publicKey) {
        return { subscribed: false, reason: "vapid_key_missing" };
      }

      sub = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
    }

    const serialized = sub.toJSON() as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
    };
    if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) {
      return { subscribed: false, reason: "invalid_subscription" };
    }

    const saveRes = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: serialized.endpoint,
        keys: serialized.keys,
      }),
    });

    if (!saveRes.ok) {
      return { subscribed: false, reason: "save_failed" };
    }
    return { subscribed: true };
  } catch {
    return { subscribed: false, reason: "push_subscribe_failed" };
  }
}

export async function unsubscribeDeviceFromWebPush(): Promise<void> {
  if (!isWebPushSupported()) return;
  try {
    const sub = await getExistingPushSubscription();
    const endpoint = sub?.endpoint;
    await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    }).catch(() => {});
    if (sub) {
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    // Best-effort cleanup
  }
}
