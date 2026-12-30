// The PS2 core needs threads, which browsers only allow when pages come with two special headers.
// Some hosts can't send them (GitHub Pages for example), so this adds them to every file of the
// player instead. main.js only installs it when they are missing.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    // Always check for a newer copy, so that an update never mixes old and new files
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.status === 0) return response; // redirect, handled by the browser
    const headers = new Headers(response.headers);
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
    // The browser also keeps files in memory, and would use those without asking this first
    headers.set('Cache-Control', 'no-cache');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  })());
});
