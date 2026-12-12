/**
 * Conexión de la ayuda a la UI (spec `help-ux.md` §3.3 y fases 2-3).
 *
 * El proyecto no tiene DOM (Vitest corre en node, `vite.config.ts:29-32`), así
 * que aquí no se renderiza nada: se leen los FICHEROS como texto (`?raw`, el
 * único modo que `tsc` tipa con `vite/client`) y se comprueba que cada
 * `help="…"` (filas de `kit`) y cada `<HelpBtn id="…">` (cabeceras) apunta a un
 * id que existe, que Ajustes engancha todas sus entradas `opt.*` y que cada
 * pestaña ofrece ayuda en su vista. Un id borrado de `help-content.ts` ya lo
 * caza `tsc` (es un union literal); lo que este test vigila es lo contrario:
 * que nadie se QUede sin enganchar.
 */
import { describe, expect, it } from 'vitest';

import { HELP, HELP_IDS, type HelpId } from './help-content';

/** Todo el TSX de `src/ui` como texto, sin ejecutar un solo componente. */
const SOURCES = import.meta.glob('./**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** El shell (`src/app`): ahí está el chip `?` de la barra, con `openHelp('guide')`. */
const SHELL = import.meta.glob('../app/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Los ids de ayuda que un fichero engancha (`help="…"` o `<HelpBtn id="…">`). */
function idsIn(src: string): string[] {
  return [...src.matchAll(/(?:help=|HelpBtn id=)"([^"]+)"/gu)].map((m) => m[1] ?? '');
}

/** Los ids abiertos a pelo (`openHelp('guide')`): el chip y el pie del modal. */
function openedIn(src: string): string[] {
  return [...src.matchAll(/openHelp\('([^']+)'\)/gu)].map((m) => m[1] ?? '');
}

/** Todo lo que está anclado en la app, sea cual sea el mecanismo. */
const ANCHORED = new Set(
  [...Object.values(SOURCES), ...Object.values(SHELL)].flatMap((src) => [
    ...idsIn(src),
    ...openedIn(src),
  ]),
);

/**
 * Un tema con ⓘ visible arrastra sus «ver también»: los chips del modal son
 * una entrada real (el mismo criterio por el que el glosario no necesita botón),
 * así que agrupar dos ⓘ en uno no deja huérfano al tema absorbido.
 */
const REACHABLE = new Set(ANCHORED);
for (const id of ANCHORED) {
  for (const ref of HELP[id as HelpId]?.see ?? []) REACHABLE.add(ref);
}

describe('cada ayuda apunta a un id que existe', () => {
  it('ningún help="…" / HelpBtn id="…" de src/ui es desconocido', () => {
    const known = new Set<string>(HELP_IDS);
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const id of idsIn(src)) {
        expect(known.has(id), `${file} → ${id}`).toBe(true);
      }
    }
  });
});

describe('ningún tema se queda sin ancla', () => {
  /* El glosario no lleva botón propio: se llega por el buscador de la guía y
     por los chips «ver también» (los vigila `help-content.test.ts`). */
  it('todo id de la guía está enganchado en el shell o en una vista', () => {
    const missing = HELP_IDS.filter((id) => !id.startsWith('glossary.') && !REACHABLE.has(id));
    expect(missing).toEqual([]);
  });
});

describe('entrada a la guía', () => {
  it('cada pestaña mantiene su ayuda anclada en la vista correspondiente', () => {
    const tabViews = [
      ['tab.hoy', './HoyView.tsx'],
      ['tab.rutinas', './RoutinesView.tsx'],
      ['tab.calendario', './CalendarView.tsx'],
      ['tab.coach', './CoachView.tsx'],
      ['tab.progreso', './ProgressCard.tsx'],
      ['tab.ajustes', './SettingsView.tsx'],
    ] as const;

    for (const [id, file] of tabViews) {
      const src = SOURCES[file] ?? '';
      expect([...idsIn(src), ...openedIn(src)], `${id} en ${file}`).toContain(id);
    }
  });

  it('Ajustes mantiene todas sus opciones y coach.apiKey ancladas en esa vista', () => {
    const settingsIds = new Set(idsIn(SOURCES['./SettingsView.tsx'] ?? ''));
    const settingsHelp = HELP_IDS.filter((id) => id.startsWith('opt.'));

    for (const id of [...settingsHelp.filter((id) => id !== 'opt.plates'), 'coach.apiKey']) {
      expect(settingsIds.has(id), id).toBe(true);
    }
    expect(settingsIds.has('opt.plates')).toBe(true);
    expect(idsIn(SOURCES['./PlatesCard.tsx'] ?? '')).toContain('opt.plates');
  });

  it('el onboarding apunta a la guía (una línea, sin reestructurar el modal)', () => {
    const onboarding = SOURCES['./Onboarding.tsx'] ?? '';
    expect(onboarding).toMatch(/Más →\s*Guía de la app/u);
  });
});
