import { isTimedEntry } from '@/domain/analytics';
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { go } from '@/app/router';
import { lastEntry } from '@/domain/analytics';
import { groupLabel } from '@/domain/data';
import { label as dateLabel } from '@/domain/dates';
import { fmtMmss, inputNum } from '@/domain/format';
import { num } from '@/domain/num';
import { suggestPlateMode } from '@/domain/plates';
import { remainingSec } from '@/domain/rest';
import { HOLD_SECONDS_MAX, progress, validSetReps } from '@/domain/session';
import { supersetPosition } from '@/domain/supersets';
import type { ActiveEntry, ActiveSession, ActiveSet, Unit } from '@/domain/types';
import {
  active,
  addRestSeconds,
  applyPlateWeight,
  editSet,
  rest,
  restSeconds,
  setRpe,
  skipVisibleRest,
  subRestSeconds,
  toggleSetAt,
} from '@/state/session';
import { equipment, exercises, sessions as history, settings, setSettingsPath } from '@/state/store';

import { ExerciseGuidePreview } from './ExerciseGuidePreview';
import { Icon } from './Icon';
import { HoldTimer } from './HoldTimer';
import { timedBasis } from './hold-clock';
import { Modal } from './Modal';
import { PlatesModal } from './PlatesModal';
import { LivePair } from './LivePair';
import { keepManualRestFocus } from './rest-controls-focus';
import { LiveCoach } from './LiveCoach';
import {
  canUndoFocusSet,
  markedForFocus,
  focusStepAfter,
  nextFocusStep,
  nudgeFocusReps,
  type FocusReceipt,
  type FocusStep,
} from './workout-focus';

import '../styles/workout-focus.css';

const FOCUS_FORM = 'focused-workout-series';

const fmtWeightStep = (value: number, unit: Unit): string => `${inputNum(value)} ${unit}`;

function FocusRest() {
  const state = rest.value;
  const seconds = restSeconds.value;
  if (!state.running) return null;
  const restProgress = state.total > 0 ? Math.max(0, Math.min(1, 1 - seconds / state.total)) : 0;
  return (
    <section class={`fw-rest${seconds === 0 ? ' is-complete' : ''}`} aria-label="Descanso">
      <span class="fw-rest-icon">
        <Icon name="timer" />
      </span>
      <div class="fw-rest-reading">
        <span aria-label={seconds ? 'Tiempo de descanso restante' : 'Descanso completado'}>
          <strong class="num">{fmtMmss(seconds)}</strong>
          <span class="fw-rest-caption">{seconds ? 'Descanso' : 'Completado'}</span>
        </span>
        {state.label ? <span class="fw-rest-label">{state.label}</span> : null}
      </div>
      <div class="fw-rest-actions">
        <button
          type="button"
          class="btn"
          disabled={!seconds}
          onClick={(event) => subRestSeconds(15, keepManualRestFocus(event))}
        >
          −15 s
        </button>
        <button type="button" class="btn" onClick={(event) => addRestSeconds(15, keepManualRestFocus(event))}>
          +15 s
        </button>
        <button
          type="button"
          class="btn quiet"
          onClick={(event) => {
            // Este control desaparecerá al cerrar el descanso. No perder el
            // foco ni invocar otra acción al usar el teclado o un lector.
            skipVisibleRest(keepManualRestFocus(event));
          }}
        >
          {seconds ? 'Saltar' : 'Seguir'}
        </button>
      </div>
      <div class="fw-rest-progress" role="progressbar" aria-label="Progreso del descanso" aria-valuenow={Math.round(restProgress * 100)} aria-valuemin={0} aria-valuemax={100}>
        <i style={{ width: `${restProgress * 100}%` }} />
      </div>
    </section>
  );
}

function FocusFooter({
  step,
  set,
  entry,
  unit,
}: {
  step: FocusStep;
  set: ActiveSet;
  entry: ActiveEntry;
  unit: Unit;
}) {
  const waiting = rest.value.running && restSeconds.value > 0;
  const registerButton = useRef<HTMLButtonElement>(null);
  const focusAfterSkip = useRef(false);
  useLayoutEffect(() => {
    if (!waiting && focusAfterSkip.current) {
      focusAfterSkip.current = false;
      registerButton.current?.focus();
    }
  }, [waiting]);
  const count = step.setIndex + 1;
  const timed = isTimedEntry(entry) || exercises.value.find((ex) => ex.id === entry.exId)?.tags?.includes('isometrico');
  // Keep the main action under the thumb; skip and mark are always separate taps.
  return (
    <div class="fw-footer">
      <div class="fw-footer-hint">
        <span>
          Serie {count} de {entry.sets.length}
        </span>
        <span>
          {inputNum(set.weight) !== '' ? `${inputNum(set.weight)} ${unit} · ` : ''}
          {inputNum(set.reps) || '—'} {timed ? 's' : 'reps'}
        </span>
      </div>
      {!waiting ? (
        <button
          key="register"
          ref={registerButton}
          class="btn primary lg block"
          type="submit"
          form={FOCUS_FORM}
        >
          <Icon name="check" /> Registrar serie {count}
        </button>
      ) : (
        <button
          key="skip"
          type="button"
          class="btn lg block"
          onClick={(event) => {
            // The action switches synchronously when clearing rest. Do not let
            // the browser reuse this click to submit the new series button.
            event.preventDefault();
            skipVisibleRest(() => {
              focusAfterSkip.current = event.detail === 0;
            });
          }}
        >
          Saltar descanso
        </button>
      )}
    </div>
  );
}

function FocusEntry({
  sessionId,
  entry,
  step,
  unit,
  group,
  total,
  nextStepLabel,
  onDetails,
  onRegister,
}: {
  sessionId: string;
  entry: ActiveEntry;
  step: FocusStep;
  unit: Unit;
  group: ReturnType<typeof supersetPosition>;
  total: number;
  nextStepLabel: string | null;
  onDetails: () => void;
  onRegister: (step: FocusStep) => void;
}) {
  const [missingReps, setMissingReps] = useState(false);
  const [choice, setChoice] = useState<'notes' | 'plates' | null>(null);
  const weight = useRef<HTMLInputElement>(null);
  const reps = useRef<HTMLInputElement>(null);
  const rpeInput = useRef<HTMLInputElement>(null);
  const current = entry.sets[step.setIndex];
  const previous = step.setIndex > 0 ? entry.sets[step.setIndex - 1] : null;
  const last = lastEntry(history.value, entry.exId);
  const lastSet = last?.entry.sets.filter((set) => set.done).at(-1);
  const weightStep = unit === 'lb' ? 5 : 2.5;
  const exercise = exercises.value.find((item) => item.id === entry.exId);
  const timed = isTimedEntry(entry) || exercise?.tags?.includes('isometrico');
  const repsLabel = timed ? 's' : 'reps';
  const cue = entry.cue?.trim() || exercise?.tips?.trim() || '';
  const plateMode = suggestPlateMode(exercise ?? { name: entry.name }, {
    saved: settings.value.plateModes[entry.exId],
    hasAdjustableDumbbells: equipment.value.mancuernas_ajustables === true,
    hasBarbell: equipment.value.barra_olimpica === true,
  });
  const showRpe = settings.value.showRpe;
  const completed = entry.sets.filter(markedForFocus).length;
  // Keep at most one neighbor each side. All other series remain in Ver rutina.
  const from = Math.max(0, step.setIndex - 1);
  const to = Math.min(entry.sets.length, step.setIndex + 2);
  const label = (field: 'weight' | 'reps') => (field === 'weight' ? 'Peso' : timed ? 'Segundos' : 'Repeticiones');

  function readLive(): ActiveSet | undefined {
    const session = active.peek();
    if (session?.id !== sessionId || session.entries[step.entryIndex]?.exId !== entry.exId) return;
    const selected = nextFocusStep(session.entries);
    if (selected?.entryIndex !== step.entryIndex || selected.setIndex !== step.setIndex) return;
    return session.entries[step.entryIndex].sets[step.setIndex];
  }

  function writeIfChanged(field: 'weight' | 'reps', input: HTMLInputElement | null): void {
    const live = readLive();
    if (!live || !input || markedForFocus(live)) return;
    const value = input.value === '' ? '' : num(input.value);
    if (live[field] !== value) editSet(step.entryIndex, step.setIndex, field, value);
  }

  function writeRpeIfChanged(input: HTMLInputElement | null): void {
    const live = readLive();
    if (!live || !input) return;
    const value = input.value === '' ? '' : num(input.value);
    if ((live.rpe ?? '') !== value) setRpe(step.entryIndex, step.setIndex, value);
  }

  function mark(event: SubmitEvent): void {
    event.preventDefault();
    if (remainingSec(rest.peek(), Date.now()) > 0) return;
    const live = readLive();
    if (!live || markedForFocus(live)) return;
    // On Enter the edited value may not yet have fired change.
    writeIfChanged('weight', weight.current);
    writeIfChanged('reps', reps.current);
    if (!validSetReps(readLive()?.reps)) {
      setMissingReps(true);
      reps.current?.focus();
      return;
    }
    setMissingReps(false);
    writeRpeIfChanged(rpeInput.current);
    onRegister(step);
  }

  return (
    <>
      <section class="card fw-entry" aria-labelledby="focus-exercise">
        <div class="fw-entry-top">
          <span class="fw-active-tag" aria-live="polite">
            Ahora{group ? ` · Superserie ${group.letter} · ${group.position}/${group.size}` : ''}
          </span>
          <span>
            Ejercicio {step.entryIndex + 1} de {total}
          </span>
        </div>
        <div class="fw-exercise-heading">
          <div>
            <h2 id="focus-exercise" class="fw-step-heading" tabIndex={-1}>
              {entry.name}
            </h2>
            <p class="sub">
              {exercise ? `${groupLabel(exercise.group)} · ` : ''}
              {completed} de {entry.sets.length} series
            </p>
          </div>
          <ExerciseGuidePreview exerciseId={entry.exId} name={entry.name} cue={cue} />
        </div>
        {settings.value.showExerciseCue && cue ? <p class="fw-cue sub">{cue}</p> : null}
        {settings.value.showExerciseRest ? (
          <p class="fw-cue sub">
            <Icon name="timer" /> Descanso del ejercicio:{' '}
            {entry.restSec ?? settings.value.restDefault} s
          </p>
        ) : null}
        {group && <LivePair index={step.entryIndex} onPlates={() => setChoice('plates')} />}
        <form id={FOCUS_FORM} onSubmit={mark} noValidate>
          {timed ? (
            <>
              <HoldTimer
                sessionId={sessionId} entryIndex={step.entryIndex}
                seconds={current.reps}
                index={step.setIndex}
                target={String(current.target || `${entry.repMin}–${entry.repMax}`)}
              />
              {last && lastSet ? (
                <p class="fw-history">
                  Última sesión{last.session.date ? ` · ${dateLabel(last.session.date, 'medium')}` : ''} · {lastSet.weight ? `${inputNum(lastSet.weight)} ${last.session.unit} × ` : ''}
                  {inputNum(lastSet.reps)} s
                </p>
              ) : null}
              {entry.basis && (
                <details class="fw-timed-details">
                  <summary>Ver recomendación</summary>
                  <p class="fw-coach">{timedBasis(entry.basis)}</p>
                </details>
              )}
            </>
          ) : (
            <>
              <div class="fw-set-context" aria-live="polite">
                <div><span>Serie actual</span><strong>{inputNum(current.weight) || '—'} {unit} · {inputNum(current.reps) || '—'} {repsLabel}</strong></div>
                <div><span>Anterior</span><strong>{previous ? `${inputNum(previous.weight) || '—'} ${unit} · ${inputNum(previous.reps) || '—'} ${repsLabel}` : 'Primera serie'}</strong></div>
                <div><span>Objetivo</span><strong>{current.target ? `${current.target} ${repsLabel}` : `${entry.repMin}–${entry.repMax} ${repsLabel}`}</strong></div>
              </div>
              {last && lastSet ? <p class="fw-history">Última vez · {last.session.date} · {inputNum(lastSet.weight) || '—'} {last.session.unit} × {inputNum(lastSet.reps) || '—'} {repsLabel}</p> : null}
              {entry.basis ? <p class="fw-coach"><Icon name="sparkles" />{entry.basis}</p> : null}
            </>
          )}
          <div class="fw-set-row fw-set-head" aria-hidden="true">
            <span>#</span>
            <span>Peso ({unit})</span>
            <span>{repsLabel === 's' ? 'Seg.' : 'Reps'}</span>
            <span>Estado</span>
          </div>
          {entry.sets.slice(from, to).map((set, offset) => {
            const index = from + offset;
            const selected = index === step.setIndex;
            const done = markedForFocus(set);
            return (
              <div class={`fw-set-row${selected ? ' selected' : ''}`} key={index}>
                <span>{index + 1}</span>
                {selected ? (
                  (['weight', 'reps'] as const).map((field) => (
                    <input
                      key={field}
                      ref={field === 'weight' ? weight : reps}
                      type="number"
                      class="input num"
                      inputmode={field === 'weight' ? 'decimal' : 'numeric'}
                      min={field === 'weight' ? 0 : 1}
                      max={field === 'weight' ? 999 : timed ? HOLD_SECONDS_MAX : 99}
                      step={field === 'weight' ? 'any' : 1}
                      value={inputNum(set[field])}
                      aria-label={`${label(field)} de la serie ${index + 1}`}
                      aria-invalid={field === 'reps' && missingReps ? 'true' : undefined}
                      aria-describedby={
                        field === 'reps' && missingReps ? 'focus-reps-error' : undefined
                      }
                      onChange={(event) => {
                        writeIfChanged(field, event.currentTarget);
                        if (field === 'reps' && missingReps && validSetReps(readLive()?.reps)) {
                          setMissingReps(false);
                        }
                      }}
                    />
                  ))
                ) : (
                  <>
                    <span class="num">{inputNum(set.weight) || '—'}</span>
                    <span class="num">{inputNum(set.reps) || '—'}</span>
                  </>
                )}
                <span class={done ? 'ok' : selected ? 'accent' : 'muted'}>
                  {selected ? 'Ahora' : done ? '✓ Hecha' : 'Pendiente'}
                </span>
              </div>
            );
          })}
          <div class="fw-rep-shortcuts" role="group" aria-label={timed ? 'Ajustar segundos sin teclado' : 'Ajustar repeticiones sin teclado'}>
            <span>Ajustar {timed ? 'segundos' : 'reps'}</span>
            {([-1, 1] as const).map((delta) => (
              <button
                key={delta}
                type="button"
                class="btn"
                disabled={nudgeFocusReps(current.reps, delta, timed) === null}
                aria-label={`${delta === 1 ? 'Sumar' : 'Restar'} ${timed ? 'un segundo' : 'una repetición'}`}
                onClick={() => {
                  const live = readLive();
                  if (!live) return;
                  const next = nudgeFocusReps(live.reps, delta, timed);
                  if (next === null) return;
                  editSet(step.entryIndex, step.setIndex, 'reps', next);
                  setMissingReps(false);
                }}
              >
                {delta === 1 ? '+1' : '−1'}
              </button>
            ))}
          </div>
          {(!timed || current.weight !== '') && (
            <div class="fw-rep-shortcuts fw-weight-shortcuts" role="group" aria-label="Ajustar peso sin teclado">
              <span>Peso · {fmtWeightStep(weightStep, unit)}</span>
              {([-weightStep, weightStep] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  class="btn"
                  aria-label={`${delta > 0 ? 'Sumar' : 'Restar'} ${fmtWeightStep(weightStep, unit)}`}
                  onClick={() => {
                    const live = readLive();
                    if (!live) return;
                    editSet(step.entryIndex, step.setIndex, 'weight', Math.max(0, Math.round(((num(live.weight) || 0) + delta) * 100) / 100));
                  }}
                >
                  {delta > 0 ? '+' : '−'}{fmtWeightStep(weightStep, unit)}
                </button>
              ))}
            </div>
          )}
          {missingReps ? (
            <div id="focus-reps-error" class="tiny warn fw-cue" role="alert">
              Escribe al menos {timed ? 'un segundo' : 'una repetición'} para registrar la serie.
            </div>
          ) : null}
          {showRpe ? (
            <label class="fw-rpe">
              <span>RPE (esfuerzo de 1 a 10)</span>
              <input
                class="input num"
                type="number"
                inputmode="decimal"
                min="1"
                max="10"
                step=".5"
                ref={rpeInput}
                value={inputNum(current.rpe)}
                placeholder="—"
                onChange={(event) => writeRpeIfChanged(event.currentTarget)}
              />
            </label>
          ) : null}
        </form>
        <LiveCoach index={step.entryIndex} />
        <div class="fw-entry-actions">
          <button type="button" onClick={() => setChoice('notes')}>
            <Icon name="pencil" /> Consejo y notas
          </button>
          {plateMode !== 'none' ? (
            <button type="button" onClick={() => setChoice('plates')}>
              <Icon name="plate" /> Discos
            </button>
          ) : null}
        </div>
      </section>
      <div class="card fw-next">
        <div>
          <span class="tiny muted">Después de esta serie</span>
          <strong>{nextStepLabel ?? 'Finalizar sesión'}</strong>
        </div>
        <button type="button" class="btn quiet" onClick={onDetails}>
          Ver rutina <Icon name="chev-r" />
        </button>
      </div>
      {choice === 'notes' ? (
        <Modal
          title="Consejo y notas"
          sub={entry.name}
          onClose={() => setChoice(null)}
          foot={
            <button type="button" class="btn" onClick={onDetails}>
              Editar en la rutina
            </button>
          }
        >
          <p class="sub">{cue || 'No hay consejo guardado para este ejercicio.'}</p>
          {entry.notes.trim() ? <p>{entry.notes}</p> : null}
        </Modal>
      ) : null}
      {choice === 'plates' ? (
        <PlatesModal
          entry={entry}
          unit={unit}
          onClose={() => setChoice(null)}
          onUse={(weight) => {
            if (readLive()) applyPlateWeight(step.entryIndex, weight);
            setChoice(null);
          }}
        />
      ) : null}
    </>
  );
}

export function FocusedWorkout({
  session,
  message,
  onFinish,
  onReplace,
  onDetails,
  onAdd,
}: {
  session: ActiveSession;
  message: ComponentChildren;
  onFinish: () => void;
  onReplace: (index: number) => void;
  onDetails: (entryIndex: number | null) => void;
  onAdd: () => void;
}) {
  const [options, setOptions] = useState(false);
  const [receipt, setReceipt] = useState<FocusReceipt | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const lastFooterTap = useRef(-Infinity);
  const moveFocus = useRef(false);
  const undoable = canUndoFocusSet(session, receipt);
  const step = nextFocusStep(session.entries);
  const ei = step?.entryIndex;
  const si = step?.setIndex;
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    container.current?.querySelector<HTMLElement>('.fw-step-heading')?.focus();
  }, [receipt, ei, si]);
  const register = (target: FocusStep) => {
    toggleSetAt(target.entryIndex, target.setIndex, true);
    const saved = active.peek();
    if (!saved || saved.id !== session.id) return;
    const next = { ...target, session: saved };
    if (!canUndoFocusSet(saved, next)) return;
    moveFocus.current = keyboard.current;
    setReceipt(next);
  };
  const undo = () => {
    if (!receipt || !canUndoFocusSet(active.peek(), receipt)) return;
    moveFocus.current = keyboard.current;
    toggleSetAt(receipt.entryIndex, receipt.setIndex, false);
    setReceipt(null);
  };
  const stats = progress(session);
  const pct = Math.round(stats.pct * 100);
  const entry = step ? session.entries[step.entryIndex] : null;
  const upcoming = step ? focusStepAfter(session.entries, step) : null;
  const showDetails = () => onDetails(step?.entryIndex ?? null);
  const finishEarly = () => {
    if (
      stats.done &&
      stats.done < stats.total &&
      !window.confirm(
        `Quedan ${stats.total - stats.done} series sin registrar. ¿Guardar solo las completadas?`,
      )
    )
      return;
    setOptions(false);
    onFinish();
  };

  return (
    <div
      class="fw"
      ref={container}
      onKeyDownCapture={(event) => {
        keyboard.current = true;
        if (
          event.repeat &&
          (event.key === 'Enter' || event.key === ' ') &&
          event.target instanceof Element &&
          event.target.closest(`#${FOCUS_FORM}, .fw-footer, .fw-receipt`)
        ) {
          event.preventDefault();
        }
      }}
      onClickCapture={(event) => {
        if (
          event.detail === 0 ||
          !(event.target instanceof Element) ||
          !event.target.closest('.fw-footer button')
        )
          return;
        const now = performance.now();
        // A fast second tap must not trigger the *new* action at the same position.
        if (now - lastFooterTap.current < 350) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        lastFooterTap.current = now;
      }}
      onPointerDownCapture={() => {
        keyboard.current = false;
      }}
    >
      <header class="fw-nav">
        <button
          class="icon-btn"
          type="button"
          aria-label="Salir del enfoque sin cerrar la sesión"
          onClick={() => go('rutinas')}
        >
          <Icon name="chev-l" />
        </button>
        <span class="fw-brand">
          <Icon name="dumbbell" /> <b>Pulso</b>
          <span>Entreno en curso</span>
        </span>
        <button
          class="icon-btn"
          type="button"
          aria-label="Opciones de entrenamiento"
          aria-haspopup="dialog"
          onClick={() => setOptions(true)}
        >
          ···
        </button>
      </header>
      <section class="fw-summary" aria-labelledby="focus-workout-title" tabIndex={-1} data-rest-resume>
        <h1 id="focus-workout-title">{session.name || 'Entrenamiento'}</h1>
        <p class="sub">
          {session.entries.length} {session.entries.length === 1 ? 'ejercicio' : 'ejercicios'}
        </p>
        <div class="fw-progress-label">
          <span>
            <b>
              {stats.done} de {stats.total}
            </b>{' '}
            series
          </span>
          <span>{pct} %</span>
        </div>
        {stats.total > 0 ? (
          <div
            class="fw-progress"
            role="progressbar"
            aria-label="Series completadas"
            aria-valuenow={stats.done}
            aria-valuemax={stats.total}
          >
            <i style={{ width: `${stats.pct * 100}%` }} />
          </div>
        ) : null}
      </section>
      <FocusRest />
      <div class={undoable ? 'fw-receipt' : 'fw-receipt-empty'}>
        <span role="status" aria-atomic="true">
          {undoable && receipt ? (
            <>
              <strong>Serie {receipt.setIndex + 1} registrada</strong>
              <span>{session.entries[receipt.entryIndex].name} · {inputNum(session.entries[receipt.entryIndex].sets[receipt.setIndex]?.weight) || '—'} {session.unit} · {inputNum(session.entries[receipt.entryIndex].sets[receipt.setIndex]?.reps) || '—'} {isTimedEntry(session.entries[receipt.entryIndex]) ? 's' : 'reps'}</span>
            </>
          ) : null}
        </span>
        {undoable ? (
          <button type="button" class="btn quiet" onClick={undo}>
            Deshacer
          </button>
        ) : null}
      </div>
      {message}
      {entry && step ? (
        <>
          <FocusEntry
            key={`${session.id}:${step.entryIndex}:${entry.exId}:${step.setIndex}`}
            sessionId={session.id}
            entry={entry}
            step={step}
            unit={session.unit}
            group={supersetPosition(session.entries, step.entryIndex)}
            total={session.entries.length}
            nextStepLabel={
              upcoming
                ? `${session.entries[upcoming.entryIndex].name} · Serie ${upcoming.setIndex + 1}`
                : null
            }
            onDetails={showDetails}
            onRegister={register}
          />
          <FocusFooter
            step={step}
            set={entry.sets[step.setIndex]}
            entry={entry}
            unit={session.unit}
          />
        </>
      ) : (
        <>
          <section class="card fw-idle">
            <h2 class="fw-step-heading" tabIndex={-1}>
              {stats.done > 0 ? 'Todas las series registradas' : 'Añade tu primer ejercicio'}
            </h2>
            <button type="button" class="btn quiet" onClick={showDetails}>
              Ver rutina
            </button>
          </section>
          <div class="fw-footer">
            <button
              type="button"
              class="btn primary lg block"
              onClick={stats.done > 0 ? onFinish : onAdd}
            >
              <Icon name={stats.done > 0 ? 'check' : 'plus'} />{' '}
              {stats.done > 0 ? 'Finalizar sesión' : 'Añadir ejercicio'}
            </button>
          </div>
        </>
      )}
      {options ? (
        <Modal title="Opciones de entrenamiento" onClose={() => setOptions(false)}>
          <div class="col">
            {step && (
              <button type="button" class="btn" onClick={() => {
                setOptions(false);
                onReplace(step.entryIndex);
              }}>
                <Icon name="refresh" /> Sustituir ejercicio
              </button>
            )}
            <button type="button" class="btn" onClick={showDetails}>
              Ver y editar rutina
            </button>
            <button type="button" class="btn" onClick={() => go('ajustes', 'entreno')}>
              Ajustes de entreno
            </button>
            <button type="button" class="btn" onClick={() => {
              setSettingsPath('simpleWorkoutMode', false);
              setOptions(false);
            }}>
              Volver a la sesión completa
            </button>
            {stats.done ? (
              <button type="button" class="btn ghost" onClick={finishEarly}>
                Finalizar sesión
              </button>
            ) : null}
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
