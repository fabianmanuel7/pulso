/**
 * Vista Rutinas: port de  y del `App.ui.routineEditor`
 * de  (antes los abría en modales; aquí cada pantalla es un
 * componente).
 *
 * Dos vistas en una, conmutadas por `editId`: el listado (tarjetas con Empezar,
 * Editar, Duplicar y Eliminar + la propuesta del coach) y el editor.
 *
 * Reglas que respeta:
 *
 * - **Todo lo que se guarda pasa por los setters del store** (`addRoutine`,
 *   `updateRoutine`, `removeRoutine`), que hacen lectura-modificación-escritura
 *   sobre `localStorage`: aquí NO se muta `routines.value` ni un clon suyo, porque
 *   antes puede estar escribiendo el mismo estado en otra pestaña.
 * - **Los datos salen de las signals** (`routines`, `exercises`, `sessions`,
 *   `settings`, `active`), no por props: el componente se repinta solo.
 * - Lo que es lógica con casos borde (la propuesta del coach llega como texto,
 *   la búsqueda tolera tildes) vive en `routines-helpers.ts`, con sus tests.
 */
import { HOLD_SECONDS_MAX } from '@/domain/prescription';
import { useEffect, useState } from 'preact/hooks';

import { go } from '@/app/router';
import type { AIExerciseProposal } from '@/domain/ai-exercise';
import {
  GOAL_REPS,
  GOAL_REST,
  TEMPLATES,
  goalLabel,
  groupLabel,
  isAvailable,
  resolveExercise,
} from '@/domain/data';
import { label as dateLabel, today } from '@/domain/dates';
import { fmtN, inputNum } from '@/domain/format';
import { matchExercise, unresolvedName } from '@/domain/match';
import { clamp, int } from '@/domain/num';
import { newEntry } from '@/domain/session';
import { findTemplate } from '@/domain/plan';
import { linkAt, newSupersetId, pruneSupersets, supersetPosition, unlinkAt } from '@/domain/supersets';
import { estimatedMinutes } from '@/domain/duration';
import { norm } from '@/domain/text';
import type { Exercise, RoutineItem } from '@/domain/types';
import { parseJSON } from '@/features/coach/parse';
import { promptHistory } from '@/state/chat';
import { applySuggestionAsRoutine, partitionUnresolved, runCoachTask } from '@/state/coach';
import { createExerciseFromAI } from '@/state/exercise-create';
import { addRoutineToSession, startFromRoutine } from '@/state/session';
import {
  active,
  addRoutine,
  equipment,
  exercises,
  findRoutine,
  removeRoutine,
  routines,
  schedule,
  sessions,
  setDay,
  settings,
  updateRoutine,
} from '@/state/store';
import type { Routine } from '@/state/store';
import { HelpBtn } from './HelpModal';
import { ExerciseGuidePreview } from './ExerciseGuidePreview';
import { useCoachWait, WaitMeta } from './coach-wait';
import { Icon } from './Icon';
import { InfoCard, SectionHead, TextRow } from './kit';
import { Modal } from './Modal';
import {
  DEFAULT_ROTATE,
  ROTATE_OPTIONS,
  autoRoutineItems,
  bounded,
  generateAuto,
  lastUsed,
  matchExercises,
  nextFreeDay,
  routineSets,
  scheduleRoutinePatch,
  sourceBadge,
  templateSummary,
  takeRoutineEditDraft,
  toSuggestion,
  validScheduleIso,
  weightOrNull,
} from './routines-helpers';
import type { AutoProposal, RoutineSuggestion } from './routines-helpers';
import { editorKey, routineDrafts, type EditorFields, type EditorTarget } from './routine-drafts';
import { toast } from './toast';

import '../styles/routines.css';

/** Aviso de la vista (guardado, error, sesión ya en curso…) con acción opcional. */
interface Notice {
  kind: 'ok' | 'warn' | 'err';
  text: string;
  action?: { label: string; run: () => void };
}

function NoticeBox({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div class={`rt-notice ${notice.kind}`}>
      <Icon name={notice.kind === 'ok' ? 'check' : 'alert'} />
      <span class="grow">{notice.text}</span>
      {notice.action ? (
        <button type="button" class="btn sm okline" onClick={notice.action.run}>
          {notice.action.label}
        </button>
      ) : null}
      <button type="button" class="btn sm quiet" aria-label="Cerrar aviso" onClick={onClose}>
        <Icon name="x" />
      </button>
    </div>
  );
}

/** La propuesta del coach, ya normalizada, con su tabla y sus botones. */
function ProposalCard({
  proposal,
  proposalRaw,
  generatedLocally,
  unit,
  library,
  discarded,
  onApply,
  onRegenerate,
  onDiscard,
  onCreate,
  onDiscardExercise,
}: {
  proposal: RoutineSuggestion;
  proposalRaw: unknown;
  generatedLocally: boolean;
  unit: string;
  library: readonly Exercise[];
  discarded: readonly string[];
  onApply: () => void;
  onRegenerate: () => void;
  onDiscard: () => void;
  onCreate: (proposal: AIExerciseProposal) => void;
  onDiscardExercise: (name: string) => void;
}) {
  const isDiscarded = (name: string): boolean => discarded.includes(norm(name));
  /* Los nombres que el matcher no resolvió se parten con `partitionUnresolved`:
     los que SOLO faltan en la biblioteca se pueden crear con un clic; los que
     chocan con un ejercicio existente siguen siendo un aviso, como siempre. */
  const unresolved = proposal.exercises
    .filter((ex) => !ex.matched && !isDiscarded(ex.name))
    .map((ex) => unresolvedName(ex.name, matchExercise(ex.name, library)));
  const { creatable } = partitionUnresolved(unresolved, proposalRaw);
  /* El motivo se recalcula aquí con el MISMO matcher que usará «Aplicar»
     (`domain/match`): si el veto de atributos rechazó el nombre, el badge no
     puede decir «no está en tu biblioteca» si ahí está. */
  const reasonFor = (
    name: string,
    exId?: string,
  ): { label: string; reason: string } | null => {
    const found = library.find((exercise) => exercise.id === exId || norm(exercise.name) === norm(name));
    if (found && !found.allowed) {
      return { label: 'vetado en Ajustes', reason: 'Ejercicio vetado en Ajustes' };
    }
    if (found && !isAvailable(found, equipment.value)) {
      return { label: 'falta material', reason: 'No disponible: falta material actual' };
    }
    const match = matchExercise(name, library);
    return match.conflict
      ? { label: 'no encaja en tu biblioteca', reason: match.conflict }
      : match.ex
        ? null
        : { label: 'no está en tu biblioteca', reason: 'no está en tu biblioteca' };
  };
  const unmatched = proposal.exercises.filter(
    (ex) => !isDiscarded(ex.name) && reasonFor(ex.name, ex.exId) !== null,
  ).length;
  return (
    <section class="card rt-proposal">
      <div class="between">
        <div class="grow">
          <div class="h3 ellipsis">{proposal.title}</div>
          <div class="tiny muted">{proposal.focus || 'propuesta del coach para hoy'}</div>
        </div>
        <span class={generatedLocally ? 'badge' : 'badge a'}>{generatedLocally ? 'local' : 'IA'}</span>
      </div>

      {proposal.rationale.length ? (
        <ul class="rt-why">
          {proposal.rationale.map((line) => (
            <li>{line}</li>
          ))}
        </ul>
      ) : null}

      <div class="rt-table mt-s">
        <div class="rt-trow head">
          <span>Ejercicio</span>
          <span>Objetivo</span>
          <span>Descanso</span>
          <span>Peso</span>
        </div>
        {proposal.exercises.map((ex, i) => {
          const discardedExercise = isDiscarded(ex.name);
          const reason = discardedExercise ? null : reasonFor(ex.name, ex.exId);
          const pair = supersetPosition(proposal.exercises, i);
          return (
            <div class="rt-trow" key={`${ex.name}-${i}`}>
              <span class="rt-tname">
                {pair ? (
                  <span class="ss-badge">
                    SS {pair.letter} · {pair.position}/{pair.size}
                  </span>
                ) : null}
                <span class="ellipsis">{ex.name}</span>
                {reason ? (
                  <span class="badge danger" title={reason.reason}>
                    {reason.label}
                  </span>
                ) : null}
                {discardedExercise ? <span class="badge">Descartado</span> : null}
              </span>
              <span class="num">
                {ex.sets} × {ex.repMin}-{ex.repMax}{library.find(e => e.id === ex.exId)?.tags?.includes('isometrico') ? ' s' : ''}
              </span>
              <span class="num">{ex.rest} s</span>
              <span class="num">{ex.weight === null ? '—' : `${fmtN(ex.weight)} ${unit}`}</span>
            </div>
          );
        })}
      </div>

      {unmatched ? (
        <div class="tiny warn mt-s">
          {unmatched} {unmatched === 1 ? 'ejercicio no' : 'ejercicios no'} se aplicarán con la
          propuesta actual. Revisa el motivo o descártalos antes de guardar.
        </div>
      ) : null}

      {creatable.length ? (
        <div class="card tight mt-s">
          <div class="tiny">
            <b>Ejercicios nuevos por confirmar</b>
          </div>
          <div class="row wrap mt-s" style="gap:6px">
            {creatable.map((p) => (
              <span class="row" key={p.name} style="gap:6px">
                <button type="button" class="btn sm ghost" onClick={() => onCreate(p)}>
                  <Icon name="plus" />
                  Crear «{p.name}»
                </button>
                <button
                  type="button"
                  class="btn sm ghost"
                  aria-label={`Descartar ${p.name}`}
                  onClick={() => onDiscardExercise(p.name)}
                >
                  Descartar
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}

      <div class="row wrap rt-actions">
        <button type="button" class="btn primary" onClick={onApply}>
          <Icon name="check" />
          Aplicar
        </button>
        <button type="button" class="btn" onClick={onRegenerate}>
          <Icon name="refresh" />
          Regenerar
        </button>
        <button type="button" class="btn ghost" onClick={onDiscard}>
          Descartar
        </button>
      </div>
    </section>
  );
}

/**
 * Propuesta del generador local («Generar auto»): la misma tabla que la del
 * coach pero con badge «auto» y con el peso ya resuelto por `suggestWeight`.
 *
 * Se pinta ANTES de guardar: si no te convence la descartas y no queda nada en
 * el estado (igual que la propuesta de la IA, que tampoco se guarda sola).
 */
function AutoCard({
  proposal,
  unit,
  onSave,
  onDiscard,
}: {
  proposal: AutoProposal;
  unit: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  return (
    <section class="card rt-proposal">
      <div class="between">
        <div class="grow">
          <div class="h3 ellipsis">{proposal.name}</div>
          <div class="tiny muted">
            {proposal.focus || 'generada con tus plantillas, tu material y tu historial'}
          </div>
        </div>
        <span class="badge">auto</span>
      </div>

      <div class="rt-table mt-s">
        <div class="rt-trow head">
          <span>Ejercicio</span>
          <span>Objetivo</span>
          <span>Descanso</span>
          <span>Peso</span>
        </div>
        {proposal.items.map((item, i) => (
          <div class="rt-trow" key={`${item.exId}-${i}`}>
            <span class="rt-tname">
              <span class="ellipsis">{item.name}</span>
              <span class="tiny muted">
                {item.group}
                {item.basis ? ` · ${item.basis}` : ''}
              </span>
            </span>
            <span class="num">
              {item.sets} × {item.repMin}-{item.repMax}{exercises.value.find(e => e.id === item.exId)?.tags?.includes('isometrico') ? ' s' : ''}
            </span>
            <span class="num">{item.rest} s</span>
            <span class="num">{item.weight === null ? '—' : `${fmtN(item.weight)} ${unit}`}</span>
          </div>
        ))}
      </div>

      <div class="row wrap rt-actions">
        <button type="button" class="btn primary" onClick={onSave}>
          <Icon name="check" />
          Guardar
        </button>
        <button type="button" class="btn ghost" onClick={onDiscard}>
          Descartar
        </button>
      </div>
    </section>
  );
}

/**
 * Modal «Generar auto»: plantilla del catálogo + rotación. Todo local: no pide
 * clave ni toca la red, que es lo que  hacía `routines:generate`
 * (`views-routines.js:115`).
 */
function GenerateModal({
  onClose,
  onGenerate,
}: {
  onClose: () => void;
  onGenerate: (templateId: string, rotate: number) => void;
}) {
  const [templateId, setTemplateId] = useState(TEMPLATES[0]?.id ?? '');
  const [rotate, setRotate] = useState(String(DEFAULT_ROTATE));
  const tpl = findTemplate(templateId);
  const summary = tpl ? templateSummary(tpl) : null;

  return (
    <Modal
      title="Generar rutina automática"
      help="rutinas.generate"
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={!tpl}
            onClick={() => onGenerate(templateId, int(rotate, DEFAULT_ROTATE))}
          >
            <Icon name="wand" />
            Generar
          </button>
        </>
      }
    >
      <div class="help-field">
        <label class="field">
          <span class="label">Plantilla</span>
          <select
            class="select"
            value={templateId}
            onChange={(e) => setTemplateId(e.currentTarget.value)}
          >
            {TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} — {t.hint}
              </option>
            ))}
          </select>
          {summary ? (
            <span class="sub">
              {summary.count} ejercicios · {summary.groups}
            </span>
          ) : null}
        </label>
      </div>

      <div class="help-field mt-s">
        <label class="field">
          <span class="label">Evitar ejercicios de las últimas N sesiones</span>
          <select class="select" value={rotate} onChange={(e) => setRotate(e.currentTarget.value)}>
            {ROTATE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <HelpBtn id="rutinas.rotate" title="Evitar ejercicios de las últimas sesiones" />
      </div>

      <p class="tiny muted mt-s">
        Los compuestos van primero y series, repeticiones y descanso se ajustan a tu objetivo actual
        ({goalLabel(settings.value.goal)}). Solo se usan ejercicios permitidos que puedes hacer con
        tu material.
      </p>
    </Modal>
  );
}

/**
 * Modal «Agendar»: input de fecha con el próximo día libre del calendario ya
 * puesto (antes `App.ui.dayPicker`, que arrancaba en hoy y ofrecía 14 jornadas).
 * El día se escribe con `setDay`, el mismo setter del Calendario.
 */
function ScheduleModal({
  routine,
  defaultIso,
  onClose,
  onConfirm,
}: {
  routine: Routine;
  defaultIso: string;
  onClose: () => void;
  onConfirm: (iso: string) => void;
}) {
  const min = today();
  const [iso, setIso] = useState(defaultIso);
  const [error, setError] = useState('');

  function confirm(): void {
    if (!validScheduleIso(iso, min)) {
      setError('Elige un día desde hoy.');
      return;
    }
    onConfirm(iso);
  }

  return (
    <Modal
      title="Agendar rutina"
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" class="btn primary" onClick={confirm}>
            <Icon name="calendar" />
            Agendar
          </button>
        </>
      }
    >
      <div class="between">
        <div class="tiny muted grow ellipsis">{routine.name}</div>
        <HelpBtn id="rutinas.schedule" title="Agendar rutina" />
      </div>
      <label class="field mt-s">
        <span class="label">Día</span>
        <input
          class="input rt-date"
          type="date"
          min={min}
          value={iso}
          onInput={(e) => {
            setIso(e.currentTarget.value);
            setError('');
          }}
        />
        <span class="sub">
          {validScheduleIso(iso, min)
            ? `Se planificará el ${dateLabel(iso, 'long')}`
            : 'Formato de fecha no válido'}
        </span>
      </label>
      <p class="tiny muted mt-s">
        Si el día ya tenía algo planificado se sustituye por esta rutina; lo demás del día (sesión
        registrada, notas) no se toca.
      </p>
      {error ? (
        <div class="rt-notice err mt-s">
          <Icon name="alert" />
          <span class="grow">{error}</span>
        </div>
      ) : null}
    </Modal>
  );
}

/**
 * Editor de una rutina (crear si `routineId` es `null`). Los campos viven en el
 * estado local y se persisten AL GUARDAR, con `addRoutine`/`updateRoutine` — lo
 * mismo que hacía el modal  en su botón «Guardar rutina».
 */
function RoutineEditor({ profileId, target, onDone }: {
  profileId: string;
  target: EditorTarget;
  onDone: (notice: Notice | null) => void;
}) {
  const draft = target.kind === 'day' ? target.draft : null;
  const routine = findRoutine(target.kind === 'routine' ? target.id : null);
  const library = exercises.value;
  const unit = settings.value.units;

  const [fields, setFields] = useState<EditorFields>(() => routineDrafts.read(profileId, target) ?? {
    name: draft?.name ?? routine?.name ?? '',
    focus: draft?.focus ?? (typeof routine?.focus === 'string' ? routine.focus : ''),
    notes: typeof routine?.notes === 'string' ? routine.notes : '',
    items: (draft?.items ?? routine?.items ?? []).map((item) => ({ ...item })),
  });
  const { name, focus, notes, items } = fields;
  const updateDraft = (next: Partial<EditorFields>): void => {
    const merged = { ...(routineDrafts.read(profileId, target) ?? fields), ...next };
    routineDrafts.write(profileId, target, merged);
    setFields(merged);
  };
  const setName = (value: string) => updateDraft({ name: value });
  const setFocus = (value: string) => updateDraft({ focus: value });
  const setNotes = (value: string) => updateDraft({ notes: value });
  const setItems = (value: RoutineItem[]) => updateDraft({ items: value });
  const [expandedItems, setExpandedItems] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const matches = matchExercises(
    query,
    library,
    items.map((item) => item.exId),
  );
  const byId = new Map(library.map((ex) => [ex.id, ex] as const));

  function patch(index: number, next: Partial<RoutineItem>): void {
    setItems(items.map((item, i) => (i === index ? { ...item, ...next } : item)));
  }

  function move(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const a = next[index];
    const b = next[target];
    if (!a || !b) return;
    next[index] = b;
    next[target] = a;
    setItems(pruneSupersets(next));
  }

  /**
   * Emparejar/separar el ejercicio con el de al lado. El par es solo el id
   * compartido (`domain/supersets`): separar lo limpia en los dos y emparejar
   * exige que ninguno esté ya en otro par (no se anidan).
   */
  function togglePair(index: number): void {
    if (supersetPosition(items, index)) {
      setItems(unlinkAt(items, index));
      setError('');
      return;
    }
    const linked = linkAt(items, index, newSupersetId());
    if (!linked) {
      setError('Para emparejar, separa antes la superserie del ejercicio de al lado.');
      return;
    }
    setError('');
    setItems(linked);
  }

  function addItem(ex: Exercise): void {
    const goal = settings.value.goal;
    const reps = ex.tags.includes('isometrico')
      ? [ex.repMin, ex.repMax]
      : (GOAL_REPS[goal] ?? [8, 12]);
    setItems([
      ...items,
      {
        exId: ex.id,
        sets: clamp(int(ex.sets, 3), 1, 12),
        repMin: int(reps[0], 8),
        repMax: int(reps[1], 12),
        rest: int(GOAL_REST[goal], ex.rest),
        weight: null,
        notes: '',
      },
    ]);
    setQuery('');
    setError('');
  }

  function save(): void {
    if (!items.length) {
      setError('Añade al menos un ejercicio antes de guardar.');
      return;
    }
    const finalName = name.trim() || 'Rutina sin nombre';
    const patchData = {
      name: finalName,
      focus: focus.trim(),
      notes: notes.trim(),
      items: items.map((item) => ({ ...item })),
    };
    if (draft) {
      const day = schedule.value[draft.iso];
      if (day?.status === 'rest' || day?.type === 'descanso') {
        setError('Este día está marcado como descanso. Restáuralo desde el calendario antes de editarlo.');
        return;
      }
      setDay(draft.iso, {
        type: 'entreno',
        status: day?.status ?? 'planned',
        title: finalName,
        focus: focus.trim(),
        source: draft.source ?? 'manual',
        routineId: undefined,
        plan: items.map((item) => ({ ...item })),
        restorePlan: undefined,
      });
      onDone({ kind: 'ok', text: `Plan del ${dateLabel(draft.iso, 'medium')} actualizado` });
      return;
    }
    if (target.kind === 'routine') {
      const updated = updateRoutine(target.id, patchData);
      if (!updated) {
        setError('Esta rutina ya no existe (¿la eliminaste en otra pestaña?).');
        return;
      }
      onDone({ kind: 'ok', text: `Rutina actualizada: ${finalName}` });
      return;
    }
    const created = addRoutine({ ...patchData, source: 'manual' });
    onDone({ kind: 'ok', text: `Rutina creada: ${created.name}` });
  }

  function renderItem(item: RoutineItem, index: number) {
    const inLib = byId.get(item.exId) ?? null;
    /* el nombre se resuelve también contra el catálogo: una rutina puede traer
       ejercicios que ya no están en la biblioteca (import, semilla). */
    const ex = inLib ?? resolveExercise(library, item.exId);
    const missing = inLib ? !isAvailable(inLib, equipment.value) : false;
    const timed = inLib?.tags?.includes("isometrico");
    const pair = supersetPosition(items, index);
    const itemKey = `${item.exId}:${index}`;
    const expanded = expandedItems.includes(itemKey);
    return (
      <div class="card tight rt-item" key={`${item.exId}:${index}`}>
        <div class="rt-item-head">
          <div class="grow">
            <div class="rt-item-name-row">
              <div class="h3 ellipsis">{ex ? ex.name : item.exId}</div>
              {ex ? (
                <ExerciseGuidePreview
                  exerciseId={ex.id}
                  name={ex.name}
                  cue={inLib?.tips?.trim() ?? ''}
                  className="btn sm quiet rt-guide-trigger"
                />
              ) : null}
            </div>
            <div class="tiny muted">
              {ex ? `${groupLabel(ex.group)} · ${ex.type}` : 'fuera de la biblioteca'}
              {pair ? ` · SS ${pair.letter} (${pair.position}/${pair.size})` : ''}
            </div>
          </div>
        </div>

        <div class="rt-nums rt-core-nums">
          <label class="field">
            <span class="label">Series</span>
            <input
              class="input num"
              type="number"
              min="1"
              max="12"
              value={inputNum(item.sets ?? 3)}
              onChange={(e) => patch(index, { sets: bounded(e.currentTarget.value, 1, 12, 3) })}
            />
          </label>
          <label class="field">
            <span class="label">{timed ? 'Seg. mín.' : 'Rep min'}</span>
            <input
              class="input num"
              type="number"
              min="1"
              max={timed ? HOLD_SECONDS_MAX : 50}
              value={inputNum(item.repMin ?? 8)}
              onChange={(e) => patch(index, { repMin: bounded(e.currentTarget.value, 1, timed ? HOLD_SECONDS_MAX : 50, 8) })}
            />
          </label>
          <label class="field">
            <span class="label">{timed ? 'Seg. máx.' : 'Rep max'}</span>
            <input
              class="input num"
              type="number"
              min="1"
              max={timed ? HOLD_SECONDS_MAX : 50}
              value={inputNum(item.repMax ?? 12)}
              onChange={(e) => patch(index, { repMax: bounded(e.currentTarget.value, 1, timed ? HOLD_SECONDS_MAX : 50, 12) })}
            />
          </label>
        </div>

        <button
          type="button"
          class="btn sm ghost rt-more-toggle"
          aria-expanded={expanded}
          onClick={() => setExpandedItems((current) => expanded ? current.filter((key) => key !== itemKey) : [...current, itemKey])}
        >
          {expanded ? 'Menos opciones' : 'Más opciones'} <Icon name={expanded ? 'chev-u' : 'chev-d'} />
        </button>

        {expanded ? <div class="rt-more-options">
        <div class="rt-nums rt-two">
          <label class="field">
            <span class="label">Descanso (s)</span>
            <input
              class="input num"
              type="number"
              min="0"
              max="600"
              step="15"
              value={inputNum(item.rest ?? 90)}
              onChange={(e) => patch(index, { rest: bounded(e.currentTarget.value, 0, 600, 90) })}
            />
          </label>
          <label class="field">
            <span class="label">Peso base ({unit})</span>
            <input
              class="input num"
              type="number"
              min="0"
              step="0.5"
              placeholder="sin peso"
              value={inputNum(item.weight)}
              onChange={(e) => patch(index, { weight: weightOrNull(e.currentTarget.value) })}
            />
          </label>
          <label class="field">
            <span class="label">Notas</span>
            <input
              class="input"
              type="text"
              placeholder="superserie, técnica…"
              value={item.notes ?? ''}
              onChange={(e) => patch(index, { notes: e.currentTarget.value })}
            />
          </label>
        </div>

        <div class="row wrap rt-item-actions">
          <button type="button" class={`btn sm ${pair ? 'quiet' : 'ghost'}`} disabled={!pair && index >= items.length - 1} onClick={() => togglePair(index)}>
            {pair ? `Separar SS ${pair.letter}` : 'Emparejar en superserie'}
          </button>
          <button type="button" class="btn sm ghost" disabled={index === 0} onClick={() => move(index, -1)}><Icon name="chev-u" /> Subir</button>
          <button type="button" class="btn sm ghost" disabled={index === items.length - 1} onClick={() => move(index, 1)}><Icon name="chev-d" /> Bajar</button>
          <button type="button" class="btn sm dangerline" onClick={() => setItems(pruneSupersets(items.filter((_, i) => i !== index)))}><Icon name="trash" /> Quitar</button>
        </div>
        </div> : null}

        {missing ? (
          <div class="tiny warn mt-s">Ahora mismo te falta material para este ejercicio.</div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <div class="rt-head">
        <button type="button" class="btn sm ghost" onClick={() => onDone(null)}>
          <Icon name="chev-l" />
          Volver
        </button>
        <div class="grow">
          <b>{draft ? 'Editar plan del día' : routine ? 'Editar rutina' : 'Nueva rutina'}</b>
          <div class="tiny muted">
            {items.length} {items.length === 1 ? 'ejercicio' : 'ejercicios'}
            {draft ? ` · ${dateLabel(draft.iso, 'medium')}` : routine ? ` · origen ${sourceBadge(routine.source).label}` : ''}
          </div>
        </div>
      </div>

      <section class="card">
        <TextRow
          label="Nombre"
          hint="Cómo se llamará en la lista y en el calendario"
          placeholder="Ej. Torso A"
          live
          value={name}
          onChange={setName}
        />
        <div class="divider" />
        <TextRow
          label="Enfoque"
          hint="Grupos o intención de la rutina"
          placeholder="Pecho · hombro"
          live
          value={focus}
          help="rutinas.focus"
          onChange={setFocus}
        />
        {!draft ? <>
        <div class="divider" />
        <label class="field">
          <span class="label">Notas</span>
          <textarea
            class="input rt-notes"
            rows={3}
            placeholder="indicaciones, progresión…"
            value={notes}
            onInput={(e) => setNotes(e.currentTarget.value)}
          />
        </label>
        </> : null}
      </section>

      <section class="card mt">
        <div class="rt-search-head">
          <span class="label">Ejercicios ({items.length})</span>
          <span class="tiny muted">por defecto se copian series y descansos del ejercicio</span>
        </div>
        <label class="field">
          <span class="label">Añadir</span>
          <input
            class="input"
            type="search"
            placeholder="Busca por nombre o grupo: «press», «pecho»…"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
        <div class="rt-results">
          {matches.length ? (
            matches.map((ex) => (
              <div class="rt-result" key={ex.id}>
                <button
                  type="button"
                  class="rt-result-add"
                  aria-label={`Añadir ${ex.name} a la rutina`}
                  onClick={() => addItem(ex)}
                >
                  <Icon name="plus" />
                  <span class="grow">
                    <span class="rt-result-name ellipsis">{ex.name}</span>
                    <span class="tiny muted">
                      {groupLabel(ex.group)} · {ex.sets} × {ex.repMin}-{ex.repMax}{ex.tags?.includes('isometrico') ? ' s' : ''}
                    </span>
                  </span>
                  {!ex.allowed ? <span class="badge danger">off</span> : null}
                  {!isAvailable(ex, equipment.value) ? (
                    <span class="badge warn">sin equipo</span>
                  ) : null}
                </button>
                <ExerciseGuidePreview
                  exerciseId={ex.id}
                  name={ex.name}
                  cue={ex.tips?.trim() ?? ''}
                  className="btn sm quiet rt-guide-trigger"
                />
              </div>
            ))
          ) : (
            <div class="tiny muted">
              Ningún ejercicio coincide con «{query}». Prueba con otra palabra o con el grupo
              muscular.
            </div>
          )}
        </div>

        <div class="col mt-s" style="gap:9px">
          {items.length ? (
            items.map(renderItem)
          ) : (
            <div class="empty">
              <Icon name="list" />
              <div>Aún sin ejercicios</div>
              <div class="tiny">Busca arriba y toca uno para añadirlo</div>
            </div>
          )}
        </div>
      </section>

      {error ? (
        <div class="rt-notice err mt-s">
          <Icon name="alert" />
          <span class="grow">{error}</span>
        </div>
      ) : null}

      <div class="row wrap rt-actions rt-save-bar">
        <button type="button" class="btn primary" onClick={save}>
          <Icon name="check" />
          {draft ? 'Guardar plan del día' : 'Guardar rutina'}
        </button>
        <button type="button" class="btn ghost" onClick={() => onDone(null)}>
          Cancelar
        </button>
      </div>

      <InfoCard>
        Los cambios se guardan al pulsar <b>{draft ? 'Guardar plan del día' : 'Guardar rutina'}</b>. El peso base queda fijo en la
        rutina; si lo dejas vacío, la sesión propone el peso según tu historial.
      </InfoCard>
    </>
  );
}

/** La pestaña Rutinas: listado + generar (local o con IA) + agendar + editor. */
export function RoutinesView({ profileId }: { profileId: string }) {
  const list = routines.value;
  const [search, setSearch] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const library = exercises.value;
  const equip = equipment.value;
  const unit = settings.value.units;

  const [editor, setEditor] = useState(() => routineDrafts.current(profileId));
  function openEditor(target: EditorTarget): void {
    routineDrafts.select(profileId, target);
    setEditor(target);
  }
  function setEditId(id: string | null): void {
    openEditor(id === null ? { kind: 'new' } : { kind: 'routine', id });
  }
  const [detailsId,setDetailsId] = useState<string | null>(null);
  const [menuId,setMenuId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /* espera del coach: segundos, aviso de lentitud y Cancelar */
  const wait = useCoachWait();
  const [proposal, setProposal] = useState<RoutineSuggestion | null>(null);
  const [proposalLocal, setProposalLocal] = useState(false);
  /* JSON crudo de la propuesta: con él se reevalúan los nombres al crear un
     ejercicio nuevo (para que pase a verde sin volver a pedir la propuesta). */
  const [proposalRaw, setProposalRaw] = useState<unknown>(null);
  const [proposalDiscarded, setProposalDiscarded] = useState<string[]>([]);
  const [proposalAdjustments, setProposalAdjustments] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  /* generación local (sin API key): modal de plantillas + propuesta sin guardar */
  const [genOpen, setGenOpen] = useState(false);
  const [auto, setAuto] = useState<AutoProposal | null>(null);
  /* modal «Agendar» (fecha) */
  const [scheduleId, setScheduleId] = useState<string | null>(null);
  const [scheduleIso, setScheduleIso] = useState('');

  /* El calendario entrega un borrador aislado para editar ese día. */
  useEffect(() => {
    const draft = takeRoutineEditDraft(profileId);
    if (draft) openEditor({ kind: 'day', draft });
  }, [profileId]);

  const byId = new Map(library.map((ex) => [ex.id, ex] as const));

  if (editor) {
    return (
      <RoutineEditor
        key={editorKey(editor)}
        profileId={profileId}
        target={editor}
        onDone={(next) => {
          routineDrafts.close(profileId, editor);
          setEditor(null);
          setNotice(next);
        }}
      />
    );
  }

  /** Pide una rutina al coach o, sin API key, al planificador del dispositivo. */
  async function suggest(regenerate = false): Promise<void> {
    if (wait.running) return;
    const signal = wait.start();
    setProposal(null);
    setProposalLocal(false);
    setProposalRaw(null);
    setProposalDiscarded([]);
    setProposalAdjustments([]);
    try {
      /* transcript del chat como `contents`: la propuesta se apoya en lo que el
         usuario pidió y pegó antes (P1), igual que en Hoy y en el coach */
      const outcome = await runCoachTask('suggest', {
        history: promptHistory(),
        reuse: !regenerate,
        signal,
        onSlow: wait.markSlow,
      });
      /* `payload` viene ya parseado del coach; el texto es la red de seguridad
         (por si el modelo devolvió el JSON dentro de una cercilla). Guardamos
         el crudo para poder reevaluar los nombres al crear ejercicios nuevos. */
      const raw = outcome.payload ?? parseJSON<unknown>(outcome.text);
      setProposalRaw(raw);
      setProposalAdjustments(outcome.adjustments ?? []);
      const parsed = toSuggestion(raw, library);
      if (!parsed) {
        setNotice({
          kind: 'err',
          text: 'El coach no devolvió una rutina legible. Inténtalo otra vez.',
        });
        return;
      }
      setProposal(parsed);
      setProposalLocal(outcome.origin === 'local');
      /* Si la llamada falló (cuota/red/clave), `runCoachTask` resuelve con el
         planificador LOCAL: la propuesta sirve, pero no se puede pintar como
         si la hubiera escrito la IA (mismo aviso que Hoy y Calendario). */
      setNotice(
        outcome.origin === 'local'
          ? {
              kind: 'warn',
              text: outcome.fallback
                ? `Gemini no está disponible (${outcome.fallback.message}). Propuesta generada en tu dispositivo.`
                : 'Sin API key de Gemini: propuesta generada en tu dispositivo.',
            }
          : null,
      );
    } catch (err) {
      setNotice(
        wait.cancelled()
          ? { kind: 'warn', text: 'Cancelado: dejé de esperar la propuesta de la IA.' }
          : {
              kind: 'err',
              text: err instanceof Error ? err.message : 'No se pudo contactar con el coach.',
            },
      );
    } finally {
      wait.end();
    }
  }

  /** Crea un ejercicio nuevo de la propuesta y la reevalúa contra la biblioteca. */
  function createNewExercise(p: AIExerciseProposal): void {
    const result = createExerciseFromAI(p);
    if (!result.ok) {
      toast(result.error, { kind: 'warn' });
      return;
    }
    toast(`Ejercicio creado: «${result.exercise.name}»`, { kind: 'ok' });
    setProposal(toSuggestion(proposalRaw, exercises.value));
  }

  function applyProposal(): void {
    if (!proposal) return;
    /* `proposal` is a whitelist of preview fields and cannot carry an update action. */
    const filtered = {
      ...proposal,
      exercises: proposal.exercises.filter((exercise) => !proposalDiscarded.includes(norm(exercise.name))),
    };
    const { routine: created, unresolved } = applySuggestionAsRoutine(filtered);
    if (!created) {
      const { creatable, warnings } = partitionUnresolved(unresolved, proposalRaw);
      setNotice({
        kind: 'err',
        text: creatable.length
          ? `La rutina aún no se guardó. Crea o descarta ${creatable.map((item) => `«${item.name}»`).join(', ')} y vuelve a pulsar Aplicar.`
          : warnings.length
            ? `No se guardó: ${warnings.map((item) => `«${item.name}»: ${item.reason}`).join('; ')}.`
          : 'No se pudo aplicar la propuesta: ningún ejercicio de la lista está en tu biblioteca.',
      });
      return;
    }
    setProposal(null);
    setNotice({
      kind: unresolved.length ? 'warn' : 'ok',
      text: unresolved.length
        ? `Rutina creada: ${created.name} · sin usar: ${unresolved.map((item) => `«${item.name}»: ${item.reason}`).join('; ')}`
        : `Rutina creada: ${created.name}`,
      action: { label: 'Ver rutina', run: () => setEditId(created.id) },
    });
  }

  function startRoutine(routine: Routine): void {
    /* Si ya hay sesión en curso NO se bloquea (criterio 3): se ofrecen las dos
       salidas posibles vía `Notice.action` — apilar la rutina a lo que llevas
       encima o ir a mirar la sesión. */
    if (active.value) {
      setNotice({
        kind: 'warn',
        text: `Ya hay una sesión en curso: puedes añadir «${routine.name}» a lo que llevas encima.`,
        action: {
          label: 'Añadir a la sesión',
          run: () => {
            const added = addRoutineToSession(routine.id);
            if (added === null) {
              setNotice({ kind: 'err', text: 'No se pudo añadir la rutina a la sesión.' });
              return;
            }
            setNotice(null);
            go('hoy');
          },
        },
      });
      return;
    }
    if (!startFromRoutine(routine.id)) {
      setNotice({ kind: 'err', text: 'No se pudo arrancar la sesión desde esta rutina.' });
      return;
    }
    setNotice(null);
    go('hoy');
  }

  function duplicate(routine: Routine): void {
    const created = addRoutine({
      name: `${routine.name} (copia)`,
      focus: typeof routine.focus === 'string' ? routine.focus : '',
      source: typeof routine.source === 'string' && routine.source ? routine.source : 'manual',
      notes: typeof routine.notes === 'string' ? routine.notes : '',
      items: routine.items.map((item) => ({ ...item })),
    });
    setNotice({
      kind: 'ok',
      text: `Rutina duplicada: ${created.name}`,
      action: { label: 'Editar', run: () => setEditId(created.id) },
    });
  }

  /**
   * Genera la propuesta local a partir de una plantilla. Nada de red ni de clave:
   * esto es lo que  hacía el modal `routines:generate` y en v2 era LA vía
   * de generación que había quedado sin llamador.
   */
  function runGenerate(templateId: string, rotate: number): void {
    setGenOpen(false);
    const draft = generateAuto(
      { settings: settings.value, exercises: library, equipment: equip, sessions: sessions.value, todayIso: today() },
      templateId,
      rotate,
    );
    if (!draft) {
      setNotice({
        kind: 'warn',
        text: 'No hay ejercicios disponibles con tu equipo para esa plantilla.',
      });
      return;
    }
    setNotice(null);
    setProposal(null);
    setAuto(draft);
  }

  /** Guarda la propuesta del generador en la biblioteca (`addRoutine`). */
  function saveAuto(): void {
    if (!auto) return;
    const created = addRoutine({
      name: auto.name,
      focus: auto.focus,
      notes: auto.notes,
      source: auto.source,
      items: autoRoutineItems(auto.items),
    });
    setAuto(null);
    setNotice({
      kind: 'ok',
      text: `Rutina creada: ${created.name}`,
      action: { label: 'Editar', run: () => setEditId(created.id) },
    });
  }

  /** Abre el picker de día con el próximo hueco del calendario ya puesto. */
  function openSchedule(routine: Routine): void {
    setScheduleId(routine.id);
    setScheduleIso(nextFreeDay(schedule.value, sessions.value, today()));
  }

  /** Escribe el día en el calendario y confirma en línea. */
  function confirmSchedule(iso: string): void {
    const routine = findRoutine(scheduleId);
    if (!routine) {
      setScheduleId(null);
      setNotice({ kind: 'err', text: 'Esta rutina ya no existe (¿la borraste en otra pestaña?).' });
      return;
    }
    setDay(iso, scheduleRoutinePatch(routine));
    setScheduleId(null);
    setNotice({
      kind: 'ok',
      text: `«${routine.name}» agendada el ${dateLabel(iso, 'medium')}`,
      action: { label: 'Ver calendario', run: () => go('calendario') },
    });
  }

  const term = norm(search);
  const visible = list.filter(routine => {
    const members = routine.items.map(item => byId.get(item.exId));
    if (availableOnly && (!members.length || !members.every(ex => ex && ex.allowed && isAvailable(ex, equip)))) return false;
    return !term || norm([routine.name, routine.focus, ...members.map(ex => ex?.name)].join(' ')).includes(term);
  });

  function renderCard(routine: Routine) {
    const resolved = routine.items.map((item) => byId.get(item.exId) ?? null);
    const missing = resolved.filter((ex) => ex && !isAvailable(ex, equip)).length;
    const blocked = resolved.filter((ex) => ex && !ex.allowed).length;
    const displayItems = routine.items.map((item) => {
      if (item.sets != null && item.repMin != null && item.repMax != null && item.rest != null)
        return item;
      const entry = newEntry({ ...item, library });
      return {
        ...item,
        sets: entry.sets.length,
        repMin: entry.repMin,
        repMax: entry.repMax,
        rest: entry.restSec ?? 90,
      };
    });
    const expanded = detailsId === routine.id;
    const used = lastUsed(sessions.value, routine.id);
    const badge = sourceBadge(routine.source);
    return (
      <article class="card rt-summary" key={routine.id}>
        <div class="row">
          <button
            type="button"
            class="grow rt-open"
            aria-expanded={expanded}
            onClick={() => setDetailsId(expanded ? null : routine.id)}
          >
            <strong>
              {routine.name} <Icon name={expanded ? 'chev-u' : 'chev-d'} />
            </strong>
            <span class="tiny muted">
              {routine.items.length} ejercicios · {routineSets(displayItems)} series · ≈{' '}
              {estimatedMinutes(displayItems, library, settings.value.restDefault)} min
            </span>
            {missing ? <span class="badge warn">{missing} sin equipo</span> : null}
            {blocked ? <span class="badge danger">{blocked} off</span> : null}
          </button>
          <button
            class="icon-btn"
            type="button"
            aria-label={`Opciones de ${routine.name}`}
            aria-haspopup="dialog"
            onClick={() => setMenuId(routine.id)}
          >
            •••
          </button>
        </div>
        {expanded && (
          <div class="rt-detail">
            {typeof routine.notes === 'string' && routine.notes && <p>{routine.notes}</p>}
            <div class="row">
              <span class={badge.cls}>{badge.label}</span>
              <HelpBtn id="rutinas.source" title="El sello de origen" />
              {routine.focus}
            </div>
            {displayItems.map((item, index) => {
              const ex = resolved[index] ?? resolveExercise(library, item.exId);
              const pair = supersetPosition(routine.items, index);
              return (
                <div key={index}>
                  <strong>
                    {pair && `SS ${pair.letter} · `}
                    {ex?.name ?? item.exId}
                  </strong>
                  <div class="tiny muted">
                    {item.sets} × {item.repMin}–{item.repMax}{' '}
                    {resolved[index]?.tags?.includes('isometrico') ? 's' : 'reps'}
                    {item.weight != null && ` · ${fmtN(item.weight)} ${unit}`} ·{' '}
                    {item.rest} s de descanso
                  </div>
                  {item.notes}
                </div>
              );
            })}
          </div>
        )}
        <div class="between">
          <span class="tiny muted">
            {used ? `Última vez · ${dateLabel(used.date, 'short')}` : 'Nunca usada'}
          </span>
          <button type="button" class="btn sm rt-start" onClick={() => startRoutine(routine)}>
            <Icon name="play" /> Empezar
          </button>
        </div>
        {menuId === routine.id && (
          <Modal title={routine.name} onClose={() => setMenuId(null)}>
            <div class="col">
              <button
                type="button"
                class="btn"
                onClick={() => {
                  setMenuId(null);
                  setEditId(routine.id);
                }}
              >
                <Icon name="pencil" />
                Editar
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => {
                  setMenuId(null);
                  openSchedule(routine);
                }}
              >
                <Icon name="calendar" />
                Agendar
              </button>
              <button
                type="button"
                class="btn"
                onClick={() => {
                  setMenuId(null);
                  duplicate(routine);
                }}
              >
                <Icon name="copy" />
                Duplicar
              </button>
              <button
                type="button"
                class="btn danger"
                onClick={() => {
                  setMenuId(null);
                  setConfirmId(routine.id);
                }}
              >
                <Icon name="trash" />
                Eliminar
              </button>
            </div>
          </Modal>
        )}
        {confirmId === routine.id ? (
          <div class="rt-confirm">
            <span class="tiny grow">
              ¿Eliminar <b>{routine.name}</b>? Las sesiones ya registradas no se borran.
            </span>
            <div class="row" style="gap:6px">
              <button
                type="button"
                class="btn sm danger"
                onClick={() => {
                  removeRoutine(routine.id);
                  setConfirmId(null);
                  setNotice({ kind: 'warn', text: `Rutina eliminada: ${routine.name}` });
                }}
              >
                Eliminar
              </button>
              <button type="button" class="btn sm ghost" onClick={() => setConfirmId(null)}>
                No
              </button>
            </div>
          </div>
        ) : null}
      </article>
    );
  }

  const scheduleRoutine = findRoutine(scheduleId);

  return (
    <>
      {list.length ? (
        <section class="rt-header">
          <div class="between rt-list-head">
            <div class="h3 help-h3">Mis rutinas <HelpBtn id="tab.rutinas" title="Mis rutinas" /></div>
            <button type="button" class="btn sm primary" onClick={() => setCreateOpen(true)}>
              <Icon name="plus" /> Nueva rutina
            </button>
          </div>
        </section>
      ) : null}

      {!list.length ? (
        <div class="col rt-top">
          <button
            type="button"
            class="btn lg primary block rt-btn"
            onClick={() => setCreateOpen(true)}
          >
            <Icon name="plus" />
            Nueva rutina
          </button>
        </div>
      ) : null}

      {notice ? <NoticeBox notice={notice} onClose={() => setNotice(null)} /> : null}

      {wait.running ? (
        <div class="card tight mt-s">
          <div class="row">
            <Icon name="sparkles" class="muted" />
            <div class="tiny muted grow">
              El coach está mirando tu historial y tu material para proponerte el entreno de hoy…
            </div>
            <WaitMeta wait={wait} />
          </div>
        </div>
      ) : null}

      {proposal ? (
        <div class="mt-s">
          {proposalAdjustments.length ? (
            <div class="rt-notice warn mb-s" role="status">{proposalAdjustments.join(' ')}</div>
          ) : null}
          <ProposalCard
            proposal={proposal}
            proposalRaw={proposalRaw}
            generatedLocally={proposalLocal}
            unit={unit}
            library={library}
            discarded={proposalDiscarded}
            onApply={applyProposal}
            onRegenerate={() => void suggest(true)}
            onDiscard={() => {
              setProposal(null);
              setProposalLocal(false);
              setProposalDiscarded([]);
            }}
            onCreate={createNewExercise}
            onDiscardExercise={(name) =>
              setProposalDiscarded((current) =>
                current.includes(norm(name)) ? current : [...current, norm(name)],
              )
            }
          />
        </div>
      ) : null}

      {auto ? (
        <div class="mt-s">
          <AutoCard proposal={auto} unit={unit} onSave={saveAuto} onDiscard={() => setAuto(null)} />
        </div>
      ) : null}

      {list.length ? (
        <div class="col mt-s" style="gap:10px">
          <div class="row wrap rt-search">
            <input class="input grow" type="search" aria-label="Buscar rutina o ejercicio" placeholder="Buscar rutina" value={search} onInput={e => setSearch(e.currentTarget.value)} />
            <button type="button" class={`toggle-pill${availableOnly ? ' on' : ''}`} aria-pressed={availableOnly} onClick={() => setAvailableOnly(!availableOnly)}>Con mi equipo</button>
          </div>
          {visible.length ? visible.map(renderCard) : (
            <div class="empty">
              No hay rutinas con estos filtros.
              <button class="btn" type="button" onClick={() => { setSearch(''); setAvailableOnly(false); }}>Ver todas</button>
            </div>
          )}
        </div>
      ) : null}

      {!list.length ? (
        <section class="mt">
          <SectionHead title="Mis rutinas" help="tab.rutinas" />
          <div class="empty">
            <Icon name="list" />
            <div>Aún no tienes rutinas</div>
            <div class="tiny">Crea una desde cero, desde una plantilla o con el coach.</div>
          </div>
        </section>
      ) : null}

      <InfoCard>
        Las rutinas y las plantillas de «Usar plantilla» solo usan ejercicios permitidos que puedes
        hacer con tu material actual: si falta alguno, la tarjeta lo avisa. Ajusta la biblioteca en
        Ajustes → Ejercicios.
      </InfoCard>

      {genOpen ? (
        <GenerateModal
          onClose={() => setGenOpen(false)}
          onGenerate={(templateId, rotate) => runGenerate(templateId, rotate)}
        />
      ) : null}

      {createOpen ? (
        <Modal
          title="Nueva rutina"
          sub="Elige cómo quieres empezar"
          onClose={() => setCreateOpen(false)}
        >
          <div class="col rt-create-options">
            <button
              type="button"
              class="card tight rt-create-option"
              onClick={() => {
                setCreateOpen(false);
                setEditId(null);
              }}
            >
              <span class="rt-create-icon"><Icon name="plus" /></span>
              <span>
                <b>Desde cero</b>
                <span class="tiny muted">Elige ejercicios y ajusta cada serie.</span>
              </span>
            </button>
            <button
              type="button"
              class="card tight rt-create-option"
              disabled={wait.running}
              onClick={() => {
                setCreateOpen(false);
                void suggest();
              }}
            >
              <span class="rt-create-icon"><Icon name="sparkles" /></span>
              <span>
                <b>Generar con Gemini</b>
                <span class="tiny muted">Usa tu historial; si Gemini no está disponible, te dejará una propuesta local.</span>
              </span>
            </button>
            <button
              type="button"
              class="card tight rt-create-option"
              onClick={() => {
                setCreateOpen(false);
                setGenOpen(true);
              }}
            >
              <span class="rt-create-icon"><Icon name="wand" /></span>
              <span>
                <b>Usar plantilla local</b>
                <span class="tiny muted">Genera una rutina en este dispositivo según tu objetivo y material.</span>
              </span>
            </button>
            <HelpBtn id="rutinas.autoVsIa" title="Opciones para crear una rutina" />
          </div>
        </Modal>
      ) : null}

      {scheduleRoutine && scheduleId ? (
        <ScheduleModal
          key={scheduleId}
          routine={scheduleRoutine}
          defaultIso={scheduleIso}
          onClose={() => setScheduleId(null)}
          onConfirm={confirmSchedule}
        />
      ) : null}
    </>
  );
}
