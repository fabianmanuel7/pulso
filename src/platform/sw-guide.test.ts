import { afterEach, describe, expect, it, vi } from 'vitest';
import { offlineGuide } from './sw-guide';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('disponibilidad offline en el visor', () => {
  it('sin controlador, no pretende guardar una guía', async () => {
    vi.stubGlobal('navigator', { serviceWorker: { controller: null } });
    expect(await offlineGuide(['./exercise-demos/imagen.webp'], true)).toBe('unavailable');
  });

  it('solo envía URLs distintas, en la ruta exacta de la app instalada', async () => {
    const postMessage = vi.fn((_msg: unknown, [port]: MessagePort[]) => {
      port.postMessage('saved');
      port.close();
    });
    vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage } } });
    vi.stubGlobal('document', { baseURI: 'https://ejemplo.test/pulso/?v=3#/hoy' });
    expect(
      await offlineGuide(['./exercise-demos/imagen.webp', './exercise-demos/imagen.webp'], true),
    ).toBe('saved');
    expect(postMessage.mock.calls[0]?.[0]).toEqual({
      type: 'offline-guide',
      save: true,
      urls: ['https://ejemplo.test/pulso/exercise-demos/imagen.webp'],
    });
  });

  it('un worker anterior que ignora la consulta no deja el visor comprobando para siempre', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage: vi.fn() } } });
    vi.stubGlobal('document', { baseURI: 'https://ejemplo.test/pulso/' });
    const status = offlineGuide(['./exercise-demos/imagen.webp']);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await status).toBe('unavailable');
    expect(vi.getTimerCount()).toBe(0);
  });
});
