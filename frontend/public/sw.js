// J2H4All service worker: makes the web app installable on a phone ("Add to Home
// Screen"), and lets it open with the data last seen when the server can't be
// reached (private network off, no signal).
// - Pages and /api/ reads: network first; the last good copy only when offline.
// - /assets/ (Vite's hashed bundles) and /icons/: cache first. Asset names change with
//   each build; icon names don't, so new icons need a new CACHE number.
// - /auth/ (Google sign-in, calendar connect) is never touched; signing out clears
//   the cache so the data doesn't outlive the session.
// Writes (POST: approve, sync, push) always go straight to the network.
// Icon names never change, so raise this number when you change the icons.
const CACHE = "j2h4all-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

function cacheable(req, res) {
  return req.method === "GET" && res && res.ok && !res.redirected && res.type === "basic";
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname === "/auth/logout") { e.waitUntil(caches.delete(CACHE)); return; }
  if (url.pathname.startsWith("/auth/") || url.pathname === "/healthz") return;
  if (url.pathname.startsWith("/assets/") || url.pathname.startsWith("/icons/")) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (cacheable(req, res)) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    })());
    return;
  }
  e.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (cacheable(req, res)) (await caches.open(CACHE)).put(req, res.clone());
      return res;
    } catch (err) {
      const hit = await caches.match(req, {ignoreVary: true});
      if (hit) return hit;
      if (req.mode === "navigate") {
        const home = await caches.match("/");
        if (home) return home;
      }
      return new Response("Offline, and this wasn't opened before.",
        {status: 503, headers: {"Content-Type": "text/plain"}});
    }
  })());
});
