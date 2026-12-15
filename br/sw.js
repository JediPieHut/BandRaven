/* BandRaven service worker.
 *
 * Served from the site root (/sw.js, via a dedicated handler in src/index.ts
 * that sets Service-Worker-Allowed: /) so its scope is "/" and it can control
 * the app shell at /app.html as well as the landing page.
 *
 * Strategy:
 *   - shell navigation → network-first, fall back to the cached shell offline
 *   - API (/me, /library, /auth, /admin, /api, /gigs) → network-first, graceful
 *                        {offline:true} JSON when the network is unavailable
 *   - /br/*.js        → network-first, without using the browser's HTTP cache
 *   - other /br/*     → stale-while-revalidate, with versioned CSS URLs
 */
// Previous versions may contain private addresses in cached JavaScript.
const SHELL_CACHE = "br-shell-v6";
const RUNTIME_CACHE = "br-runtime-v6";
const SHELL = ["/app.html", "/br/icons/icon-192.png", "/br/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL.map((path) =>
        new Request(new URL(path, self.location.origin), { cache: "reload" })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => /^br-(shell|runtime)-/.test(k) && k !== SHELL_CACHE && k !== RUNTIME_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isApi(pathname) {
  return /^\/(api|me|library|auth|admin|gigs|signals|jobs)\b/.test(pathname);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never save audio for offline playback or fall back to a cached clip.
  if (req.destination === "audio" || url.pathname.startsWith("/br/demo-audio/")) {
    event.respondWith(fetch(req, { cache: "no-store" }));
    return;
  }

  // App-shell navigations bypass the HTTP cache. Don't use the offline shell
  // for legal pages, API downloads, or other non-shell browser navigations.
  if (req.mode === "navigate" && ["/", "/app", "/app.html"].includes(url.pathname)) {
    event.respondWith(fetch(req, { cache: "no-store" }).catch(async () => {
      const cache = await caches.open(SHELL_CACHE);
      return (await cache.match("/app.html")) || Response.error();
    }));
    return;
  }

  // API — network-first with a graceful offline JSON payload.
  if (isApi(url.pathname)) {
    event.respondWith(
      fetch(req, { cache: "no-store" }).catch(() => new Response(
        JSON.stringify({ offline: true }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      ))
    );
    return;
  }

  // No cache-first scripts online, even if an old URL was requested explicitly.
  if (url.pathname.startsWith("/br/") && url.pathname.endsWith(".js")) {
    event.respondWith((async () => {
      let response;
      try {
        response = await fetch(req, { cache: "no-store" });
      } catch {
        const cache = await caches.open(RUNTIME_CACHE);
        return (await cache.match(req)) || Response.error();
      }
      if (response.status === 200) {
        await caches.open(RUNTIME_CACHE).then((cache) => cache.put(req, response.clone())).catch(() => {});
      }
      return response;
    })());
    return;
  }

  // Other static assets under /br/* — stale-while-revalidate.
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