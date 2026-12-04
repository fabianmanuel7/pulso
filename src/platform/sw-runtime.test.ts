// Ejecuta el worker publicado (sin duplicar sus algoritmos) con eventos de navegador.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const scope = 'https://ejemplo.test/pulso/';
const source = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  .replace("'__PULSO_BUILD_ID__'", "'nuevo'")
  .replace('/* __PULSO_BUILD_SHELL__ */ []', '[["index.html","sha256-prueba"]]');

function basic(content: string, type: string, status = 200) {
  const res = new Response(content, { status, headers: { 'Content-Type': type } });
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

function setup() {
  const listeners = new Map<string, (event: object) => void>();
  const fetch = vi.fn<(req: Request) => Promise<Response>>();
  const match = vi.fn<() => Promise<Response | undefined>>();
  const cache = {
    addAll: vi.fn(() => Promise.resolve()),
    put: vi.fn(() => Promise.resolve()),
    match,
  };
  const caches = {
    open: vi.fn(() => Promise.resolve(cache)),
    keys: vi.fn(() =>
      Promise.resolve([
        'otra-app',
        'pulso-shell:' + scope + ':viejo',
        'pulso-shell:' + scope + ':nuevo',
      ]),
    ),
    delete: vi.fn(() => Promise.resolve(true)),
  };
  const claim = vi.fn();
  const skipWaiting = vi.fn();
  const matchAll = vi.fn<() => Promise<{ url: string; visibilityState: string }[]>>(() =>
    Promise.resolve([]),
  );
  const showNotification = vi.fn(() => Promise.resolve());
  const openWindow = vi.fn(() => Promise.resolve(null));
  runInNewContext(source, {
    self: {
      registration: { scope, showNotification },
      clients: { claim, matchAll, openWindow },
      skipWaiting,
      addEventListener: (name: string, fn: (event: object) => void) => listeners.set(name, fn),
    },
    caches,
    fetch,
    URL,
    Request,
    Response,
    Date,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  function event(name: string, payload: object = {}) {
    let result: Promise<unknown> | undefined;
    listeners.get(name)!({
      ...payload,
      waitUntil: (p: Promise<unknown>) => {
        result = p;
      },
    });
    return result;
  }
  function request(path = 'exercise-guides/cc0/test/start.webp') {
    let result: Promise<Response> | undefined;
    listeners.get('fetch')!({
      request: new Request(new URL(path, scope)),
      respondWith: (p: Promise<Response>) => {
        result = p;
      },
    });
    return result;
  }
  return {
    fetch,
    caches,
    cache,
    claim,
    skipWaiting,
    matchAll,
    showNotification,
    event,
    request,
    openWindow,
  };
}

afterEach(() => vi.useRealTimers());

describe('ciclo real del service worker', () => {
  it('precarga sin forzar la salida de versiones con ventanas abiertas; reclama y limpia solo al activarse', async () => {
    const h = setup();
    await h.event('install');
    expect(h.cache.addAll).toHaveBeenCalledTimes(1);
    expect(h.skipWaiting).not.toHaveBeenCalled();
    expect(h.caches.delete).not.toHaveBeenCalled();
    await h.event('activate');
    expect(h.caches.delete.mock.calls).toEqual([['pulso-shell:' + scope + ':viejo']]);
    expect(h.claim).toHaveBeenCalledOnce();
  });
  it('una instalación incompleta descarta solo su propia versión', async () => {
    const h = setup();
    h.cache.addAll.mockRejectedValue(new Error('integridad'));
    await expect(h.event('install')).rejects.toThrow('integridad');
    expect(h.caches.delete.mock.calls).toEqual([['pulso-shell:' + scope + ':nuevo']]);
    expect(h.claim).not.toHaveBeenCalled();
  });
  it.each([503, 429, 408, 200])(
    'guía en caché si la red devuelve %i sin imagen',
    async (status) => {
      const h = setup();
      h.cache.match.mockResolvedValue(basic('guía guardada', 'image/webp'));
      h.fetch.mockResolvedValue(basic('portal', 'text/html', status));
      expect(await (await h.request())!.text()).toBe('guía guardada');
      expect(h.cache.put).not.toHaveBeenCalled();
    },
  );
  it('sin conexión ignora una copia HTML heredada; sin caché conserva la imagen online', async () => {
    const h = setup();
    h.cache.match.mockResolvedValue(basic('portal', 'text/html'));
    h.fetch.mockRejectedValue(new TypeError('offline'));
    expect((await h.request())?.status).toBe(504);
    h.caches.open.mockRejectedValue(new Error('sin acceso'));
    h.fetch.mockResolvedValue(basic('imagen', 'image/webp'));
    expect(await (await h.request())!.text()).toBe('imagen');
  });
  it('no enmascara un 404 ni intercepta otras rutas', async () => {
    const h = setup();
    h.fetch.mockResolvedValue(basic('no existe', 'text/plain', 404));
    expect((await h.request())?.status).toBe(404);
    expect(h.cache.match).not.toHaveBeenCalled();
    expect(h.request('sync')).toBeUndefined();
    expect(h.request('exercise-guides/list.json')).toBeUndefined();
  });

  it('cancelar con una consulta pendiente impide el aviso incluso si se resuelve después', async () => {
    vi.useFakeTimers();
    const h = setup();
    let unblock!: () => void;
    h.matchAll.mockImplementationOnce(
      () =>
        new Promise((r) => {
          unblock = () => r([]);
        }),
    );
    const done = h.event('message', { data: { type: 'schedule-rest', at: Date.now() + 500 } });
    await vi.advanceTimersByTimeAsync(500);
    await h.event('message', { data: { type: 'cancel-rest' } });
    unblock();
    await done;
    await vi.advanceTimersByTimeAsync(1);
    expect(h.showNotification).not.toHaveBeenCalled();
  });
  it('el descanso reemplazado no libera el waitUntil nuevo ni notifica por él', async () => {
    vi.useFakeTimers();
    const h = setup();
    let unblock!: () => void;
    h.matchAll.mockImplementationOnce(
      () =>
        new Promise((r) => {
          unblock = () => r([]);
        }),
    );
    const first = h.event('message', {
      data: { type: 'schedule-rest', title: 'viejo', at: Date.now() + 20 },
    });
    await vi.advanceTimersByTimeAsync(20);
    const done = vi.fn();
    const second = h
      .event('message', { data: { type: 'schedule-rest', title: 'nuevo', at: Date.now() + 1000 } })!
      .then(done);
    unblock();
    await first;
    await vi.advanceTimersByTimeAsync(10);
    expect(done).not.toHaveBeenCalled();
    expect(h.showNotification).not.toHaveBeenCalled();
    h.matchAll.mockResolvedValue([
      { url: 'https://ejemplo.test/otra-app/', visibilityState: 'visible' },
    ]);
    await vi.advanceTimersByTimeAsync(1000);
    await second;
    expect(h.showNotification).toHaveBeenCalledOnce();
    expect(h.showNotification).toHaveBeenCalledWith('nuevo', expect.anything());
  });
  it('una ventana visible de Pulso conserva el aviso de la página sin duplicarlo', async () => {
    vi.useFakeTimers();
    const h = setup();
    h.matchAll.mockResolvedValue([{ url: scope + '#/hoy', visibilityState: 'visible' }]);
    const done = h.event('message', { data: { type: 'schedule-rest', at: Date.now() + 10 } });
    await vi.advanceTimersByTimeAsync(10);
    await done;
    expect(h.showNotification).not.toHaveBeenCalled();
  });
});
