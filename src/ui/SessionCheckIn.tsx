import { HOLD_SECONDS_MAX } from '@/domain/prescription';
import { useEffect, useState } from 'preact/hooks';

import { resolveExercise } from '@/domain/data';
import type { PlanItem, RoutineItem } from '@/domain/types';
import { fmtN } from '@/domain/format';
import { unitLabel } from '@/domain/units';
import { parseJSON } from '@/features/coach/parse';
import { promptHistory } from '@/state/chat';
import { resolveCoachItems, runCoachTask } from '@/state/coach';
import type { CoachResolvedItem } from '@/state/coach';
import { exercises, settings } from '@/state/store';

import { useCoachWait, WaitMeta } from './coach-wait';
import { LightWorkout } from './LightWorkout';
import { Icon } from './Icon';
import { checkInRoutineItems, sessionCheckInPrompt, type SessionCheckIn } from './session-checkin';

interface Props {
  title: string;
  allowLight: boolean;
  items: readonly PlanItem[];
  onAccept: (items: RoutineItem[]) => void;
}

function visibleBasis(value: unknown): string {
  const raw = (typeof value === 'string' ? value : '')
    .replace(/^(?:Gemini\s*[·:]\s*)+/iu, '')
    .trim();
  return raw.toLocaleLowerCase('es') === 'objetivo propuesto por gemini'
    ? 'Objetivo propuesto'
    : raw;
}

/** Opcional: abrir el formulario no manda datos; solo «Preparar propuesta» llama al coach. */
export function SessionCheckIn({ title, items, onAccept, allowLight }: Props) {
  const [open, setOpen] = useState(false);
  const [energy, setEnergy] = useState(3);
  const [sleepHours, setSleepHours] = useState(7);
  const [minutes, setMinutes] = useState(60);
  const [soreness, setSoreness] = useState('');
  const [draft, setDraft] = useState<CoachResolvedItem[] | null>(null);
  const [why, setWhy] = useState('');
  const [adjustments, setAdjustments] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [forceFresh, setForceFresh] = useState(false);
  const wait = useCoachWait();
  useEffect(() => () => wait.cancel(), [wait.cancel]);

  async function adapt(regenerate = false): Promise<void> {
    if (wait.running) return;
    const checkIn: SessionCheckIn = { energy, sleepHours, minutes, soreness };
    const signal = wait.start();
    setDraft(null);
    setWhy('');
    setAdjustments([]);
    setNotice('');
    try {
      const userText = sessionCheckInPrompt(checkIn, items, (id) =>
        resolveExercise(exercises.value, id)?.name ?? id, settings.value.units,
        (id) => id === 'plancha' || !!exercises.value.find(ex => ex.id === id)?.tags?.includes('isometrico'),
      );
      const outcome = await runCoachTask('suggest', {
        userText,
        history: promptHistory(),
        reuse: !(regenerate || forceFresh),
        signal,
        onSlow: wait.markSlow,
      });
      if (outcome.origin === 'local') {
        setNotice(
          outcome.fallback
            ? `Gemini no está disponible (${outcome.fallback.message}). El planificador local no puede adaptar esta sesión al check-in; puedes empezar directamente con el plan actual.`
            : 'Sin API key de Gemini. Puedes empezar directamente con el plan actual; no he enviado el check-in.',
        );
        return;
      }
      const raw = outcome.payload ?? parseJSON<unknown>(outcome.text);
      const source = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
      const entries = Array.isArray(source.exercises) ? source.exercises : source.items;
      const resolved = resolveCoachItems(entries, { gemini: true });
      if (!resolved.items.length) {
        setNotice('Gemini no devolvió una propuesta de sesión que se pueda leer. Puedes empezar con el plan actual.');
        return;
      }
      setDraft(resolved.items);
      setForceFresh(false);
      const rationale = Array.isArray(source.rationale) ? source.rationale.filter((line): line is string => typeof line === 'string') : [];
      setWhy(rationale.join('\n') || 'Gemini ajustó la sesión a partir del check-in y el entrenamiento de hoy.');
      setAdjustments(outcome.adjustments ?? []);
      setNotice([
        outcome.cached ? 'Propuesta recuperada de la caché de Gemini.' : 'Revisa la propuesta antes de empezar.',
        resolved.unresolved.length ? `${resolved.unresolved.length} ejercicios no disponibles se omitieron.` : '',
      ].filter(Boolean).join(' '));
    } catch (error) {
      setNotice(
        wait.cancelled()
          ? 'Solicitud cancelada. Puedes empezar directamente con el plan actual.'
          : error instanceof Error
            ? error.message
            : 'No se pudo preparar la propuesta.',
      );
    } finally {
      wait.end();
    }
  }

  function edit(index: number, field: 'sets' | 'repMin' | 'repMax', value: string): void {
    const number = Number(value);
    if (!Number.isFinite(number)) return;
    setDraft((current) =>
      current?.map((item, i) => {
        if (i !== index) return item;
        const timed = exercises.value.find(ex => ex.id === item.exId)?.tags?.includes('isometrico');
        const limit = field === 'sets' ? 12 : timed ? HOLD_SECONDS_MAX : 30;
        const next = { ...item, [field]: Math.max(1, Math.min(limit, Math.round(number))) };
        const count = next.sets ?? 3;
        const min = next.repMin ?? 8;
        const max = Math.max(min, next.repMax ?? min);
        const previous = item.recommendation?.sets ?? [];
        const targets = Array.from({ length: count }, (_, setIndex) =>
          Math.max(min, Math.min(max, previous[setIndex]?.reps ?? item.targetReps?.[setIndex] ?? Math.round((min + max) / 2))),
        );
        next.repMax = max;
        next.targetReps = targets;
        next.recommendation = {
          ...(item.recommendation ?? {}),
          sets: targets.map((reps, setIndex) => ({
            weight: previous[setIndex]?.weight ?? item.weight ?? null,
            reps,
          })),
        };
        return next;
      }) ?? null,
    );
  }

  function changeCheckIn<T>(setter: (value: T) => void, value: T): void {
    if (draft) setForceFresh(true);
    setDraft(null);
    setAdjustments([]);
    setWhy('');
    setNotice('');
    setter(value);
  }

  return (
    <section class="hy-checkin">
      <button type="button" class="hy-checkin-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="filter" /> Ajustar sesión
      </button>
      {open ? (
        <div class="col mt-s" style="gap:10px">
          {allowLight && <LightWorkout />}
          <div class="tiny muted">Gemini propondrá cambios temporales para «{title}». El plan guardado no se modifica. Abrir este formulario no envía nada.</div>
          <div class="grid c2">
            <label class="field"><span class="label">Energía (1–5)</span><input class="input num" aria-label="Energía" type="number" min="1" max="5" disabled={wait.running} value={energy} onInput={(e) => changeCheckIn(setEnergy, Math.max(1, Math.min(5, Number(e.currentTarget.value) || 1)))} /></label>
            <label class="field"><span class="label">Sueño (horas)</span><input class="input num" aria-label="Sueño en horas" type="number" min="0" max="24" step="0.5" disabled={wait.running} value={sleepHours} onInput={(e) => changeCheckIn(setSleepHours, Math.max(0, Math.min(24, Number(e.currentTarget.value) || 0)))} /></label>
            <label class="field"><span class="label">Tiempo (minutos)</span><input class="input num" aria-label="Tiempo disponible en minutos" type="number" min="5" max="360" step="5" disabled={wait.running} value={minutes} onInput={(e) => changeCheckIn(setMinutes, Math.max(5, Math.min(360, Number(e.currentTarget.value) || 5)))} /></label>
            <label class="field"><span class="label">Molestias</span><input class="input" aria-label="Molestias" type="text" maxLength={180} disabled={wait.running} placeholder="Ninguna" value={soreness} onInput={(e) => changeCheckIn(setSoreness, e.currentTarget.value)} /></label>
          </div>
          <div class="row wrap" style="gap:8px">
            <button type="button" class="btn primary" disabled={wait.running} onClick={() => void adapt(Boolean(draft))}>
              <Icon name="sparkles" /> {draft || forceFresh ? 'Regenerar propuesta' : 'Preparar propuesta'}
            </button>
            <WaitMeta wait={wait} />
          </div>
          {wait.running ? <button type="button" class="btn sm ghost" onClick={wait.cancel}>Cancelar</button> : null}
          {notice ? <div class="tiny muted" role="status">{notice}</div> : null}
          {adjustments.length ? <div class="rt-notice warn" role="status">{adjustments.join(' ')}</div> : null}
          {draft ? (
            <div class="card flush">
              <div class="list">
                {draft.map((item, index) => {
                  const ex = resolveExercise(exercises.value, item.exId);
                  const name = ex?.name ?? item.exId;
                  const timed = exercises.value.find(e => e.id === item.exId)?.tags?.includes('isometrico');
                  return <div class="list-item" key={`${item.exId}-${index}`}>
                    <div class="li-main"><div class="li-title">{name}</div>
                      <div class="tiny muted mt-s">
                        {(item.recommendation?.sets ?? Array.from({ length: item.sets ?? 3 }, (_, i) => ({ weight: item.weight ?? null, reps: item.targetReps?.[i] ?? Math.round(((item.repMin ?? 8) + (item.repMax ?? 12)) / 2) })))
                          .map((set) => `${set.weight === null ? 'sin carga' : `${fmtN(set.weight, 2)} ${unitLabel(settings.value.units)}`} × ${fmtN(set.reps)}${timed ? ' s' : ''}`)
                          .join(' · ')}
                      </div>
                      {item.basis ? <div class="tiny muted">{`Gemini · ${visibleBasis(item.basis)}`}</div> : null}
                      <div class="row wrap mt-s" style="gap:7px">
                        <label class="tiny">Series <input class="input num" aria-label={`${name}: series`} type="number" min="1" max="12" value={item.sets ?? 3} onInput={(e) => edit(index, 'sets', e.currentTarget.value)} /></label>
                        <label class="tiny">{timed ? 'Seg. mín.' : 'Reps mín.'} <input class="input num" aria-label={`${name}: ${timed ? 'segundos mínimos' : 'repeticiones mínimas'}`} type="number" min="1" max={timed ? HOLD_SECONDS_MAX : 30} value={item.repMin ?? 8} onInput={(e) => edit(index, 'repMin', e.currentTarget.value)} /></label>
                        <label class="tiny">{timed ? 'Seg. máx.' : 'Reps máx.'} <input class="input num" aria-label={`${name}: ${timed ? 'segundos máximos' : 'repeticiones máximas'}`} type="number" min="1" max={timed ? HOLD_SECONDS_MAX : 30} value={item.repMax ?? 12} onInput={(e) => edit(index, 'repMax', e.currentTarget.value)} /></label>
                      </div>
                    </div>
                  </div>;
                })}
              </div>
              <details class="hy-checkin-why mt-s"><summary>¿Por qué estos cambios?</summary><div class="tiny muted mt-s">{why}</div></details>
              <button type="button" class="btn primary block mt-s" onClick={() => {
                const checked = resolveCoachItems(
                  draft.map((item) => ({ ...item, basis: visibleBasis(item.basis) })),
                  { gemini: true },
                );
                if (!checked.items.length || checked.unresolved.length) {
                  setNotice('La propuesta cambió con tus ajustes o tu material. Genera otra para revisarla de nuevo.');
                  setDraft(null);
                  return;
                }
                onAccept(checkInRoutineItems(checked.items));
              }}><Icon name="play" /> Aceptar y empezar</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
