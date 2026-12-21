/**
 * Progresión adaptativa basada en la prescripción guardada y sesiones comparables.
 * No muta el historial ni una rutina: devuelve una propuesta para la siguiente
 * sesión junto con una explicación que se puede guardar como snapshot.
 */
import { diffDays } from './dates';
import { isTimedEntry, recentFirst, sessionDate, suggestWeight } from './analytics';
import { fmtN } from './format';
import { int, num, round } from './num';
import { exerciseBars, barType, handleKgFor, modeSpec, inventory, solvePlates, suggestPlateMode } from './plates';
import type { EquipmentMap } from './data';
import type { Suggestion } from './analytics';
import type { BarWeights, Exercise, PlateModeKey, PlateStock, RoutineItem, Session, Settings, Unit } from './types';
import { fromKg, toKg, unitLabel } from './units';

export interface AdaptivePrescription {
  sets: number;
  repMin: number;
  repMax: number;
  /** Carga fijada explícitamente por rutina/plan; no se modifica. */
  weight?: number | null;
}

export interface AdaptiveDecisionOptions {
  /** Fecha de entrenamiento inyectada. Sin ella no se infiere una pausa. */
  todayIso?: string;
  sessions: readonly Session[];
  exId: string;
  prescription: AdaptivePrescription;
  unit: Unit;
  increment?: number;
  timed?: boolean;
  /** La ausencia de peso solo equivale a «sin lastre» si lo confirma la biblioteca. */
  bodyweight?: boolean;
  plates?: readonly PlateStock[];
  bars?: BarWeights;
  /** Solo se usa si el usuario conoce/guardó un modo para el ejercicio. */
  mode?: PlateModeKey;
  handleKg?: number;
  barKey?: BarWeights['barType'];
}

export interface AdaptiveRecommendation {
  sets: Array<{ weight: number | null; reps: number }>;
  /** Permite saber a qué carga vuelve un salto que falló varias veces. */
  fromWeight?: number | null;
  jump?: boolean;
}

/**
 * Resuelve el modo exactamente como la calculadora de sesión: override guardado,
 * luego ejercicio/material. El solver solo se usa cuando hay discos activos;
 * máquinas y perfiles sin inventario conocido conservan el incremento habitual.
 */
export function adaptiveLoadOptions(
  exercise: Exercise | null | undefined,
  settings: Pick<Settings, 'plates' | 'bars' | 'plateModes'>,
  equipment: EquipmentMap = {},
): Pick<AdaptiveDecisionOptions, 'mode' | 'handleKg' | 'barKey'> {
  const mode = suggestPlateMode(exercise ?? {}, {
    saved: exercise ? settings.plateModes[exercise.id] : undefined,
    hasAdjustableDumbbells: equipment.mancuernas_ajustables === true,
    hasBarbell: equipment.barra_olimpica === true,
  });
  if (mode === 'none') return { mode };
  if (!inventory(settings.plates).length) return {};
  const bars = exerciseBars(settings.bars, exercise ?? undefined);
  const barKey = barType(bars);
  const handleKg = handleKgFor(modeSpec(mode), { bars, barKey });
  return {
    mode,
    handleKg,
    ...(mode === 'bar' && barKey !== barType(settings.bars) ? { barKey } : {}),
  };
}

export interface AdaptiveDecision extends Suggestion {
  targetReps: number[];
  recommendation: AdaptiveRecommendation;
  targetSetIndex?: number;
}

type Attempt = { session: Session; entry: NonNullable<Session['entries'][number]>; prescription: RoutineItem };

function comparable(session: Session, exId: string, current: AdaptivePrescription): Attempt | null {
  const plan = session.plan?.find((item) => item.exId === exId);
  if (!plan) return null;
  const sets = Math.max(1, int(plan.sets, 0));
  const repMin = int(plan.repMin, 0);
  const repMax = int(plan.repMax, 0);
  if (sets !== Math.max(1, int(current.sets, 1)) || repMin !== current.repMin || repMax !== current.repMax) {
    return null;
  }
  const entry = session.entries.find((candidate) => candidate.exId === exId);
  if (!entry || !entry.sets.some((set) => set.done && set.reps > 0)) return null;
  return { session, entry, prescription: plan };
}

function effortReported(attempt: Attempt): boolean {
  return attempt.entry.adaptation?.feedback === 'difficulty' || highEffort(attempt);
}

function doneSets(attempt: Attempt): NonNullable<Attempt['entry']['sets']> {
  const count = Math.max(1, int(attempt.prescription.sets, 1));
  return attempt.entry.sets
    .map((set, index) => ({ set, index }))
    .filter(({ set, index }) => set.done && set.reps > 0 && (set.setIndex ?? index) >= 0 && (set.setIndex ?? index) < count)
    .map(({ set }) => set);
}

function highEffort(attempt: Attempt): boolean {
  return attempt.entry.adaptation?.feedback !== 'time' &&
    doneSets(attempt).some((set) => set.rpe != null && set.rpe >= 8.5);
}

function actualLoad(attempt: Attempt): number | null {
  const sets = doneSets(attempt);
  const loads = sets.filter((set) => set.weight !== null).map((set) => toKg(set.weight, attempt.session.unit));
  if (!sets.length || loads.length !== sets.length) return null;
  return loads.every((load) => Math.abs(load - (loads[0] ?? 0)) < 0.01) ? (loads[0] ?? null) : null;
}

function meanRpe(attempt: Attempt): number | null {
  const values = doneSets(attempt).map((set) => set.rpe).filter((value): value is number => value != null && Number.isFinite(value));
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

function topComplete(attempt: Attempt, count: number, max: number, weightKg: number): boolean {
  const sets = doneSets(attempt);
  return sets.length === count && actualLoad(attempt) !== null &&
    Math.abs((actualLoad(attempt) ?? 0) - weightKg) < 0.01 && sets.every((set) => int(set.reps, 0) >= max);
}

function repsLabel(reps: number): string {
  return `${fmtN(reps)} reps`;
}

export function afterBreak(last: Session, todayIso?: string): boolean {
  const date = sessionDate(last);
  return !!todayIso && !!date && diffDays(todayIso, date) >= 14;
}

/** Menos del 1 % suele ser solo una diferencia entre discos en kg y lb.
 * Entre 100 y 500 g para conservar los incrementos finos en cargas grandes. */
export function meaningfulStep(kg: number) {
  return Math.max(0.1, Math.min(0.5, kg * 0.01));
}

/** Busca el primer escalón útil. Si el siguiente queda a menos de otro
 * microincremento y requiere menos discos, preferimos ese montaje. */
export function nextPlateLoad(
  currentKg: number,
  opts: Pick<AdaptiveDecisionOptions, 'plates' | 'mode' | 'bars' | 'barKey' | 'handleKg'>,
): number | null {
  const delta = meaningfulStep(currentKg);
  const minimum = currentKg + delta;
  // Hasta un cuarto de la carga de partida, incluso si solo queda un disco grande.
  const maximum = currentKg * 1.25;
  const solve = (kg: number) =>
    solvePlates(kg, {
      mode: opts.mode,
      bars: opts.bars,
      barKey: opts.barKey,
      plates: opts.plates,
      handleKg: opts.handleKg,
      unit: 'kg',
    });
  let result = solve(minimum);
  if (result.achieveKg < minimum - 1e-6) {
    if (result.aboveKg === null) return null;
    result = solve(result.aboveKg);
  }
  if (result.achieveKg > maximum + 1e-6 || result.achieveKg < minimum - 1e-6) return null;
  if (result.aboveKg !== null && result.aboveKg <= Math.min(maximum, result.achieveKg + delta)) {
    const simpler = solve(result.aboveKg);
    if (simpler.discsPerHole < result.discsPerHole) return simpler.achieveKg;
  }
  return result.achieveKg;
}

function nextLoadKg(
  currentKg: number,
  opts: AdaptiveDecisionOptions,
  incrementKg: number,
): number | null {
  if (!opts.mode || opts.mode === 'none') return currentKg + incrementKg;
  return nextPlateLoad(currentKg, opts);
}

/** Una carga variable no se puede resumir en el peso final. Conserva cada
 * índice incluso cuando se han guardado solo las series completadas. */
function indexedDecision(
  opts: AdaptiveDecisionOptions,
  last: Session,
  count: number,
  min: number,
  max: number,
  timed: boolean,
): AdaptiveDecision | null {
  const entry = last.entries.find(
    (e) => e.exId === opts.exId && e.sets.some((s) => s.done && s.reps > 0),
  );
  if (!entry) return null;
  const recorded = new Map(
    entry.sets
      .map((s, index) => [s.setIndex ?? index, s] as const)
      .filter(([i, s]) => i >= 0 && i < count && s.done && s.reps > 0),
  );
  const load = (index: number) => {
    const weight = recorded.get(index)?.weight;
    return weight == null ? null : round(fromKg(toKg(weight, last.unit), opts.unit), 2);
  };
  const weights = [...recorded.keys()].map(load);
  const variable = new Set(entry.sets
    .filter((s) => s.done && s.reps > 0)
    .map((s) => opts.bodyweight || timed ? s.weight ?? 0 : s.weight)).size > 1;
  const paused = afterBreak(last, opts.todayIso);
  if (!variable && !paused) return null;
  const manual = opts.prescription.weight;
  const sets = Array.from({ length: count }, (_, i) => ({
    weight: manual ?? (variable ? load(i) : (weights[0] ?? null)),
    reps: Math.min(max, recorded.get(i)?.reps ?? min),
  }));
  // El valor escalar solo sirve para consumidores sin detalle por serie.
  const weight = Math.min(...sets.map((set) => set.weight ?? 0));
  let basis = paused
    ? 'Tras dos semanas o más sin este ejercicio, retoma sin subir.'
    : 'Repite el peso de cada serie.';
  if (weight > 0 && !variable) basis += ` Mantén ${fmtN(weight)} ${unitLabel(opts.unit)}.`;
  let targetSetIndex: number | undefined;
  const ready =
    !paused &&
    !last.partial &&
    !entry.adaptation?.feedback &&
    recorded.size === count &&
    [...recorded.values()].every((s) => (s.rpe ?? 0) < 8.5 && s.reps >= min) &&
    sets.every((s, i) => s.weight === load(i) && (timed || s.weight != null));
  const low = Math.min(...sets.map((s) => s.reps));
  if (ready && low < max) {
    targetSetIndex = sets.map((s) => s.reps).lastIndexOf(low);
    const target = Math.min(max, low + (timed ? 5 : 1));
    sets[targetSetIndex].reps = target;
    basis += ` Prueba ${target} ${timed ? 's' : 'reps'} en la serie ${targetSetIndex + 1}.`;
  }
  return {
    weight,
    weightAvailable: weight > 0,
    kg: toKg(weight, opts.unit),
    basis,
    reps: sets[targetSetIndex ?? 0].reps,
    targetReps: sets.map((s) => s.reps),
    ...(targetSetIndex === undefined ? {} : { targetSetIndex }),
    recommendation: { sets },
  };
}

/** Decide carga y reps concretas sin alterar la prescripción guardada. */
export function buildAdaptiveDecision(opts: AdaptiveDecisionOptions): AdaptiveDecision {
  const { prescription } = opts;
  const count = Math.max(1, Math.min(12, int(prescription.sets, 1)));
  const min = Math.max(1, int(prescription.repMin, 8));
  const max = Math.max(min, int(prescription.repMax, min));
  const startReps = Math.max(min, Math.min(max, Math.round((min + max) / 2)));
  const increment = Math.max(0.1, num(opts.increment, opts.unit === 'lb' ? 5 : 2.5));
  const incrementKg = toKg(increment, opts.unit);
  const history = opts.sessions
    .filter(session => !session.demo && session.source !== 'demo' &&
      session.entries.some(entry => entry.exId === opts.exId && entry.sets.some(set => set.done && set.reps > 0)))
    .sort(recentFirst);
  const last = history[0];
  const recent = last?.entries.find(entry => entry.exId === opts.exId);
  const timed = !!opts.timed || opts.exId === 'plancha' || !!(recent && isTimedEntry(recent));
  const indexed = last && indexedDecision(opts,last,count,min,max,timed);
  if(indexed)return indexed;
  const unweighted = opts.bodyweight && (prescription.weight === 0 ||
    (prescription.weight == null && !recent?.sets.some(set => set.done && set.reps > 0 && (set.weight ?? 0) > 0)));
  if (timed || unweighted) {
    return progressWithoutLoad(opts, history, count, min, max, startReps, timed);
  }
  const attempts = history
    .map((session) => comparable(session, opts.exId, { ...prescription, sets: count, repMin: min, repMax: max }))
    .filter((attempt): attempt is Attempt => attempt !== null);
  // Una sesión más reciente con otra receta no debe quedar tapada por una antigua.
  const latest = attempts[0]?.session === last ? attempts[0] : undefined;
  const latestSets = latest ? doneSets(latest) : [];
  const latestWeighted = latestSets.filter((set) => set.weight !== null);
  const currentKg = latest && latestWeighted.length
    ? toKg(latestWeighted.at(-1)?.weight, latest.session.unit)
    : prescription.weight != null
      ? toKg(prescription.weight, opts.unit)
      : 0;
  const current = currentKg > 0 ? round(fromKg(currentKg, opts.unit), 2) : 0;
  const targets = Array.from({ length: count }, () => startReps);
  let weight = current;
  let basis: string;
  let targetSetIndex: number | undefined;
  let jumpFromKg: number | null = null;
  let isJump = false;

  if (!latest || latestSets.length === 0) {
    /* Conserva historial libre/importado sin contar esas sesiones como fallos
       del rango adaptativo, porque carecen de snapshot comparable. */
    const legacy = suggestWeight(history, opts.exId, {
      targetReps: max,
      targetSets: count,
      unit: opts.unit,
      ...(opts.increment !== undefined ? { increment: opts.increment } : {}),
    });
    weight = legacy.weightAvailable ? legacy.weight : (prescription.weight ?? 0);
    basis = legacy.weightAvailable
      ? legacy.basis
      : prescription.weight != null
        ? `Mantén ${fmtN(prescription.weight)} ${unitLabel(opts.unit)}: todavía no hay una sesión comparable completa.`
        : legacy.basis;
    if (recent && legacy.prev && legacy.weight > legacy.prev) {
      const sets = recent.sets.filter(set => set.done && set.reps > 0);
      const uniform = sets.length >= count && sets.every(set => set.weight != null &&
        Math.abs(fromKg(toKg(set.weight, last.unit), opts.unit) - legacy.prev!) < 0.01);
      const ready = uniform && !recent.adaptation?.feedback && !last.partial &&
        !sets.some(set => (set.rpe ?? 0) >= 8.5);
      const next = ready ? nextLoadKg(toKg(legacy.prev, opts.unit), opts, incrementKg) : null;
      weight = next == null ? legacy.prev : round(fromKg(next, opts.unit), 2);
      if (next != null) {
        isJump = true;
        jumpFromKg = toKg(legacy.prev, opts.unit);
      }
      basis = next == null
        ? `Repite ${fmtN(weight, 2)} ${unitLabel(opts.unit)}. Consolida esta carga antes de subir.`
        : `Sube a ${fmtN(weight, 2)} ${unitLabel(opts.unit)} tras completar el rango.`;
    }
    if (recent && !isJump && legacy.weightAvailable) {
      const sets = recent.sets.filter(set => set.done && set.reps > 0);
      const effort = sets.some(set => (set.rpe ?? 0) >= 8.5);
      const sameLoad = sets.every(set => set.weight != null &&
        Math.abs(fromKg(toKg(set.weight, last.unit), opts.unit) - weight) < 0.01);
      if (sameLoad && sets.length === count && sets.every((set, i) => (set.setIndex ?? i) === i)) {
        sets.forEach((set, i) => { targets[i] = Math.min(max, set.reps); });
        const lowest = Math.min(...targets);
        if (!effort && !recent.adaptation?.feedback && !last.partial && lowest >= min && lowest < max) {
          targetSetIndex = targets.lastIndexOf(lowest);
          targets[targetSetIndex]++;
          basis = `Repite ${fmtN(weight, 2)} ${unitLabel(opts.unit)} y prueba ${lowest + 1} reps en la serie ${targetSetIndex + 1}.`;
        }
      }
    }
  } else {
    const failedJumps = attempts.map((attempt, index) => {
      const recommendation = attempt.entry.adaptation?.recommended;
      const from = recommendation?.fromWeight;
      const target = recommendation?.sets[0]?.weight;
      const fromKg = from == null ? null : toKg(from, attempt.session.unit);
      const targetKg = target == null ? null : toKg(target, attempt.session.unit);
      const failed = recommendation?.jump === true && fromKg !== null && targetKg !== null &&
        targetKg > fromKg && doneSets(attempt).length === count &&
        actualLoad(attempt) !== null && Math.abs((actualLoad(attempt) ?? 0) - targetKg) < 0.01 &&
        doneSets(attempt).some((set) => int(set.reps, 0) < min) && effortReported(attempt);
      return failed ? { index, fromKg, targetKg } : null;
    }).filter((jump): jump is { index: number; fromKg: number; targetKg: number } => jump !== null);
    const trackedJump = failedJumps[0] ?? null;
    const successfulJumpIndex = trackedJump
      ? attempts.findIndex((attempt) => {
          const sets = doneSets(attempt);
          const load = actualLoad(attempt);
          return sets.length === count && load !== null && Math.abs(load - trackedJump.targetKg) < 0.01 &&
            sets.every((set) => int(set.reps, 0) >= min) && !effortReported(attempt);
        })
      : -1;
    const sameJumpFailures = trackedJump
      ? failedJumps.filter((jump) =>
          (successfulJumpIndex < 0 || jump.index < successfulJumpIndex) &&
          Math.abs(jump.fromKg - trackedJump.fromKg) < 0.01 &&
          Math.abs(jump.targetKg - trackedJump.targetKg) < 0.01,
        )
      : [];
    const repeatedJumpFailure = sameJumpFailures.length >= 2 ? trackedJump : null;
    const sourceAttempt = repeatedJumpFailure
      ? attempts.slice(Math.max(...sameJumpFailures.map((jump) => jump.index)) + 1)
          .find((attempt) => actualLoad(attempt) !== null && Math.abs((actualLoad(attempt) ?? 0) - repeatedJumpFailure.fromKg) < 0.01)
      : undefined;
    let topSessionsAfterFailure = 0;
    if (repeatedJumpFailure) {
      for (const attempt of attempts.slice(0, repeatedJumpFailure.index)) {
        if (!topComplete(attempt, count, max, repeatedJumpFailure.fromKg)) break;
        topSessionsAfterFailure++;
      }
    }
    const sourceRpe = sourceAttempt ? meanRpe(sourceAttempt) : null;
    const latestRpe = meanRpe(latest);
    const sameSourceReps = sourceAttempt && doneSets(sourceAttempt).length === latestSets.length &&
      doneSets(sourceAttempt).every((set, index) => int(set.reps, 0) === int(latestSets[index]?.reps, 0));
    const rpeImprovedAtOrigin = !!repeatedJumpFailure && sameSourceReps &&
      sourceRpe !== null && latestRpe !== null && latestRpe < sourceRpe;
    const blockRepeatedJump = !!repeatedJumpFailure && actualLoad(latest) !== null &&
      Math.abs((actualLoad(latest) ?? 0) - repeatedJumpFailure.fromKg) < 0.01 &&
      topSessionsAfterFailure < 2 && !rpeImprovedAtOrigin;
    const activeRecommendation = latest.entry.adaptation?.recommended;
    if (activeRecommendation?.jump && activeRecommendation.fromWeight != null &&
      actualLoad(latest) !== null && Math.abs((actualLoad(latest) ?? 0) - currentKg) < 0.01) {
      jumpFromKg = toKg(activeRecommendation.fromWeight, latest.session.unit);
      isJump = true;
    }
    const performed = latestSets.map((set) => int(set.reps, 0));
    const consistentLoad = latestSets.length === count && latestSets.every((set) =>
      set.weight !== null && Math.abs(toKg(set.weight, latest.session.unit) - currentKg) < 0.01,
    );
    const allAtTop = new Set(latestSets.map(set => set.setIndex ?? latest.entry.sets.indexOf(set))).size === count && consistentLoad && performed.every((reps) => reps >= max);
    const belowMin = latestSets.filter((set) => int(set.reps, 0) < min).length;
    const previousTwoBelowWithHighEffort = attempts.length >= 2 && attempts.slice(0, 2).every((attempt) => {
      const sets = doneSets(attempt);
      const loads = sets.filter((set) => set.weight !== null).map((set) => toKg(set.weight, attempt.session.unit));
      return sets.length === count && sets.some((set) => int(set.reps, 0) < min) && effortReported(attempt) &&
        loads.length === count && loads.every((load) => Math.abs(load - currentKg) < 0.01);
    });
    for (const set of latestSets) {
      const index = set.setIndex ?? latest.entry.sets.indexOf(set);
      targets[index] = Math.max(1, Math.min(max, int(set.reps, min)));
    }
    if (latest.entry.adaptation?.feedback === 'time') {
      basis = `Mantén ${current > 0 ? `${fmtN(current)} ${unitLabel(opts.unit)}` : 'la carga actual'}: la última sesión terminó por falta de tiempo.`;
    } else if (latest.entry.adaptation?.feedback === 'difficulty' && latestSets.length < count) {
      // No se premia una sesión incompleta por dificultad subiendo reps. Cada
      // serie hecha puede volver al nivel que sí se alcanzó, incluso bajo el
      // mínimo de la rutina; las pendientes no reciben un objetivo mayor.
      for (let index = 0; index < count; index++) {
        const priorTarget = int(activeRecommendation?.sets[index]?.reps, min);
        targets[index] = Math.max(1, Math.min(max, priorTarget || min));
      }
      for (const set of latestSets) {
        const index = set.setIndex ?? latest.entry.sets.indexOf(set);
        const reps = int(set.reps, 0);
        if (Number.isInteger(index) && index >= 0 && index < count && reps > 0) {
          targets[index] = Math.min(targets[index] ?? min, reps);
        }
      }
      basis = `Repite sin subir: reportaste dificultad y completaste ${latestSets.length}/${count} series.`;
    } else if (repeatedJumpFailure && current > 0 && actualLoad(latest) !== null &&
      Math.abs((actualLoad(latest) ?? 0) - repeatedJumpFailure.targetKg) < 0.01) {
      weight = round(fromKg(repeatedJumpFailure.fromKg, opts.unit), 2);
      jumpFromKg = null;
      isJump = false;
      basis = `Consolida ${fmtN(weight)} ${unitLabel(opts.unit)}: el salto a ${fmtN(fromKg(repeatedJumpFailure.targetKg, opts.unit))} ${unitLabel(opts.unit)} falló 2 veces con esfuerzo alto.`;
    } else if (blockRepeatedJump && current > 0) {
      weight = round(fromKg(repeatedJumpFailure?.fromKg ?? currentKg, opts.unit), 2);
      basis = `Consolida ${fmtN(weight)} ${unitLabel(opts.unit)}: busca 2 sesiones al tope o repite con menos esfuerzo.`;
    } else if (previousTwoBelowWithHighEffort && current > 0) {
      let lower = currentKg - incrementKg;
      if (opts.mode && opts.mode !== 'none') {
        const solution = solvePlates(fromKg(currentKg - 0.001, opts.unit), {
          plates: opts.plates, bars: opts.bars, barKey: opts.barKey, mode: opts.mode, unit: opts.unit,
          ...(opts.handleKg !== undefined ? { handleKg: opts.handleKg } : {}),
        });
        lower = round(fromKg(solution.achieveKg, opts.unit), 2) < round(fromKg(currentKg, opts.unit), 2) ? solution.achieveKg : (solution.belowKg ?? currentKg);
      }
      weight = Math.max(0, round(fromKg(lower, opts.unit), 2));
      const reason = latest.entry.adaptation?.feedback === 'difficulty'
        ? 'reportaste dificultad' : 'registraste esfuerzo alto';
      basis = weight < current
        ? `Baja a ${fmtN(weight)} ${unitLabel(opts.unit)}: en 2 sesiones con ${fmtN(current)} ${unitLabel(opts.unit)} quedaste bajo ${min} reps y ${reason}.`
        : `Mantén ${fmtN(current)} ${unitLabel(opts.unit)}: no hay un escalón inferior montable; en 2 sesiones quedaste bajo ${min} reps y ${reason}.`;
    } else if (allAtTop && current > 0 && !effortReported(latest) && !latest.session.partial) {
      const jump = nextLoadKg(currentKg, opts, incrementKg);
      if (jump !== null) {
        weight = round(fromKg(jump, opts.unit), 2);
        targets.fill(startReps);
        jumpFromKg = currentKg;
        isJump = true;
        basis = `Sube a ${fmtN(weight)} ${unitLabel(opts.unit)}: completaste ${count} series en el tope de ${max} reps${opts.mode && opts.mode !== 'none' ? ' con un salto montable' : ''}.`;
      } else {
        basis = `Mantén ${fmtN(current)} ${unitLabel(opts.unit)}: no hay un aumento gradual con estos discos.`;
      }
    } else {
      const observed = latestSets.map((set) => ({
        index: Math.max(0, set.setIndex ?? latest.entry.sets.indexOf(set)),
        reps: Math.max(effortReported(latest) ? 1 : min, Math.min(max, int(set.reps, 0))),
      })).filter(({ index }) => index < count);
      for (const point of observed) targets[point.index] = point.reps;
      const underTopIndex = observed.reduce((selected, point) => {
        const selectedPoint = observed.find((candidate) => candidate.index === selected);
        return point.reps < max && (selected < 0 || point.reps <= (selectedPoint?.reps ?? max))
          ? point.index
          : selected;
      }, -1);
      const stable = latestSets.every(set => set.weight !== null &&
        Math.abs(toKg(set.weight, latest.session.unit) - currentKg) < 0.01);
      if (underTopIndex >= 0 && current > 0 && stable && !effortReported(latest) && !belowMin && !latest.session.partial) {
        targetSetIndex = underTopIndex;
        targets[underTopIndex] = Math.min(max, Math.max(min, (targets[underTopIndex] ?? min) + 1));
      }
      if (isJump && activeRecommendation?.fromWeight != null) jumpFromKg = toKg(activeRecommendation.fromWeight, latest.session.unit);
      const goal = targetSetIndex == null
        ? effortReported(latest) ? 'El esfuerzo fue alto.' : `Completaste ${latestSets.length} de ${count} series.`
        : `Prueba ${repsLabel(targets[targetSetIndex])} en la serie ${targetSetIndex+1}.`;
      basis = `Mantén ${current > 0 ? `${fmtN(current)} ${unitLabel(opts.unit)}` : 'la carga actual'}. ${goal}`;
    }
  }

  if (weight > 0 && weight < current) targets.fill(min);
  const recommendation = {
    sets: Array.from({ length: count }, (_, index) => ({
      weight: weight > 0 ? weight : null,
      reps: targets[index] ?? startReps,
    })),
    ...(jumpFromKg !== null ? { fromWeight: round(fromKg(jumpFromKg, opts.unit), 2) } : {}),
    ...(isJump ? { jump: true } : {}),
  };
  return {
    weight,
    weightAvailable: weight > 0,
    reps: targets[targetSetIndex ?? 0] ?? startReps,
    targetReps: targets,
    ...(targetSetIndex !== undefined ? { targetSetIndex } : {}),
    recommendation,
    kg: toKg(weight, opts.unit),
    basis,
    ...(current > 0 ? { prev: current } : {}),
    ...(latestSets.length ? { prevReps: Math.max(...latestSets.map((set) => int(set.reps, 0))) } : {}),
  };
}

/** Progresa en una sola serie y nunca añade lastre automáticamente. */
function progressWithoutLoad(
  opts: AdaptiveDecisionOptions,
  history: readonly Session[],
  count: number,
  min: number,
  max: number,
  initial: number,
  timed: boolean,
): AdaptiveDecision {
  const session = history[0];
  const entry = session?.entries.find(item => item.exId === opts.exId);
  const observed = new Map((entry?.sets ?? [])
    .map((set, i) => [set.setIndex ?? i, set] as const)
    .filter(([i, set]) => i >= 0 && i < count && set.done && set.reps > 0));
  const values = [...observed.values()];
  const difficult = entry?.adaptation?.feedback === 'difficulty' ||
    values.some(set => (set.rpe ?? 0) >= 8.5);
  const short = session?.partial || entry?.adaptation?.feedback === 'time' || observed.size < count;
  const loads = values.map(set => set.weight ?? 0);
  const sameLoad = loads.every(load => load === loads[0]);
  const lastLoad = session ? round(fromKg(toKg(loads.at(-1) ?? 0, session.unit), opts.unit), 2) : 0;
  const weight = opts.prescription.weight ?? lastLoad;
  const changed = !!observed.size && (!sameLoad || Math.abs(weight - lastLoad) >= 0.01);
  const targets = Array.from({ length: count }, (_, i) => {
    const prior = observed.get(i)?.reps ?? entry?.adaptation?.recommended.sets[i]?.reps;
    if (changed) return min;
    return Math.max(1, Math.min(max, prior ?? (entry ? min : initial)));
  });
  let index: number | undefined;
  const unit = timed ? 's' : 'reps';
  const low = Math.min(...targets);
  let basis: string;
  if (!observed.size) {
    basis = timed ? 'sin historial de duración' : 'sin historial';
  } else if (changed) {
    basis = 'Carga distinta. Empieza en el mínimo del rango y comprueba el esfuerzo.';
  } else if (short) {
    basis = 'Repite las series registradas. Faltaron series o tiempo.';
  } else if (difficult) {
    basis = timed ? 'Mantén los segundos y el lastre por el esfuerzo registrado.'
      : 'Mantén las repeticiones por el esfuerzo registrado.';
  } else if (low < max && (timed || low >= min)) {
    index = targets.lastIndexOf(low);
    targets[index] = Math.min(max, low + (timed ? 5 : 1));
    basis = `Serie ${index + 1} de ${count}. Pasa de ${low} a ${targets[index]} ${unit} y mantén el resto.`;
  } else if (timed) {
    basis = 'Ya alcanzaste el tope de tiempo. Mantén la duración y el lastre.';
  } else if (low === max && readyForBallast(opts, history, count, max)) {
    basis = 'Dos sesiones al tope con margen. Si tienes cómo hacerlo con seguridad, puedes probar un lastre ligero.';
  } else {
    basis = 'Mantén las repeticiones sin lastre.';
  }
  return {
    weight, weightAvailable: weight > 0, kg: toKg(weight, opts.unit),
    reps: targets[index ?? 0], targetReps: targets, basis,
    ...(index !== undefined ? { targetSetIndex: index } : {}),
    recommendation: { sets: targets.map(reps => ({ reps, weight: weight || null })) },
  };
}

function readyForBallast(
  opts: AdaptiveDecisionOptions, history: readonly Session[], count: number, max: number,
): boolean {
  const [last, previous] = history;
  if (!previous || sessionDate(last) === sessionDate(previous) ||
      afterBreak(previous, sessionDate(last))) return false;
  return [last, previous].every((s) => {
    const attempt = comparable(s, opts.exId, opts.prescription);
    if (!attempt || s.partial || attempt.entry.adaptation?.feedback || isTimedEntry(attempt.entry)) return false;
    const sets = doneSets(attempt);
    return sets.length === count && sets.every((set, i) =>
      (set.setIndex ?? i) === i && !set.weight && set.reps >= max && set.rpe != null && set.rpe <= 8);
  });
}
