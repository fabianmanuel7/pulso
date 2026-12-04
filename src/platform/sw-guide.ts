export type GuideAvailability = 'saved' | 'missing' | 'unavailable';

/** Consulta explícita al worker que controla esta ventana. Un worker antiguo puede no responder. */
export function offlineGuide(sources: readonly string[], save = false): Promise<GuideAvailability> {
  const controller = globalThis.navigator?.serviceWorker?.controller;
  if (!controller || typeof MessageChannel === 'undefined') return Promise.resolve('unavailable');
  const channel = new MessageChannel();
  return new Promise((resolve) => {
    const finish = (result: GuideAvailability) => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish('unavailable'), save ? 12_000 : 2_000);
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) =>
      finish(data === 'saved' || data === 'missing' ? data : 'unavailable');
    channel.port1.onmessageerror = () => finish('unavailable');
    try {
      const urls = [...new Set(sources.map((src) => new URL(src, document.baseURI).href))];
      controller.postMessage({ type: 'offline-guide', urls, save }, [channel.port2]);
    } catch {
      channel.port2.close();
      finish('unavailable');
    }
  });
}
