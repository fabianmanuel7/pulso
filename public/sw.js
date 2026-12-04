/* ==========================================================================
   Pulso · service worker
   --------------------------------------------------------------------------
   1) App shell offline: Vite inserta un manifiesto con las rutas y SHA-256
      exactos del build. La versión anterior sigue activa hasta que se verifica
      y guarda cada recurso de la nueva. El HTML siempre sale de su propio build.
   2) Avisos de fin de descanso: con la pestaña en segundo plano o el móvil
      bloqueado lanza la notificación del sistema. La app no solo pide el aviso
      (mensaje 'notify'): además lo PROGRAMA aquí ('schedule-rest'), porque al
      bloquear el móvil la pestaña se congela y no llegaría a avisar. El service
      worker se mantiene despierto con waitUntil hasta la hora exacta.
      Requiere servir por http/https y, en iOS, tener la app instalada en la
      pantalla de inicio.

   Los mensajes (notify / schedule-rest / cancel-rest) los manda la app con
   `navigator.serviceWorker.controller.postMessage` (ver src/platform/sw.ts).
   ========================================================================== */

var BUILD_ID = '__PULSO_BUILD_ID__';
var BUILD_SHELL = /* __PULSO_BUILD_SHELL__ */ [];
var SCOPE = self.registration.scope;
var SHELL_PREFIX = 'pulso-shell:' + SCOPE + ':';
var SHELL_CACHE = SHELL_PREFIX + BUILD_ID;
var GUIDES_CACHE = 'pulso-guides:' + SCOPE;
var SHELL_INTEGRITY = new Map(BUILD_SHELL.map(function (item) {
  return [new URL(item[0], SCOPE).href, item[1]];
}));
var FETCH_TIMEOUT_MS = 8000;

self.addEventListener('install', function (e) {
  e.waitUntil((async function () {
    if (BUILD_SHELL.length === 0) throw new Error('Pulso requires a generated shell manifest.');
    try {
      var cache = await caches.open(SHELL_CACHE);
      await cache.addAll(BUILD_SHELL.map(function (item) {
        return new Request(new URL(item[0], SCOPE), { cache: 'reload', integrity: item[1] });
      }));
    } catch (error) {
      await caches.delete(SHELL_CACHE);
      throw error;
    }
    // No adelantar una actualización mientras haya una ventana del build anterior:
    // necesita su shell y puede tener un descanso programado en ese mismo worker.
    // La primera instalación se activa de forma natural y claim() controla la ventana.
  })());
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.filter(function (key) {
      return key.indexOf(SHELL_PREFIX) === 0 && key !== SHELL_CACHE;
    }).map(function (key) {
      return caches.delete(key);
    }));
    await self.clients.claim();
  })());
});

/* For optional exercise guides only; account/sync/API traffic is untouched. */
function fetchWithTimeout(req) {
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, FETCH_TIMEOUT_MS);
  return fetch(req, { signal: controller.signal }).finally(function () {
    clearTimeout(timer);
  });
}

function isGuideImage(res) {
  return res && res.status === 200 && res.type === 'basic' &&
    /^image\//i.test(res.headers.get('content-type') || '');
}

function guidePath(relative) {
  return /^exercise-(guides|demos)\/.+\.webp$/i.test(relative);
}

// Operación explícita del visor: solo sus imágenes (una o dos), nunca el catálogo.
async function offlineGuide(data, source) {
  if (!source || !source.url.startsWith(SCOPE) ||
      !Array.isArray(data.urls) || !data.urls.length || data.urls.length > 2) return 'unavailable';
  try {
    var urls = [...new Set(data.urls.map(function (item) {
      var url = new URL(item, SCOPE);
      if (url.search || url.hash || !url.href.startsWith(SCOPE) ||
          !guidePath(url.href.slice(SCOPE.length))) throw new Error('Guía no válida');
      return url.href;
    }))];
    var cache = await caches.open(GUIDES_CACHE);
    var complete = await Promise.all(urls.map(async function (url) {
      if (isGuideImage(await cache.match(url))) return true;
      if (data.save !== true) return false;
      try {
        var res = await fetchWithTimeout(new Request(url, { cache: 'no-cache' }));
        if (!isGuideImage(res)) return false;
        await cache.put(url, res);
        return true;
      } catch { return false; }
    }));
    return complete.every(Boolean) ? 'saved' : 'missing';
  } catch { return 'unavailable'; }
}

async function loadGuide(req) {
  // La guía debe poder verse online aunque el navegador deniegue Cache Storage.
  var cache = await caches.open(GUIDES_CACHE).catch(function () { return null; });
  var fallback;
  try {
    var res = await fetchWithTimeout(req);
    if (isGuideImage(res)) {
      if (cache) {
        try { await cache.put(req, res.clone()); } catch { /* fuera de cuota */ }
      }
      return res;
    }
    // Respetar la respuesta si el servidor está disponible y no pide reintentar.
    // No borrar la última imagen: un Pages en pleno despliegue también puede dar 404.
    if (!res.ok && res.status !== 408 && res.status !== 429 && res.status < 500) return res;
    fallback = res.ok ? new Response('', { status: 502, statusText: 'Imagen no disponible' }) : res;
  } catch {
    fallback = new Response('', { status: 504, statusText: 'Sin conexión' });
  }
  // Una red cautiva puede devolver un HTML 200: tampoco fiarse de respuestas
  // inválidas que una versión antigua ya hubiera guardado.
  var hit = cache && await cache.match(req, { ignoreSearch: true }).catch(function () { return null; });
  return isGuideImage(hit) ? hit : fallback;
}

async function loadShell(key, integrity) {
  var cache = await caches.open(SHELL_CACHE).catch(function () { return null; });
  var hit = cache && await cache.match(key).catch(function () { return null; });
  if (hit) return hit;
  // Una entrada expulsada se recupera online, pero jamás con bytes de otro build.
  var res = await fetch(new Request(key, { cache: 'reload', integrity: integrity, redirect: 'error' }));
  if (cache && res.status === 200 && res.type === 'basic') {
    try { await cache.put(key, res.clone()); } catch { /* disponible online aun sin cuota */ }
  }
  return res;
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;

  var url = new URL(req.url);
  var relative = url.pathname.slice(new URL(SCOPE).pathname.length);
  var isEntry = req.mode === 'navigate' && (relative === '' || relative === 'index.html');
  url.search = '';
  url.hash = '';
  var shellUrl = isEntry ? new URL('index.html', SCOPE) : url;
  var integrity = SHELL_INTEGRITY.get(shellUrl.href);
  if (integrity) {
    e.respondWith(loadShell(shellUrl.href, integrity));
    return;
  }

  if (!guidePath(relative) || req.headers.has('range')) return;
  e.respondWith(loadGuide(req));
});

/* ---------- avisos de fin de descanso ---------- */
function showNotice(title, body, tag, requireInteraction, at) {
  return self.registration.showNotification(title || 'Pulso', {
    body: body || '',
    tag: tag || 'pulso-rest',
    renotify: true,
    requireInteraction: !!requireInteraction,
    vibrate: [150, 80, 150],
    silent: false,
    /* hora del aviso: sin ella el sistema puede agrupar o descartar el aviso
       (lo programado para el final del descanso), igual que en la v1 (e2c49b9) */
    timestamp: Number(at) || Date.now(),
    icon: './icons/icon-192.png',
    badge: './icons/icon.svg',
    data: { url: './' },
  });
}

/* solo notifica si la app no está delante: si el usuario la tiene abierta ya
   avisa el propio pitido (y si no, la notificación del sistema es el plan B) */
function notifyWhenHidden(title, body, tag, at, pending) {
  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (list) {
      var visible = list.some(function (c) {
        return c.url.startsWith(SCOPE) && c.visibilityState === 'visible';
      });
      if (visible || pending !== rest) return null;
      return showNotice(title, body, tag, true, at);
    })
    .catch(function () {
      /* sin permiso de notificaciones: no hay nada que hacer */
    });
}

/* un único descanso pendiente a la vez */
var rest = null;
function clearRest() {
  if (!rest) return;
  clearTimeout(rest.timer);
  rest.release();
  rest = null;
}
/* devuelve una promesa que mantiene vivo al service worker hasta el aviso */
function scheduleRest(d) {
  clearRest();
  var delay = Math.max(0, Number(d.at || 0) - Date.now());
  return new Promise(function (resolve) {
    var pending = { timer: null, release: resolve };
    rest = pending;
    pending.timer = setTimeout(function () {
      if (rest !== pending) return;
      notifyWhenHidden(d.title, d.body, d.tag, d.at, pending).finally(function () {
        // Una consulta de ventanas anterior jamás libera el nuevo waitUntil.
        if (rest === pending) rest = null;
        resolve();
      });
    }, delay);
  });
}

self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === 'offline-guide' && e.ports && e.ports[0]) {
    e.waitUntil(offlineGuide(d, e.source).then(function (status) {
      e.ports[0].postMessage(status);
    }));
  } else if (d.type === 'notify') {
    e.waitUntil(showNotice(d.title, d.body, d.tag, d.requireInteraction));
  } else if (d.type === 'schedule-rest') {
    e.waitUntil(scheduleRest(d));
  } else if (d.type === 'cancel-rest') {
    clearRest();
  }
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var data = e.notification.data || {};
  var target = data.url || './';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c.url.startsWith(SCOPE) && 'focus' in c) {
          if ('navigate' in c && target !== './') {
            c.navigate(target).catch(function () {
              /* noop */
            });
          }
          return c.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
