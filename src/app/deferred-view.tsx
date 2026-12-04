import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

type LoadState<P> = { status: 'waiting' | 'failed' } | { status: 'ready'; View: ComponentType<P> };

/** Defer view execution without depending on the network after the SW precaches it. */
export function deferredView<P extends object>(
  load: () => Promise<ComponentType<P>>,
  label: string,
): ComponentType<P> {
  // No descargar mientras la vista no está montada. Reusar una carga en curso
  // si se sale y vuelve antes de que llegue el módulo.
  let cached: ComponentType<P> | undefined;
  let pending: Promise<ComponentType<P>> | undefined;
  function loadOnce(): Promise<ComponentType<P>> {
    pending ??= load().then((View) => {
      cached = View;
      return View;
    });
    return pending;
  }

  return function DeferredView(props) {
    const [state, setState] = useState<LoadState<P>>(() =>
      cached ? { status: 'ready', View: cached } : { status: 'waiting' },
    );
    useEffect(() => {
      if (cached) {
        setState({ status: 'ready', View: cached });
        return;
      }
      let cancelled = false;
      void loadOnce()
        .then((View) => {
          if (!cancelled) setState({ status: 'ready', View });
        })
        .catch(() => {
          if (!cancelled) setState({ status: 'failed' });
        });
      return () => {
        cancelled = true;
      };
    }, []);

    if (state.status === 'ready') return <state.View {...props} />;
    if (state.status === 'waiting') {
      return (
        <div class="card tight" role="status">
          Cargando {label}…
        </div>
      );
    }
    return (
      <div class="card tight">
        <p role="alert">
          No se pudo abrir {label}. Si acabas de instalar Pulso, conéctate y vuelve a cargar.
        </p>
        <button type="button" class="btn" onClick={() => location.reload()}>
          Recargar Pulso
        </button>
      </div>
    );
  };
}
