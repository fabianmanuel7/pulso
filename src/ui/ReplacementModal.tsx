import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { equipTags, groupLabel } from '@/domain/data';
import { fmtN } from '@/domain/format';
import { groupOf } from '@/domain/supersets';
import type { ActiveSession, Exercise } from '@/domain/types';
import { hasApiKey } from '@/state/coach';
import { activeProfileId } from '@/state/profiles';
import {
  applyReplacement,
  manualReplacementOptions,
  replacementOptions,
  suggestReplacement,
  type ReplacementReason,
} from '@/state/replacement';
import { active, previewReplacement } from '@/state/session';
import { settings } from '@/state/store';
import { ExercisePickerModal } from './ExercisePickerModal';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { useCoachWait } from './coach-wait';
import '../styles/replacement.css';

const reasons: Record<ReplacementReason, string> = {
  busy: 'Equipo ocupado',
  equipment: 'Falta material',
  pain: 'Molestias',
  dislike: 'No me gusta',
  variant: 'Variante',
  time: 'Poco tiempo',
};

const rationale: Record<ReplacementReason, string> = {
  busy: 'Trabaja el mismo grupo sin depender del equipo ocupado.',
  equipment: 'Trabaja el mismo grupo con el material que tienes disponible.',
  pain: 'Se priorizan otros movimientos para el mismo grupo muscular.',
  dislike: 'Se priorizan tus favoritos dentro del mismo grupo muscular.',
  variant: 'Se priorizan movimientos similares para el mismo grupo muscular.',
  time: 'Se priorizan opciones con menos preparación o descansos más cortos.',
};

interface Props {
  session: ActiveSession;
  index: number;
  profile: string;
  onClose: () => void;
  onApplied: () => void;
}

function describe(ex: Exercise) {
  return [groupLabel(ex.group), ...equipTags(ex)].join(' · ');
}

export function ReplacementModal({ session, index, profile, onClose, onApplied }: Props) {
  const [reason, chooseReason] = useState<ReplacementReason | null>(null);
  const [manual, pick] = useState(false);
  const [choice, select] = useState<{
    id: string;
    explanation?: string;
    shared?: boolean;
    source: ReplacementReason | 'manual';
  } | null>(null);
  const [error, fail] = useState('');
  const wait = useCoachWait();
  const lock = useRef(false);
  const canConsult = hasApiKey();
  const share = settings.value.ai.shareTrainingHistory !== false;
  useLayoutEffect(() => () => wait.cancel(), [wait.cancel, canConsult, share]);
  const original = session.entries[index];
  if (!original || active.value !== session || activeProfileId.value !== profile) return null;
  const completed = original.sets.filter((set) => set.done).length;
  const startedPair = groupOf(session.entries, index)?.indices.some((i) =>
    session.entries[i].sets.some((set) => set.done),
  );
  if (startedPair || completed === original.sets.length)
    return (
      <Modal
        title="Series ya registradas"
        sub={original.name}
        onClose={onClose}
        foot={
          <button class="btn" type="button" onClick={onClose}>
            Entendido
          </button>
        }
      >
        {startedPair
          ? 'No se puede sustituir un ejercicio de una superserie ya iniciada.'
          : 'Este ejercicio ya no tiene series pendientes.'}{' '}
        Puedes añadir otro desde la sesión completa.
      </Modal>
    );

  const available = manualReplacementOptions(session, index);
  const options = reason ? replacementOptions(session, index, reason) : [];
  const pain =
    reason === 'pain' ? (
      <p class="warn">
        Si hay dolor, detente. Puedes omitir el ejercicio. Elige solo movimientos sin molestias.
      </p>
    ) : null;

  async function ask(why: ReplacementReason) {
    if (
      lock.current ||
      !hasApiKey() ||
      active.peek() !== session ||
      activeProfileId.peek() !== profile
    )
      return;
    lock.current = true;
    fail('');
    const signal = wait.start();
    try {
      const result = await suggestReplacement(session, index, why, signal);
      if (
        signal.aborted ||
        !hasApiKey() ||
        active.peek() !== session ||
        activeProfileId.peek() !== profile
      )
        return;
      if (result)
        select({ id: result.exId, source: why, explanation: result.reason, shared: share });
      else fail('Gemini no encontró una alternativa válida. Elige una de la lista.');
    } catch {
      if (!signal.aborted)
        fail('No se pudo consultar a Gemini. Puedes elegir una alternativa local.');
    } finally {
      lock.current = false;
      wait.end();
    }
  }

  if (manual)
    return (
      <ExercisePickerModal
        title="Elegir sustituto"
        single
        onlyIds={available.map((ex) => ex.id)}
        onClose={() => pick(false)}
        onPick={(ids) => {
          if (ids[0]) {
            select({ id: ids[0], source: 'manual' });
            pick(false);
          }
        }}
      />
    );

  if (choice) {
    const candidate = (choice.source === 'manual' ? available : options).find(
      (ex) => ex.id === choice.id,
    );
    const preview = candidate && previewReplacement(session, index, choice.id);
    const permitted = !choice.explanation || (canConsult && choice.shared === share);
    return (
      <Modal
        key="preview"
        title="Confirmar sustitución"
        sub={original.name}
        onClose={onClose}
        foot={
          <>
            <button
              class="btn ghost"
              type="button"
              onClick={() => {
                select(null);
                fail('');
              }}
            >
              Volver
            </button>
            <button
              class="btn primary"
              type="button"
              disabled={!preview || !permitted}
              onClick={() => {
                if (
                  preview &&
                  (!choice.explanation ||
                    (hasApiKey() &&
                      choice.shared === (settings.value.ai.shareTrainingHistory !== false))) &&
                  applyReplacement(session, index, choice.id, profile, choice.source)
                )
                  onApplied();
                else fail('La sesión o la disponibilidad cambió. Cierra y vuelve a elegir.');
              }}
            >
              Sustituir ejercicio
            </button>
          </>
        }
      >
        {preview && candidate && permitted ? (
          <div class="replacement">
            <div class="replacement-preview">
              <strong>{candidate.name}</strong>
              <div class="sub">{describe(candidate)}</div>
              <div>
                {preview.sets.length} {preview.sets.length === 1 ? 'serie' : 'series'} ·{' '}
                {preview.repMin}–{preview.repMax}{' '}
                {candidate.tags.includes('isometrico') ? 's' : 'reps'} ·{' '}
                {preview.restSec ?? settings.value.restDefault} s de descanso
              </div>
            </div>
            {choice.explanation ? (
              <p>
                <b>Gemini · </b>
                {choice.explanation}
              </p>
            ) : (
              <p>
                {choice.source === 'manual'
                  ? 'Selección manual'
                  : reasons[choice.source] + ' · ' + rationale[choice.source]}
              </p>
            )}
            {pain}
            <div>
              La carga anterior no se copia.{' '}
              {preview.sets.some((s) => s.weight !== '')
                ? 'Carga por serie · ' +
                  preview.sets
                    .map((s) =>
                      s.weight === ''
                        ? '—'
                        : s.weight === 0
                          ? 'peso corporal'
                          : fmtN(s.weight) + ' ' + session.unit,
                    )
                    .join(' · ')
                : 'El nuevo ejercicio empieza sin carga indicada.'}
            </div>
            <div class="sub">
              {completed
                ? 'Se conservan las series hechas y sus notas. Las pendientes pasan al nuevo ejercicio.'
                : 'Se sustituyen las series pendientes.'}
              {!completed && (original.notes || original.cue)
                ? ' Se borrarán las notas e indicaciones de este ejercicio.'
                : ''}{' '}
              La rutina guardada se conserva.
            </div>
          </div>
        ) : (
          <div role="alert">Esta propuesta ya no está disponible.</div>
        )}
        {error && (
          <p role="alert" class="warn">
            {error}
          </p>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      title="Sustituir ejercicio"
      sub={original.name}
      onClose={onClose}
      foot={
        <button
          type="button"
          class="btn"
          disabled={!available.length}
          onClick={() => {
            wait.cancel();
            fail('');
            pick(true);
          }}
        >
          Elegir manualmente
        </button>
      }
    >
      <div class="replacement">
        <strong>¿Por qué quieres cambiarlo?</strong>
        <div class="replacement-reasons">
          {(Object.keys(reasons) as ReplacementReason[]).map((key) => (
            <button
              type="button"
              key={key}
              class="btn sm"
              aria-pressed={reason === key}
              onClick={() => {
                wait.cancel();
                fail('');
                chooseReason(key);
              }}
            >
              {reasons[key]}
            </button>
          ))}
        </div>
        {pain}
        {!available.length ? (
          <div role="status">
            No quedan ejercicios disponibles. Revisa tu material y la biblioteca.
          </div>
        ) : (
          reason &&
          (options.length ? (
            <>
              {canConsult && !share && (
                <div class="sub">
                  Gemini recibirá el ejercicio, tu nivel, el motivo y las alternativas. Tu historial
                  seguirá privado.
                </div>
              )}
              {canConsult &&
                (wait.running ? (
                  <div class="row" role="status">
                    Consultando a Gemini… {wait.seconds} s{' '}
                    <button type="button" class="btn sm quiet" onClick={wait.cancel}>
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button class="btn" type="button" onClick={() => void ask(reason)}>
                    <Icon name="sparkles" /> Consultar a Gemini
                  </button>
                ))}
              {error && (
                <div role="alert" class="warn">
                  {error}
                </div>
              )}
              <strong>Alternativas disponibles</strong>
              {options.slice(0, 3).map((ex) => (
                <button
                  key={ex.id}
                  class="btn replacement-option"
                  type="button"
                  onClick={() => {
                    wait.cancel();
                    fail('');
                    select({ id: ex.id, source: reason });
                  }}
                >
                  <span>
                    {ex.name}
                    <small class="sub">{describe(ex)}</small>
                  </span>
                  <Icon name="chev-r" />
                </button>
              ))}
            </>
          ) : (
            <div role="status">Sin alternativas para este motivo. Puedes elegir manualmente.</div>
          ))
        )}
      </div>
    </Modal>
  );
}
