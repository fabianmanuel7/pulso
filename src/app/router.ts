/**
 * Rutas por hash (`#/tab` y `#/ajustes/<sub>`) con un signal en vez de repintar a
 * mano: cualquier componente que lea `route.value` se actualiza solo.
 */
import { signal } from '@preact/signals';

export interface Tab {
  key: string;
  label: string;
  icon: string;
  hint: string;
}

/** Las 6 pestañas, en el orden de la navegación. */
export const TABS: readonly Tab[] = [
  { key: 'hoy', label: 'Hoy', icon: 'home', hint: 'Tu día' },
  { key: 'rutinas', label: 'Rutinas', icon: 'list', hint: 'Rutinas y plantillas' },
  { key: 'calendario', label: 'Calendario', icon: 'calendar', hint: 'Plan semanal' },
  { key: 'coach', label: 'Coach', icon: 'sparkles', hint: 'Chat con el coach' },
  { key: 'progreso', label: 'Progreso', icon: 'chart', hint: 'Récords y volumen' },
  { key: 'ajustes', label: 'Ajustes', icon: 'gear', hint: 'Configuración' },
];

export interface Route {
  tab: string;
  /** sub-sección de Ajustes (`ajustes/equipo`) */
  sub: string | null;
}

/** `#/ajustes/equipo` → `{ tab: 'ajustes', sub: 'equipo' }`; basura → `hoy`. */
export function parseHash(hash: string): Route {
  const clean = String(hash || '')
    .replace(/^#\/?/, '')
    .replace(/\/+$/, '');
  const [tab, sub] = clean.split('/');
  const key = TABS.some((t) => t.key === tab) ? tab : 'hoy';
  return { tab: key, sub: sub || null };
}

export const route = signal<Route>(parseHash(typeof location === 'undefined' ? '' : location.hash));
export const moreMenuOpen = signal(false);

function isMoreEntry(): boolean {
  const state: unknown = history.state;
  return typeof state === 'object' && state !== null && 'pulsoMore' in state && state.pulsoMore === true;
}

function syncRoute(): void {
  moreMenuOpen.value = isMoreEntry();
  const next = parseHash(location.hash);
  if (route.value.tab !== next.tab || route.value.sub !== next.sub) route.value = next;
}

/** Una entrada del mismo URL permite que Atrás cierre Más sin cambiar de pestaña. */
export function openMoreMenu(): void {
  if (moreMenuOpen.value || isMoreEntry()) return;
  history.pushState({ pulsoMore: true }, '', location.href);
  moreMenuOpen.value = true;
}

export function closeMoreMenu(): void {
  if (!moreMenuOpen.value) return;
  moreMenuOpen.value = false;
  if (isMoreEntry()) history.back();
}

/** Reemplaza solo la entrada de Más, de modo que Atrás vuelve a la pestaña original. */
export function selectMoreDestination(tab: string): void {
  if (!isMoreEntry()) {
    go(tab);
    return;
  }
  if (route.value.tab === tab && !route.value.sub) {
    closeMoreMenu();
    return;
  }
  history.replaceState(null, '', `#/${tab}`);
  syncRoute();
}

export function go(tab: string, sub?: string | null): void {
  const next = sub ? `#/${tab}/${sub}` : `#/${tab}`;
  if (location.hash === next) return;
  location.hash = next;
}

/** Escucha los cambios de hash. Devuelve la función para dejar de escuchar. */
export function startRouter(): () => void {
  window.addEventListener('hashchange', syncRoute);
  window.addEventListener('popstate', syncRoute);
  syncRoute();
  return () => {
    window.removeEventListener('hashchange', syncRoute);
    window.removeEventListener('popstate', syncRoute);
  };
}
