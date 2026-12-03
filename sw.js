// Офлайн: файли програми береться з кешу, дані НБУ — з мережі (застосунок сам зберігає останні в IndexedDB).
const CACHE = "fin-analyst-1.1.1";
const SHELL = ["./", "index.html", "styles.css", "app.js", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png",
  "icons/icon-512.png", "fonts/IBMPlexSans-Regular.woff2", "fonts/IBMPlexSans-Medium.woff2", "fonts/IBMPlexSans-SemiBold.woff2",
  "fonts/IBMPlexSans-Bold.woff2", "fonts/IBMPlexMono-Regular.woff2", "fonts/IBMPlexMono-Medium.woff2", "fonts/IBMPlexMono-SemiBold.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.endsWith("/data/fair-values.json")) return;
  // the program's own files: the network first (to get updates), the cache when offline
  event.respondWith(fetch(event.request).then((resp) => {
    if (resp.ok) { const copy = resp.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }
    return resp;
  }).catch(() => caches.match(event.request).then((hit) => hit || caches.match("index.html"))));
});
