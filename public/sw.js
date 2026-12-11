// Service worker for Chrome PWA installation (beforeinstallprompt),
// graceful offline navigation fallback, and background Web Push notifications
// without caching authenticated API responses or stale HTML chunks.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — waCRM</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#fafafa;font-family:system-ui,sans-serif;text-align:center;padding:24px}button{margin-top:16px;padding:10px 18px;border-radius:8px;border:0;background:#7c3aed;color:#fff;font-weight:600;cursor:pointer}</style></head><body><main><h1>You are offline</h1><p>Check your internet connection and try again.</p><button onclick="location.reload()">Retry</button></main></body></html>',
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            },
          ),
      ),
    );
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {
    title: "waCRM",
    body: "New notification",
    url: "/inbox",
    tag: undefined,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
  };

  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object") {
      payload = {
        ...payload,
        ...parsed,
      };
    }
  } catch {
    const text = event.data.text();
    if (text) payload.body = text;
  }

  event.waitUntil(
    (async () => {
      const targetUrl = new URL(payload.url || "/inbox", self.location.origin);
      const clientList = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      // Suppress conversation message push banners if the user is actively
      // looking at that exact conversation in a focused tab. Due-task reminders
      // still display so an open Tasks tab doesn't hide an expected alert.
      const isTaskReminder =
        typeof payload.tag === "string" && payload.tag.startsWith("task-due:");
      const isViewingTarget =
        !isTaskReminder &&
        clientList.some((client) => {
          if (!client.focused) return false;
          try {
            const clientUrl = new URL(client.url);
            return (
              clientUrl.pathname === targetUrl.pathname &&
              clientUrl.search === targetUrl.search
            );
          } catch {
            return false;
          }
        });

      if (isViewingTarget) return;

      await self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: payload.icon || "/icons/icon-192.png",
        badge: payload.badge || "/icons/icon-192.png",
        tag: payload.tag,
        renotify: Boolean(payload.tag),
        data: { url: targetUrl.pathname + targetUrl.search },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath =
    (event.notification.data && event.notification.data.url) || "/inbox";
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if ("focus" in client) {
          if ("navigate" in client && client.url !== targetUrl) {
            await client.navigate(targetUrl).catch(() => {});
          }
          await client.focus();
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })(),
  );
});
