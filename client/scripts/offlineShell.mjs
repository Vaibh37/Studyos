import { readdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

// Only generated public assets. Never cache credentialed API requests,
// authentication responses, uploads, or arbitrary navigation HTML.
export function offlineShell() {
  return {
    name: "studyos-offline-shell",
    apply: "build",
    async writeBundle(options) {
      const dir = resolve(options.dir || "dist");
      const assets = (await readdir(resolve(dir, "assets"))).filter(f => /\.(js|css|woff2?|svg|png|webp|jpg|jpeg|avif)$/i.test(f)).sort().map(f => "/assets/" + f);
      let fonts = [];
      try { fonts = (await readdir(resolve(dir, "fonts"))).filter(f => /\.woff2?$/i.test(f)).sort().map(f => "/fonts/" + f); } catch {}
      const files = ["/index.html", ...assets, ...fonts, "/favicon.svg", "/icons.svg"];
      const hash = createHash("sha256");
      for (const file of files) {
        hash.update(file);
        hash.update(await readFile(resolve(dir, file.slice(1))));
      }
      const cache = "studyos-public-shell-" + hash.digest("hex").slice(0, 16);
      await writeFile(resolve(dir, "studyos-offline-sw.js"), `
const CACHE = ${JSON.stringify(cache)};
const FILES = ${JSON.stringify(files)};
const FILE_SET = new Set(FILES);
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    try {
      // Fetch static files with no session credentials. Require every file so
      // the offline-ready state is truthful, even for lazy route chunks.
      await cache.addAll(FILES.map(path => new Request(path, {credentials:"omit",cache:"reload"})));
    } catch (error) { await caches.delete(CACHE); throw error; }
  })());
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // No skipWaiting: existing tabs keep their own asset version until closed.
    for (const key of await caches.keys()) {
      if (key.startsWith("studyos-public-shell-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate" && (url.pathname === "/" || /^\\/app(?:\\/|$)/.test(url.pathname))) {
    event.respondWith(fetch(request).catch(async () => {
      return (await caches.match("/index.html", {cacheName:CACHE})) || Response.error();
    }));
  } else if (!url.search && FILE_SET.has(url.pathname) && url.pathname !== "/index.html") {
    event.respondWith(caches.match(url.pathname, {cacheName:CACHE}).then(response => response || fetch(request)));
  }
});
`);
    },
  };
}
