/**
 * Cabecera de la pestaña Progreso.
 *
 * Antes era una tarjeta de "comprobación del port" con sus propios KPIs y sus
 * barras de volumen, que salían DUPLICADOS junto a los de `ProgressCharts` (la
 * única rejilla que replica a antes). Ahora es la cabecera de la pestaña: el
 * subtítulo `V.sub`  (`N sesiones · N kg movidos · racha N semanas`) y la
 * fecha desde la que hay datos; los KPIs y los gráficos viven en
 * `ProgressCharts`, que es donde los pinta antes también.
 *
 * Su estado vacío se fue a `ProgressView`, que monta este componente SOLO si
 * hay sesiones.
 */
import { totals } from '@/domain/analytics';
import { label as dateLabel } from '@/domain/dates';
import { fmtN, fmtVol } from '@/domain/format';
import { consistency } from '@/state/consistency';
import { sessions } from '@/state/store';

import { HelpBtn } from './HelpModal';

/** El `V.sub`  (`views-stats.js:13-17`), en componentes. */
function subtitle(count: number, volume: number, streak: number): string {
  if (!count) return 'Aún sin datos · empieza a entrenar';
  return `${fmtN(count, 0)} sesiones · ${fmtVol(volume)} kg movidos · racha de ${fmtN(streak, 0)} ${streak === 1 ? 'semana' : 'semanas'}`;
}

export function ProgressCard() {
  const t = totals(sessions.value);

  return (
    <section class="card">
      <div class="row between mb-s">
        <div class="row" style="gap:4px">
          <b>Progreso</b>
          <HelpBtn id="tab.progreso" title="Progreso" />
        </div>
        <div class="row" style="gap:6px">
          <span class="tiny muted">
            {t.firstDate ? `Desde ${dateLabel(t.firstDate, 'medium')}` : ''}
          </span>
        </div>
      </div>
      <div class="tiny muted">{subtitle(t.sessions, t.volume, consistency().current)}</div>
    </section>
  );
}
