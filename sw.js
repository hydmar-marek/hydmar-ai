// HYDMAR AI - service worker: aplikacja na telefonie (ikona na ekranie, pelny ekran, szybki start).
// Zapamietuje WYLACZNIE pliki panelu z tej domeny. Dane z bazy (Supabase) nigdy nie sa zapisywane w pamieci telefonu.
const WERSJA = "hydmar-95305009a728";
const PLIKI = ["./", "index.html", "styl.css", "konfiguracja.js", "eksport.js", "wyszukiwarka.js", "app.js", "manifest.webmanifest", "ikona-192.png", "ikona-512.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(WERSJA).then(c => c.addAll(PLIKI)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== WERSJA).map(n => caches.delete(n)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin) return;   // baza, logowanie, czcionki: zawsze siec
  // najpierw siec (zawsze najnowsza wersja panelu), bez zasiegu - zapamietana kopia
  // cache: "no-cache" - zawsze pytamy serwer o nowa wersje (bez czekania na 10 min pamieci przegladarki)
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
    if (r.ok) { const kopia = r.clone(); caches.open(WERSJA).then(c => c.put(e.request, kopia)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => r || caches.match("index.html"))));
});
