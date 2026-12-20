// The website's service worker: keeps the app's own files on the phone, so Wirdi opens without a
// connection and can be installed from the browser. It never touches the account, the content the
// server sends or the downloads: those always go to the network. (Filled in by tools/build.mjs.)
const CACHE = '__CACHE__';
const FILES = '__FILES__';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith('wirdi-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const LIVE = /^\/(api|admin|download)\//;

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || LIVE.test(url.pathname) || url.pathname === '/delete-account') return;
  const page = request.mode === 'navigate';
  event.respondWith(
    caches.match(page ? 'index.html' : request).then((kept) => kept || fetch(request).catch(() => (page ? caches.match('index.html') : Response.error()))),
  );
});
