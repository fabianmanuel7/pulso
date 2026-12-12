import { useMemo, useState } from 'preact/hooks';
import { label, relative, today } from '@/domain/dates';
import { muscleRecovery } from '@/domain/recovery';
import type { ActiveSession, Exercise, Session } from '@/domain/types';
import { MuscleFigure } from './MuscleFigure';
import '../styles/recovery.css';

const levels = {
  recovered: { color: '#36bd7b', statusLabel: 'Recuperado' },
  partial: { color: '#f4ce39', statusLabel: 'Parcial' },
  fatigue: { color: '#fb8b24', statusLabel: 'Fatiga' },
  intense: { color: '#ed454f', statusLabel: 'Reciente intenso' },
  unknown: { color: '#858c99', statusLabel: 'Sin información' },
};

export function RecoveryMap({
  sessions,
  exercises,
  active,
}: {
  sessions: readonly Session[];
  exercises: readonly Exercise[];
  active: ActiveSession | null;
}) {
  const [selected, setSelected] = useState('');
  const date = today();
  const rows = useMemo(
    () =>
      muscleRecovery(sessions, exercises, date, active)
        .map((row) => ({ ...row, ...levels[row.status] }))
        .sort((a, b) => (b.last?.date ?? '').localeCompare(a.last?.date ?? '')),
    [sessions, exercises, date, active],
  );
  const chosen = rows.find((row) => row.key === selected) ?? rows[0];
  const last = chosen.last;
  return (
    <div class="recovery-map">
      <MuscleFigure rows={rows} selected={chosen.key} onSelect={setSelected} />
      <div class="recovery-legend">
        {Object.values(levels).map(({ color, statusLabel }) => (
          <span key={statusLabel}>
            <i style={{ backgroundColor: color }} />
            {statusLabel}
          </span>
        ))}
      </div>
      <select
        class="select"
        aria-label="Consultar recuperación por grupo muscular"
        value={chosen.key}
        onChange={(e) => setSelected(e.currentTarget.value)}
      >
        {rows.map((row) => (
          <option key={row.key} value={row.key}>
            {row.label} · {row.statusLabel}
          </option>
        ))}
      </select>
      <div class="pg2-muscle-detail" aria-live="polite">
        <strong>
          {chosen.label} · {chosen.statusLabel}
        </strong>
        {last ? (
          <>
            <div>
              {label(last.date, 'medium')} ({relative(last.date)}) · {last.sets}{' '}
              {last.sets === 1 ? 'serie' : 'series'}
            </div>
            <div>
              {last.maxRpe === null
                ? 'Sin esfuerzo registrado'
                : 'Esfuerzo máximo registrado (RPE) · ' + last.maxRpe + '/10'}
            </div>
          </>
        ) : (
          'Sin series directas registradas para este grupo.'
        )}
      </div>
      <details class="tiny muted">
        <summary>Cómo se estima la recuperación</summary>
        Solo cuenta el último día con series directas completadas. Con 6 series o más, o esfuerzo
        (RPE) de 9 o 10, se estima trabajo intenso hoy, fatiga al día siguiente y recuperación
        parcial al segundo día. En los demás casos se estima fatiga hoy y recuperación parcial
        mañana. Después se muestra recuperado. Sin RPE solo cuentan las series y los días.
        <p>
          Es una referencia visual por días de calendario. No mide tu recuperación real ni cambia el
          plan.
        </p>
      </details>
    </div>
  );
}
