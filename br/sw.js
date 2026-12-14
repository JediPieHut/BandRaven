/* BandRaven service worker.
 *
 * Served from the site root (/sw.js, via a dedicated handler in src/index.ts
 * that sets Service-Worker-Allowed: /) so its scope is "/" and it can control
 * the app shell at /app.html as well as the landing page.
 *
 * Strategy:
 *   - navigations      → network-first, fall back to the cached shell offline
 *   - API (/me, /library, /auth, /admin, /api) → network-first, graceful
 *                        {offline:true} JSON when the network is unavailable
 *   - /br/* assets     → stale-while-revalidate, so the mtime ?v= versioning
 *                        keeps fetching fresh copies while offline still works
 */
// Purge the old cached shell and assets that included the analytics consent UI.
const SHELL_CACHE = "br-shell-v2";
const RUNTIME_CACHE = "br-runtime-v2";
const SHELL = ["/app.html", "/br/icons/icon-192.png", "/br/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_CACHE && k !== RUNTIME_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isApi(pathname) {
  return /^\/(api|me|library|auth|admin)\b/.test(pathname);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // App-shell navigations — network-first, cached shell when offline.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/app.html")));
    return;
  }

  // API — network-first with a graceful offline JSON payload.
  if (isApi(url.pathname)) {
    event.respondWith(
      fetch(req).catch(() => new Response(
        JSON.stringify({ offline: true }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      ))
    );
    return;
  }

  // Static assets under /br/* — stale-while-revalidate.
  if (url.pathname.startsWith("/br/")) {
    event.respondWith(
      caches.open(RUNTIME_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const network = fetch(req).then((res) => {
            if (res && res.status === 200) cache.put(req, res.clone());
            return res;
          }).catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  // Everything else — network, fall back to any cached copy.
  event.respondWith(fetch(req).catch(() => caches.match(req)));
});
