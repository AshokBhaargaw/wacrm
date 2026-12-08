// Minimal service worker to enable Chrome PWA installation
// (beforeinstallprompt) and graceful offline navigation fallback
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
