const CACHE_NAME = "wordle-solver-v40";
const APP_SHELL = [
  "./",
  "./index.html",
  "./app.js",
  "./solver-worker.js",
  "./manifest.json",
  "./icon.svg",
  "./apple-touch-icon.png",
  "./answers.txt",
  "./valid-guesses.txt"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    // cache: "reload" skips the browser's HTTP cache. Without it, a new
    // version could be installed with some stale files (GitHub Pages lets
    // browsers keep files for 10 minutes), mixing old and new code.
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: "reload" })));
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) =>
      Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      return cachedResponse || fetch(event.request);
    })
  );
});
