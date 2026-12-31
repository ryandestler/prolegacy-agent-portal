/* ProLegacy Realty Agent Portal: service worker (template). build-pages.js fills in the build id and the precache list (the two placeholders below).
   What it stores on the device: the page itself (app.html, which holds no data), the icons, the manifest and font files.
   Never deal data, names, passwords or sign-in passes: every data call is a POST to Apps Script and is never touched.
   - app.html / index.html: network first (a published update shows on the next open), the cached page when offline.
   - icons and manifest: cache first.  Google Fonts: cache first (files) / refreshed in the background (CSS).
   - Each build has its own cache (pl-portal-<build>); older ones are deleted when the new worker takes over. */
var BUILD = '20261231-2242-33f7ec73';
var SHELL = 'pl-portal-' + BUILD;
var FONTS = 'pl-fonts-v1';
var PRECACHE = ["app.html","manifest.webmanifest","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","icons/apple-touch-icon.png","icons/favicon-32.png","icons/favicon-16.png"];
var SCOPE = self.registration.scope;
var FONT_MAX = 40;
var NET_TIMEOUT = 8000;

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(SHELL).then(function (cache) {
    // cache:'reload' skips the browser's HTTP cache (GitHub Pages says "reuse for 10 minutes"), so a new worker never
    // stores yesterday's page
    return cache.addAll(PRECACHE.map(function (u) { return new Request(new URL(u, SCOPE).href, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('pl-') === 0 && k !== SHELL && k !== FONTS; })
      .map(function (k) { return caches['delete'](k); }));
  }).then(function () {
    // navigation preload stays OFF on purpose: a preload request may be answered from the browser's 10-minute HTTP cache,
    // and the page must always be revalidated (cache:'no-cache' below)
    if (self.registration.navigationPreload) return self.registration.navigationPreload.disable()['catch'](function () {});
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'build' && event.source) event.source.postMessage({ type: 'build', build: BUILD });
});

function storable(res) {
  return res && res.status === 200 && !/no-store/i.test(res.headers.get('Cache-Control') || '');
}
function shellKey(path) { return new URL(path, SCOPE).href; }

function offlinePage() {
  var html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<meta name="theme-color" content="#101012"><title>ProLegacy Realty</title><style>html,body{margin:0;min-height:100%;background:#101012;color:#f4f1ea;' +
    'font:16px/1.5 Lato,system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:480px;margin:0 auto;padding:calc(64px + env(safe-area-inset-top,0px)) 24px 48px}' +
    'h1{font:600 30px/1.2 "Playfair Display",Georgia,serif;margin:0 0 10px;color:#fff}p{color:#cfc9bc;margin:0 0 24px}' +
    'button{font:600 12px/1.2 Montserrat,Arial,sans-serif;letter-spacing:.14em;text-transform:uppercase;background:#D3B36F;color:#101012;border:1px solid #D3B36F;' +
    'border-radius:4px;min-height:46px;padding:10px 22px;cursor:pointer}button:focus-visible{outline:2px solid #fff;outline-offset:2px}</style></head>' +
    '<body><main><h1>You’re Offline</h1><p>The portal needs the internet to load your numbers. Nothing about your deals is stored on this device.</p>' +
    '<button type="button" onclick="location.reload()">Try Again</button></main></body></html>';
  return new Response(html, { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    promise.then(function (r) { clearTimeout(t); resolve(r); }, function (e) { clearTimeout(t); reject(e); });
  });
}

// the page: network first (revalidated with the server, so Pages' 10-minute cache can't show an old portal)
function pageFirst(event, url) {
  var isApp = /\/app\.html$/.test(url.pathname);
  var net = fetch(new Request(url.href, { cache: 'no-cache', credentials: 'same-origin', redirect: 'follow' }));
  return withTimeout(net, NET_TIMEOUT).then(function (res) {
    // the site answered with a redirect (moved to a new address): never serve the redirected answer as this page (Chrome
    // refuses it for a navigation and the app would show "This site can't be reached"); hand the redirect to the browser
    if (res && res.redirected && res.url) return Response.redirect(res.url, 302);
    if (isApp && storable(res)) {
      var copy = res.clone();
      event.waitUntil(caches.open(SHELL).then(function (c) { return c.put(shellKey('app.html'), copy); }));
    }
    if (!res || res.status >= 500) throw new Error('server error');
    return res;
  })['catch'](function () {
    // offline (or the network took too long): the cached app.html is the offline shell, for index.html too
    return caches.open(SHELL).then(function (c) { return c.match(shellKey('app.html')); }).then(function (hit) {
      return hit || offlinePage();
    });
  });
}

function cacheFirst(request, cacheName, opts) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request, opts).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (res) {
        if (storable(res)) { var copy = res.clone(); cache.put(request, copy).then(function () { if (cacheName === FONTS) trimFonts(); }); }
        return res;
      });
    });
  });
}

function staleWhileRevalidate(event, request, cacheName) {
  return caches.open(cacheName).then(function (cache) {
    return cache.match(request).then(function (hit) {
      var refresh = fetch(request).then(function (res) {
        if (storable(res) || (res && res.type === 'opaque')) { var copy = res.clone(); cache.put(request, copy).then(trimFonts); }
        return res;
      });
      if (hit) { event.waitUntil(refresh['catch'](function () {})); return hit; }
      return refresh;
    });
  });
}

function trimFonts() {
  return caches.open(FONTS).then(function (cache) {
    return cache.keys().then(function (keys) {
      if (keys.length <= FONT_MAX) return;
      return Promise.all(keys.slice(0, keys.length - FONT_MAX).map(function (k) { return cache['delete'](k); }));
    });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  // 1. only GETs (every portal data call is a POST to Apps Script)
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  var here = new URL(SCOPE);
  // 2. never touch Apps Script, Google Forms or third-party requests: script.google.com, script.googleusercontent.com,
  //    docs.google.com and every other *.google.com host, and any origin that is not this site or Google Fonts
  if (url.hostname === 'script.google.com' || url.hostname === 'script.googleusercontent.com' || url.hostname === 'docs.google.com' ||
    /(^|\.)google\.com$/.test(url.hostname)) return;
  if (url.origin !== here.origin && url.hostname !== 'fonts.googleapis.com' && url.hostname !== 'fonts.gstatic.com') return;
  // 5. Google Fonts
  if (url.hostname === 'fonts.gstatic.com') { event.respondWith(cacheFirst(req, FONTS)); return; }
  if (url.hostname === 'fonts.googleapis.com') { event.respondWith(staleWhileRevalidate(event, req, FONTS)); return; }
  // same origin, inside this site only
  if (url.href.indexOf(SCOPE) !== 0) return;
  var rel = url.pathname.slice(here.pathname.length);
  // 3. the page
  if (req.mode === 'navigate' || rel === '' || rel === 'index.html' || rel === 'app.html') { event.respondWith(pageFirst(event, url)); return; }
  // 4. icons and the manifest
  if (rel.indexOf('icons/') === 0 || rel === 'manifest.webmanifest') { event.respondWith(cacheFirst(req, SHELL, { ignoreSearch: true })); return; }
  // 6. anything else (sw.js, robots.txt, unknown): the browser handles it
});
