/** Restituye el foco de teclado/lector sólo cuando desaparece el control. */
export function keepManualRestFocus(event: MouseEvent): (() => void) | undefined {
  if (event.detail !== 0) return;
  const trigger = event.currentTarget;
  return () => {
    requestAnimationFrame(() => {
      // Espera a que el recuadro se sustituya por su resumen. No robar el
      // foco si el usuario ya encontró otro destino por su cuenta.
      if (document.activeElement !== document.body && document.activeElement !== trigger) return;
      const target = document.querySelector<HTMLElement>('[data-rest-resume]:not(.is-docked)') ??
        document.querySelector<HTMLElement>('.v2-tabs button[aria-current="page"]');
      target?.focus();
    });
  };
}
