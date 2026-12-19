import { GROUPS, isAvailable } from '@/domain/data';
import { addDays, dowLong, nowTs, today } from '@/domain/dates';
import { norm } from '@/domain/text';
import { activeProfileId } from './profiles';
import {
  active,
  equipment,
  exercises,
  meta,
  readState,
  routines,
  schedule,
  sessions,
  settings,
  writeState,
  type ScheduleDay,
} from './store';

interface Focus {
  group: string;
  from: string;
  until: string;
}

export function currentFocus(date = today()): string {
  const focus = meta.value.coachFocus as Focus | undefined;
  const group = GROUPS.find((item) => item.key === focus?.group);
  if (
    !focus ||
    !group ||
    !(focus.from <= date && date <= focus.until) ||
    !validDate(focus.from) ||
    !validDate(focus.until)
  )
    return '';
  return `${group.label} del ${focus.from} al ${focus.until} inclusive`;
}

function validDate(value: unknown): value is string {
  return (
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value
  );
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function saveFocus(focus: Focus | null) {
  const state = readState();
  const old = state.meta as Record<string, unknown> | undefined;
  if (
    (focus && state.settings.ai.shareMemory === false) ||
    !same(old?.coachFocus, meta.value.coachFocus)
  )
    return false;
  const next = { ...old, coachFocus: focus };
  if (!writeState({ ...state, meta: next })) return false;
  meta.value = { ...meta.value, coachFocus: focus };
  return true;
}

export function removeFocus() {
  return saveFocus(null);
}

export interface ActionPreview {
  lines: string[];
  confirm: () => boolean;
}

function unique<T extends { name: string }>(list: T[], name: unknown) {
  if (typeof name !== 'string' || !name.trim()) return null;
  const found = list.filter((item) => norm(item.name) === norm(name));
  return found.length === 1 ? found[0] : null;
}

function validPairs(value: unknown): value is { from: string; to: string }[] {
  return (
    Array.isArray(value) &&
    value.every(
      (pair: unknown) =>
        !!pair &&
        typeof pair === 'object' &&
        'from' in pair &&
        typeof pair.from === 'string' &&
        'to' in pair &&
        typeof pair.to === 'string',
    )
  );
}

function swap(action: Record<string, unknown>): ActionPreview | null {
  const routine = unique(routines.value, action.routine);
  const changes = action.changes;
  if (
    !routine ||
    active.value?.routineId === routine.id ||
    !validPairs(changes) ||
    !changes.length ||
    changes.length > routine.items.length
  )
    return null;
  const items = [...routine.items];
  const lines = [`Rutina «${routine.name}»`];
  const used = new Set<string>();
  for (const change of changes) {
    const from = unique(exercises.value, change?.from);
    const to = unique(exercises.value, change?.to);
    if (
      !from ||
      !to ||
      !to.allowed ||
      !isAvailable(to, equipment.value) ||
      used.has(from.id) ||
      items.some((item) => item.exId === to.id) ||
      routine.items.filter((item) => item.exId === from.id).length !== 1
    )
      return null;
    used.add(from.id);
    const index = routine.items.findIndex((item) => item.exId === from.id);
    const { sets, repMin, repMax, rest, superset } = items[index];
    const sameUnit = !!from.tags?.includes('isometrico') === !!to.tags?.includes('isometrico');
    items[index] = { exId: to.id, sets, repMin: sameUnit ? repMin : to.repMin,
      repMax: sameUnit ? repMax : to.repMax, rest, superset, weight: null, notes: '' };
    lines.push(`${from.name} → ${to.name}`);
  }
  lines.push(
    'Se conservan series, descansos y superseries. Si cambia la unidad, se usa el rango del nuevo ejercicio. Se quitan carga y consejo de cada ejercicio sustituido.',
  );
  return {
    lines,
    confirm: () => {
      const state = readState();
      if (state.active?.routineId === routine.id || !same(state.routines, routines.value))
        return false;
      const next = routines.value.map((r) =>
        r.id === routine.id ? { ...r, items, updatedAt: nowTs() } : r,
      );
      if (!writeState({ ...state, routines: next })) return false;
      routines.value = next;
      return true;
    },
  };
}

function move(action: Record<string, unknown>, date: string): ActionPreview | null {
  const moves = action.moves;
  if (
    settings.value.ai.shareTrainingHistory === false ||
    !validPairs(moves) ||
    !moves.length ||
    moves.length > 7
  )
    return null;
  const plan = schedule.value;
  const next = { ...plan };
  const lines: string[] = [];
  const sources = new Set<string>();
  const targets = new Set<string>();
  const safe = (day: unknown): day is string =>
    validDate(day) &&
    day >= date &&
    day <= addDays(date, 13) &&
    day !== active.value?.dayIso &&
    !plan[day]?.sessionId &&
    !sessions.value.some((s) => s.date === day);
  for (const pair of moves) {
    const from = pair?.from;
    const to = pair?.to;
    if (!safe(from) || !safe(to) || from === to || sources.has(from) || targets.has(to))
      return null;
    const day = plan[from];
    const routine = routines.value.find((r) => r.id === day?.routineId);
    if (
      !day ||
      (day.status && day.status !== 'planned') ||
      (!routine && !(Array.isArray(day.plan) && day.plan.length))
    )
      return null;
    sources.add(from);
    targets.add(to);
    delete next[from];
    lines.push(
      `${routine?.name || day.title || 'Entreno'} · ${dowLong(from)} ${from} → ${dowLong(to)} ${to}`,
    );
  }
  for (const { from, to } of moves) {
    const occupied = next[to];
    if (occupied && Object.values(occupied).some(Boolean)) {
      if (
        occupied.status !== 'rest' ||
        occupied.routineId ||
        occupied.plan ||
        occupied.restorePlan ||
        targets.has(from)
      )
        return null;
      next[from] = occupied;
      lines.push(`El descanso del ${to} pasa al ${from}.`);
    }
    next[to] = plan[from];
  }
  return {
    lines,
    confirm: () => {
      const state = readState();
      if (
        !same(state.schedule, plan) ||
        state.settings.ai.shareTrainingHistory === false ||
        [...sources, ...targets].some(
          (day) => state.active?.dayIso === day || state.sessions?.some((s) => s.date === day),
        )
      )
        return false;
      if (!writeState({ ...state, schedule: next })) return false;
      schedule.value = next;
      return true;
    },
  };
}

function focus(action: Record<string, unknown>, date: string): ActionPreview | null {
  const group = GROUPS.find((g) => g.key === action.group);
  const weeks = action.weeks;
  if (
    settings.value.ai.shareMemory === false ||
    !group ||
    typeof weeks !== 'number' ||
    !Number.isInteger(weeks) ||
    weeks < 1 ||
    weeks > 52
  )
    return null;
  const until = addDays(date, weeks * 7 - 1);
  const previous = currentFocus(date);
  const lines = [
    `Priorizar ${group.label} en las propuestas de Gemini durante ${weeks} semanas, del ${date} al ${until} inclusive.`,
  ];
  if (previous) lines.push(`Reemplaza la prioridad actual: ${previous}.`);
  return { lines, confirm: () => saveFocus({ group: group.key, from: date, until }) };
}

// El comprobante solo vive mientras está abierto el diálogo. Se contrastan
// también las escrituras de otra pestaña, sin incluir el propio chat.
function revision() {
  const stored = readState();
  const permissions = (ai: typeof settings.value.ai) => [ai.shareMemory, ai.shareTrainingHistory];
  return JSON.stringify([
    activeProfileId.value,
    permissions(settings.value.ai),
    permissions(stored.settings.ai),
    routines.value,
    schedule.value,
    exercises.value,
    equipment.value,
    active.value?.dayIso,
    active.value?.routineId,
    sessions.value.map((s) => s.date),
    meta.value.coachFocus,
    stored.routines,
    stored.schedule,
    stored.exercises,
    stored.equipment,
    stored.active?.dayIso,
    stored.active?.routineId,
    stored.sessions?.map((s) => s.date),
    (stored.meta as Record<string, unknown>)?.coachFocus,
  ]);
}

export function captureAction(date = today()) {
  const before = revision();
  return (raw: string): ActionPreview | null => {
    if (before !== revision()) return null;
    let action: Record<string, unknown>;
    try {
      action = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return null;
    }
    const preview =
      action?.type === 'move'
        ? move(action, date)
        : action?.type === 'swap'
          ? swap(action)
          : action?.type === 'focus'
            ? focus(action, date)
            : null;
    if (!preview) return null;
    let used = false;
    return {
      lines: preview.lines,
      confirm: () => {
        if (used) return false;
        used = true;
        return date === today() && before === revision() && preview.confirm();
      },
    };
  };
}

export function actionContext(date: string, history: boolean, memory: boolean) {
  const lines = [
    'Solo si piden un cambio concreto, ofrece UNA propuesta en un bloque ```accion con JSON en la línea siguiente y cierre ``` en línea aparte. La app pedirá confirmación. No afirmes que se aplicó. No combines con otros bloques. Si faltan datos, pregunta.',
    'Si solo piden sustituir ejercicios en una rutina existente, el bloque ```accion con swap tiene prioridad sobre ```rutina con update. Para las otras ediciones usa ```rutina. Para sustituir usa exclusivamente {"type":"swap","routine":"nombre exacto","changes":[{"from":"ejercicio actual","to":"ejercicio disponible"}]}. Usa nombres exactos de la biblioteca y rutina.',
  ];
  if (history) {
    lines.push(
      'Para reorganizar entrenamientos previstos usa {"type":"move","moves":[{"from":"AAAA-MM-DD","to":"AAAA-MM-DD"}]}. Solo a fechas libres, descansos simples o fechas intercambiadas, nunca elimines entrenos. Calendario:',
    );
    for (let i = 0; i < 14; i++) {
      const day = addDays(date, i);
      const item: ScheduleDay | undefined = schedule.value[day];
      const busy = sessions.value.some((s) => s.date === day) || active.value?.dayIso === day;
      const title = routines.value.find((r) => r.id === item?.routineId)?.name || item?.title;
      lines.push(
        `${day} ${dowLong(day)}: ${busy ? 'ocupado' : title || item?.status || (item?.plan ? 'entreno' : 'libre')}`,
      );
    }
  }
  if (memory)
    lines.push(
      `Para una prioridad temporal usa exclusivamente {"type":"focus","group":"clave","weeks":6}, entre 1 y 52 semanas. Claves: ${GROUPS.map((g) => g.key).join(', ')}. Nunca la guardes como memoria permanente.`,
    );
  return lines.join('\n');
}
