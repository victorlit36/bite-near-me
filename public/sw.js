// Bite Near Me service worker.
// Saves the app files, the last place list, and visited pages so the app still
// opens when the phone has no signal. Map tiles and other sites are never cached.
//
// When you edit app files (app.js, i18n.js, styles.css, index.html), change the
// ?v= value in public/index.html and bump VERSION below. That removes old files.

const VERSION = "bnm-v2";
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = `${VERSION}-data`;

// App files saved at install time. The ?v= values must match public/index.html.
const SHELL_FILES = [
  "/",
  "/index.html",
  "/styles.css?v=20261229g",
  "/app.js?v=20261229l",
  "/i18n.js?v=20261229g",
  "/site.config.js",
  "/manifest.webmanifest",
  "/vendor/leaflet/leaflet.css",
  "/vendor/leaflet/leaflet.js",
  "/assets/brand/logo.png",
  "/assets/brand/logo-192.png",
  "/assets/brand/apple-touch-icon.png",
  "/assets/brand/icon-maskable-512.png",
  "/assets/brand/header.jpg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => !key.startsWith(`${VERSION}-`))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Other sites (OpenStreetMap tiles, Google Maps, Apple Maps) load normally.
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(pageResponse(req));
    return;
  }
  if (url.pathname === "/api/catalog") {
    event.respondWith(catalogResponse(req));
    return;
  }
  if (url.pathname.startsWith("/api/")) return;
  event.respondWith(assetResponse(req, url));
});

// Pages: try the network first so content is fresh. When offline, show the
// saved app shell; the app then uses the saved place list.
async function pageResponse(req) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put("/", res.clone());
    return res;
  } catch {
    const saved = await cache.match("/");
    if (saved) return saved;
    return new Response(
      "<!doctype html><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Offline</title><p style=\"font-family:system-ui;padding:24px;text-align:center\">You are offline. Open the app again when you have a signal.</p>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

// The place list: network first (fresh data), saved copy when offline.
async function catalogResponse(req) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req);
    if (res && res.ok) cache.put("/api/catalog", res.clone());
    return res;
  } catch {
    const saved = await cache.match("/api/catalog");
    if (saved) return saved;
    return new Response(
      JSON.stringify({ ok: false, error: "offline" }),
      { status: 503, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}

// App files, photos, and icons: use the saved copy first. Files with ?v= get a
// new address when they change. Config and manifest always try the network.
async function assetResponse(req, url) {
  const cache = await caches.open(SHELL_CACHE);
  const checkNetworkFirst = url.pathname === "/site.config.js" || url.pathname === "/manifest.webmanifest";
  if (checkNetworkFirst) {
    try {
      const res = await fetch(req);
      if (res && res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      const saved = await cache.match(req);
      return saved || Response.error();
    }
  }
  const saved = await cache.match(req);
  if (saved) return saved;
  const res = await fetch(req);
  if (res && res.ok && res.type === "basic") cache.put(req, res.clone());
  return res;
}
