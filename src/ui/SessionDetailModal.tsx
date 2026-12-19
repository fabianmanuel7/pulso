/**
 * Detalle de una sesión guardada (antes `App.ui.sessionDetail`, `app.js:932-976`).
 *
 * Paridad de acciones, ni más ni menos: **ver · eliminar · repetir**. antes no
 * deja editar nombre ni notas (`S.updateSession` no tenía ni un llamador allí),
 * así que aquí tampoco se abre esa puerta (spec S1 §1).
 *
 * Dos detalles que no conviene perder:
 *
 * - el bloque de «N récords nuevos» compara contra las sesiones ANTERIORES a
 *   esta (`prsBefore` + margen 0,01), no contra el histórico completo: borrar la
 *   sesión de antes puede convertir un récord en no-récord, y eso es correcto;
 * - «Repetir» se niega con un aviso si ya hay una sesión en curso (antes
 *   `views-train.js:375`), porque el inicio en ese caso devolvería la
 *   sesión que ya estaba y parecería que no hacía nada.
 */
import { isTimedEntry } from '@/domain/analytics';
import { go } from '@/app/router';
import { durationOf, sessionDate, setsOf, volumeOf } from '@/domain/analytics';
import { resolveExercise } from '@/domain/data';
import { label as dateLabel, relative } from '@/domain/dates';
import { fmtDur, fmtN, fmtRpe, fmtTime } from '@/domain/format';
import type { Session } from '@/domain/types';
import { repeatSession } from '@/state/session';
import { exercises, removeSession, sessions } from '@/state/store';

import { Icon } from './Icon';
import { Kpi } from './kit';
import { Modal } from './Modal';
import { historyDate, newPrs, prsBefore } from './progress-helpers';
import { toast } from './toast';

import '../styles/progreso.css';

/** Cierra el detalle antes de borrar para que no quede abierto sin una sesión. */
export function confirmRemoveSession(id: string, before?: () => void): void {
  if (!window.confirm('¿Eliminar la sesión? Esta acción no se puede deshacer.')) return;
  before?.();
  removeSession(id);
  toast('Sesión eliminada', { kind: 'warn' });
}

export function SessionDetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const found = sessions.value.find((s) => s.id === id) ?? null;
  if (!found) return null;
  /* anotada: los closures de abajo (borrar, repetir) la ven SIN `null` */
  const session: Session = found;

  const date = historyDate(sessionDate(session));
  const records = date ? newPrs(session, prsBefore(sessions.value, date)) : [];
  const prIds = new Set(records.map((r) => r.exId));

  /** Confirmar → cerrar → borrar: así nunca queda el modal sobre un vacío. */
  function remove(): void {
    confirmRemoveSession(id, onClose);
  }

  function repeat(): void {
    if (!repeatSession(session)) {
      toast('Termina la sesión actual primero', { kind: 'warn' });
      return;
    }
    onClose();
    toast('Sesión cargada con los pesos anteriores', { kind: 'ok' });
    go('hoy');
  }

  return (
    <Modal
      title={session.name || 'Entrenamiento'}
      help="flow.repeat"
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn danger" onClick={remove}>
            Eliminar
          </button>
          <button type="button" class="btn primary" onClick={repeat}>
            Repetir sesión
          </button>
        </>
      }
    >
      <div class="tiny muted pg2-sub">
        {date ? dateLabel(date, 'medium') + ' · ' + relative(date) : 'Sin fecha'}
        {session.endedAt ? ` · ${fmtTime(session.endedAt)}` : ''}
        {session.partial ? ' · ejercicio suelto' : ''}
      </div>

      <div class="grid c3 pg2-history-kpis">
        <Kpi label="Volumen" value={fmtN(volumeOf(session), 1)} delta="kg movidos" />
        <Kpi
          label="Series"
          value={fmtN(setsOf(session), 0)}
          delta={
            session.entries.length === 1 ? '1 ejercicio' : session.entries.length + ' ejercicios'
          }
        />
        <Kpi
          label="Duración"
          value={session.endedAt ? fmtDur(durationOf(session)) : '—'}
          delta={session.rpe ? `RPE ${fmtRpe(session.rpe)}` : 'sin RPE'}
        />
      </div>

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
                  .map((r) => {
                    const ex = resolveExercise(exercises.value, r.exId);
                    return `${ex ? ex.name : r.exId} · ${fmtN(r.weight)} kg × ${fmtN(r.reps)}`;
                  })
                  .join(' · ')}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div class="card flush mt">
        <div class="list">
          {session.entries.map((entry, i) => {
            const current = exercises.value.find((item) => item.id === entry.exId);
            const ex = current ?? resolveExercise([], entry.exId);
            const timed = isTimedEntry(entry) || current?.tags?.includes('isometrico');
            const sets = Array.isArray(entry.sets) ? entry.sets : [];
            const lines = sets.map((set, setIndex) => {
              const reps = fmtN(set.reps) + (timed ? ' s' : ' rep');
              const load =
                set.weight === null || set.weight === undefined
                  ? reps
                  : fmtN(set.weight) + ' ' + (session.unit || 'kg') + ' × ' + reps;
              return (
                <span
                  key={setIndex}
                >{`${load}${set.rpe ? ` (RPE ${fmtN(set.rpe, 1)})` : ''}`}</span>
              );
            });
            return (
              <div key={`${entry.exId}-${i}`} class="list-item">
                <div class="li-main">
                  <div class="li-title">
                    {ex ? ex.name : entry.name || entry.exId}
                    {prIds.has(entry.exId) ? <span class="badge a">PR</span> : null}
                  </div>
                  <div class="li-sub num pg2-sets">{lines.length ? lines : 'Sin series'}</div>
                  {typeof entry.personalNote === 'string' && entry.personalNote.trim() ? (
                    <details class="pg2-private-note">
                      <summary>Mi nota</summary>
                      {entry.personalNote}
                    </details>
                  ) : null}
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
    </Modal>
  );
}
