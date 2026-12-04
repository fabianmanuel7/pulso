/**
 * Hoja de fin de sesión: lo que se ve JUSTO después de pulsar «Finalizar».
 *
 * Por qué existe: antes el único acuse era una línea `tiny` dentro de
 * `SessionCard`, y esa tarjeta se desmonta al terminar cuando cierras desde Hoy
 * (`App.tsx` → `sessionDockMode`), así que la confirmación desaparecía con ella.
 * Peor aún: el texto solo decía el volumen, no DEMOSTRABA nada. Aquí se enseña
 * lo guardado y lo que ha mejorado, que es lo que el usuario quiere comprobar.
 *
 * Reglas que no conviene romper:
 *
 * - **No la cierra el tiempo**: permanece hasta que el usuario elige una acción.
 * - **Todo sale del resumen ya calculado** (`sessionDoneSummary`): aquí solo se
 *   formatea. Si no hay sesión anterior o no hay récords, esas filas NO se
 *   pintan; nada de «+0 kg» ni de huecos vacíos.
 * - Vive en la pila de modales (`ui/Modal.tsx`), no en un diálogo propio.
 */
import { useState } from 'preact/hooks';

import { fmtDur, fmtN, fmtVol } from '@/domain/format';
import { label as dateLabel } from '@/domain/dates';
import { resolveExercise } from '@/domain/data';
import type { Session } from '@/domain/types';
import { exercises } from '@/state/store';
import { setSavedAdaptiveFeedback } from '@/state/session';

import { Icon } from './Icon';
import { Kpi } from './kit';
import { Modal } from './Modal';
import { SessionEntryNote } from './session-entry-note';
import type { SessionDoneSummary } from './session-done-helpers';

import '../styles/progreso.css';

/** Texto del delta: «+1,2k kg vs. el 22 sep». Sin anterior no se pinta. */
function deltaText(summary: SessionDoneSummary): string | null {
  if (summary.delta === null || summary.previousDate === null) return null;
  const sign = summary.delta > 0 ? '+' : summary.delta < 0 ? '−' : '';
  const abs = Math.abs(summary.delta);
  return `${sign}${fmtVol(abs)} kg vs. el ${dateLabel(summary.previousDate, 'short')}`;
}

export interface SessionDoneSheetProps {
  summary: SessionDoneSummary;
  onClose: () => void;
  /** «Ver en Progreso» */
  onProgress: () => void;
  /** «Ver el día» en el calendario */
  onCalendar: () => void;
  /** «Repetir esta sesión» (opcional: solo si la vista puede) */
  onRepeat?: (session: Session) => boolean;
}

export function SessionDoneSheet({
  summary,
  onClose,
  onProgress,
  onCalendar,
  onRepeat,
}: SessionDoneSheetProps) {
  const { session, records } = summary;
  const delta = deltaText(summary);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedbacks, setFeedbacks] = useState<Record<number, 'time' | 'difficulty' | null>>({});
  const incomplete = session.entries
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry }) =>
        entry.adaptation?.recommended.sets.length &&
        entry.sets.length > 0 &&
        entry.sets.length < entry.adaptation.recommended.sets.length,
    );

  return (
    <Modal
      title="Sesión guardada"
      sub={session.name}
      onClose={onClose}
      foot={
        <>
          <button
            type="button"
            class="btn"
            onClick={() => {
              onClose();
              onProgress();
            }}
          >
            Ver progreso
          </button>
          <button type="button" class="btn primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      <div class="grid c2">
        <Kpi label="Series" value={fmtN(summary.sets, 0)} delta={`${summary.exercises} ejercicios`} />
        <Kpi
          label="Duración"
          value={fmtDur(summary.duration)}
          delta={summary.streak > 1 ? `racha de ${summary.streak} días` : 'sesión completada'}
        />
      </div>

      {incomplete.length ? (
        <div class="card tight mt">
          <div class="h3">¿Qué hizo que quedaran series pendientes?</div>
          <div class="tiny muted mt-s">Opcional. Solo se guarda la respuesta para este ejercicio.</div>
          <div class="col mt-s" style="gap:10px">
            {incomplete.map(({ entry, index }) => {
              const name = resolveExercise(exercises.value, entry.exId)?.name ?? entry.name ?? entry.exId;
              const selected = index in feedbacks ? feedbacks[index]! : entry.adaptation?.feedback ?? null;
              const choose = (value: 'time' | 'difficulty' | null): void => {
                setFeedbacks((current) => ({ ...current, [index]: value }));
                setSavedAdaptiveFeedback(session.id, index, value);
              };
              return (
                <div key={`${entry.exId}-${index}`}>
                  <div class="tiny mb-s"><strong>{name}</strong></div>
                  <div class="row wrap" style="gap:6px">
                    <button
                      type="button"
                      class={`btn sm ${selected === 'time' ? 'primary' : 'ghost'}`}
                      aria-pressed={selected === 'time'}
                      onClick={() => choose(selected === 'time' ? null : 'time')}
                    >
                      Falta de tiempo
                    </button>
                    <button
                      type="button"
                      class={`btn sm ${selected === 'difficulty' ? 'primary' : 'ghost'}`}
                      aria-pressed={selected === 'difficulty'}
                      onClick={() => choose(selected === 'difficulty' ? null : 'difficulty')}
                    >
                      Dificultad
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {records.length ? (
        <div class="card tight accent mt">
          <div class="row">
            <span class="ico accent">
              <Icon name="fire" />
            </span>
            <div class="grow">
              <div class="h3">
                {records.length} {records.length === 1 ? 'récord nuevo' : 'récords nuevos'}
              </div>
              <div class="tiny muted">
                {records
                  .map((record) => {
                    const ex = resolveExercise(exercises.value, record.exId);
                    return `${ex ? ex.name : record.exId} · ${fmtN(record.weight)}×${fmtN(record.reps)}`;
                  })
                  .join(' · ')}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        class="btn ghost mt"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((open) => !open)}
      >
        <Icon name={detailsOpen ? 'chev-u' : 'chev-d'} />
        {detailsOpen ? 'Ocultar detalle' : 'Ver detalle'}
      </button>

      {detailsOpen ? (
        <>
          <div class="grid c2 mt-s">
            <Kpi label="Volumen" value={fmtVol(summary.volume)} delta={delta ?? 'kg movidos'} />
            <Kpi
              label="RPE medio"
              value={session.rpe ? fmtN(session.rpe, 1) : '—'}
              delta={session.rpe ? 'esfuerzo percibido' : 'sin RPE'}
            />
          </div>
          <div class="card flush mt">
            <div class="list">
              {session.entries.map((entry, i) => {
                const ex = resolveExercise(exercises.value, entry.exId);
                const sets = Array.isArray(entry.sets) ? entry.sets : [];
                const text = sets
                  .map((set) => {
                    const reps = fmtN(set.reps);
                    const load =
                      set.weight === null || set.weight === undefined
                        ? `×${reps}`
                        : `${fmtN(set.weight)}×${reps}`;
                    return `${load}${set.rpe ? ` (RPE ${fmtN(set.rpe, 1)})` : ''}`;
                  })
                  .join(' · ');
                return (
                  <div key={`${entry.exId}-${i}`} class="list-item">
                    <div class="li-main">
                      <div class="li-title">{ex ? ex.name : entry.name || entry.exId}</div>
                      <div class="li-sub num">{text || 'sin series'}</div>
                      <SessionEntryNote entry={entry} plan={session.plan} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {session.notes ? (
            <div class="card tight mt">
              <div class="tiny muted">Nota</div>
              <div class="tiny">{session.notes}</div>
            </div>
          ) : null}
        </>
      ) : null}

      <div class="row wrap mt-s" aria-label="Otras acciones">
        <button
          type="button"
          class="btn sm ghost"
          onClick={() => {
            onClose();
            onCalendar();
          }}
        >
          Calendario
        </button>
        {onRepeat ? (
          <button
            type="button"
            class="btn sm ghost"
            onClick={() => {
              if (!onRepeat(session)) return;
              onClose();
            }}
          >
            Repetir
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
