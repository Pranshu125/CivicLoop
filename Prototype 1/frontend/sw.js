const CACHE_NAME = "civicloop-v2-glass";
const SHELL_ASSETS = [
  "/",
  "/login",
  "/mobile",
  "/static/logo.svg",
  "/static/css/styles.css",
  "/static/vendor/maplibre-gl.css",
  "/static/vendor/maplibre-gl.js",
  "/static/js/map.js",
  "/static/js/app.js",
  "/static/js/login.js",
  "/static/js/mobile.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || event.request.url.includes("/api/")) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
