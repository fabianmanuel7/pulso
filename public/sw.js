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
var SHELL_PATHS = new Set(BUILD_SHELL.map(function (item) {
  return new URL(item[0], SCOPE).pathname;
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
    // Las pestañas abiertas aún pueden pedir módulos de su propio build.
    // Activa la actualización al cerrarlas, sin interrumpir una sesión.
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

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;

  var path = new URL(req.url).pathname;
  var relative = path.slice(new URL(SCOPE).pathname.length);
  var isEntry = req.mode === 'navigate' && (relative === '' || relative === 'index.html');
  if (isEntry || SHELL_PATHS.has(path)) {
    var key = isEntry ? new URL('index.html', SCOPE).href : new URL(path, SCOPE).href;
    e.respondWith(caches.open(SHELL_CACHE).then(function (cache) {
      return cache.match(key).then(function (hit) { return hit || fetch(req); });
    }));
    return;
  }

  if (!/^exercise-(guides|demos)\//.test(relative)) return;
  e.respondWith((async function () {
    var cache = await caches.open(GUIDES_CACHE);
    try {
      var res = await fetchWithTimeout(req);
      if (res.ok && res.type === 'basic') {
        try { await cache.put(req, res.clone()); } catch { /* not needed to show the guide */ }
      }
      return res;
    } catch {
      return (await cache.match(req, { ignoreSearch: true })) ||
        new Response('', { status: 504, statusText: 'Sin conexión' });
    }
  })());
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
function notifyWhenHidden(title, body, tag, at) {
  return self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(function (list) {
      var visible = list.some(function (c) {
        return c.visibilityState === 'visible';
      });
      if (visible) return null;
      return showNotice(title, body, tag, true, at);
    })
    .catch(function () {
      /* sin permiso de notificaciones: no hay nada que hacer */
    });
}

/* un único descanso pendiente a la vez */
var rest = { id: 0, timer: null, waiters: [] };
function releaseRest() {
  var w = rest.waiters;
  rest.waiters = [];
  w.forEach(function (resolve) {
    resolve();
  });
}
function clearRest() {
  if (rest.timer) {
    clearTimeout(rest.timer);
    rest.timer = null;
  }
  releaseRest();
}
/* devuelve una promesa que mantiene vivo al service worker hasta el aviso */
function scheduleRest(d) {
  clearRest();
  var id = ++rest.id;
  var delay = Math.max(0, Number(d.at || 0) - Date.now());
  rest.timer = setTimeout(function () {
    rest.timer = null;
    if (id !== rest.id) return;
    notifyWhenHidden(d.title, d.body, d.tag, d.at).then(releaseRest, releaseRest);
  }, delay);
  return new Promise(function (resolve) {
    rest.waiters.push(resolve);
  });
}

self.addEventListener('message', function (e) {
  var d = e.data || {};
  if (d.type === 'notify') {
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
        if ('focus' in c) {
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
