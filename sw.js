const SHELL_CACHE = "lm-v2-shell-v11";
const AUDIO_CACHE = "lm-v2-audio-v6";
const SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./audio-manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== AUDIO_CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

async function respondWithRange(cachedResp, rangeHeader) {
  const buf = await cachedResp.arrayBuffer();
  const total = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader || "");
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
  if (isNaN(start) || start < 0) start = 0;
  if (isNaN(end) || end >= total) end = total - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
  }
  const slice = buf.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": cachedResp.headers.get("Content-Type") || "audio/mp4",
      "Content-Range": "bytes " + start + "-" + end + "/" + total,
      "Content-Length": String(slice.byteLength),
      "Accept-Ranges": "bytes"
    }
  });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Audio files: Cache-First with full iOS Safari Range support
  if (url.pathname.includes("/audio/") && url.pathname.endsWith(".m4a")) {
    e.respondWith((async () => {
      const cache = await caches.open(AUDIO_CACHE);
      const cleanReq = new Request(url.origin + url.pathname);
      const cached = await cache.match(cleanReq);
      if (cached) {
        const range = req.headers.get("range");
        if (range) return respondWithRange(cached, range);
        return cached;
      }
      const net = await fetch(req);
      if (net.ok && net.status === 200) {
        cache.put(cleanReq, net.clone()).catch(() => {});
      }
      return net;
    })());
    return;
  }

  // App shell: Network-First for index.html so updates land cleanly, Cache fallback for offline
  if (req.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("/index.html")) {
    e.respondWith(
      fetch(req).then((resp) => {
        if (resp.ok) {
          const copy = resp.clone();
          caches.open(SHELL_CACHE).then((c) => c.put("./index.html", copy)).catch(() => {});
        }
        return resp;
      }).catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Other static assets: Cache-First
  e.respondWith(
    caches.match(req).then((c) => c || fetch(req).then((resp) => {
      if (resp.ok) {
        const copy = resp.clone();
        caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return resp;
    }))
  );
});
