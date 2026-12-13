/**
 * Progresión adaptativa basada en la prescripción guardada y sesiones comparables.
 * No muta el historial ni una rutina: devuelve una propuesta para la siguiente
 * sesión junto con una explicación que se puede guardar como snapshot.
 */
import { sessionDate, suggestWeight } from './analytics';
import { fmtN } from './format';
import { int, num, round } from './num';
import { barType, handleKgFor, modeSpec, inventory, solvePlates, suggestPlateMode } from './plates';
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
  sessions: readonly Session[];
  exId: string;
  prescription: AdaptivePrescription;
  unit: Unit;
  increment?: number;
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
  const equip = `${exercise?.equip ?? ''} ${exercise?.name ?? ''}`.toLowerCase();
  const barKey = barType(settings.bars, /barra_ez|\bez\b/.test(equip));
  const handleKg = handleKgFor(modeSpec(mode), { bars: settings.bars, barKey });
  return { mode, handleKg, ...(mode === 'bar' && barKey !== barType(settings.bars) ? { barKey } : {}) };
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
  if (!entry || !entry.sets.some((set) => set.done)) return null;
  return { session, entry, prescription: plan };
}

function effortReported(attempt: Attempt): boolean {
  return attempt.entry.adaptation?.feedback === 'difficulty' || highEffort(attempt);
}

function doneSets(attempt: Attempt): NonNullable<Attempt['entry']['sets']> {
  const count = Math.max(1, int(attempt.prescription.sets, 1));
  return attempt.entry.sets
    .map((set, index) => ({ set, index }))
    .filter(({ set, index }) => set.done && (set.setIndex ?? index) < count)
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

function nextLoadKg(currentKg: number, opts: AdaptiveDecisionOptions, incrementKg: number): number | null {
  if (!opts.mode || opts.mode === 'none') return currentKg + incrementKg;
  const solution = solvePlates(fromKg(currentKg + 0.001, opts.unit), {
    plates: opts.plates,
    bars: opts.bars, barKey: opts.barKey,
    mode: opts.mode,
    unit: opts.unit,
    ...(opts.handleKg !== undefined ? { handleKg: opts.handleKg } : {}),
  });
  const next = round(fromKg(solution.achieveKg, opts.unit), 2) > round(fromKg(currentKg, opts.unit), 2) ? solution.achieveKg : solution.aboveKg;
  return next !== null && next !== undefined && next > currentKg ? next : null;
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
  const attempts = opts.sessions
    .map((session) => comparable(session, opts.exId, { ...prescription, sets: count, repMin: min, repMax: max }))
    .filter((attempt): attempt is Attempt => attempt !== null)
    .sort((a, b) => sessionDate(b.session).localeCompare(sessionDate(a.session)));
  const latest = attempts[0];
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
    const legacy = suggestWeight(opts.sessions, opts.exId, {
      targetReps: startReps,
      targetSets: count,
      unit: opts.unit,
      ...(opts.increment !== undefined ? { increment: opts.increment } : {}),
    });
    weight = legacy.weightAvailable ? legacy.weight : (prescription.weight ?? 0);
    basis = legacy.weightAvailable
      ? `${legacy.basis} (histórico sin snapshot comparable; no cuenta como fallo adaptativo)`
      : prescription.weight != null
        ? `Mantén ${fmtN(prescription.weight)} ${unitLabel(opts.unit)}: todavía no hay una sesión comparable completa.`
        : legacy.basis;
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
    const allAtTop = latestSets.length === count && consistentLoad && performed.every((reps) => reps >= max);
    const belowMin = latestSets.filter((set) => int(set.reps, 0) < min).length;
    const previousTwoBelowWithHighEffort = attempts.length >= 2 && attempts.slice(0, 2).every((attempt) => {
      const sets = doneSets(attempt);
      const loads = sets.filter((set) => set.weight !== null).map((set) => toKg(set.weight, attempt.session.unit));
      return sets.length === count && sets.some((set) => int(set.reps, 0) < min) && effortReported(attempt) &&
        loads.length === count && loads.every((load) => Math.abs(load - currentKg) < 0.01);
    });
    if (latest.entry.adaptation?.feedback === 'time') {
      basis = `Mantén ${current > 0 ? `${fmtN(current)} ${unitLabel(opts.unit)}` : 'la carga actual'}: reportaste falta de tiempo, así que esta sesión no cuenta como intento completo.`;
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
      basis = `No subas la exigencia: reportaste dificultad y completaste ${latestSets.length}/${count} series. Repite un objetivo alcanzable sin aumentar el peso.`;
    } else if (repeatedJumpFailure && current > 0 && actualLoad(latest) !== null &&
      Math.abs((actualLoad(latest) ?? 0) - repeatedJumpFailure.targetKg) < 0.01) {
      weight = round(fromKg(repeatedJumpFailure.fromKg, opts.unit), 2);
      jumpFromKg = null;
      isJump = false;
      basis = `Consolida ${fmtN(weight)} ${unitLabel(opts.unit)}: el salto a ${fmtN(fromKg(repeatedJumpFailure.targetKg, opts.unit))} ${unitLabel(opts.unit)} falló 2 veces con esfuerzo alto.`;
    } else if (blockRepeatedJump && current > 0) {
      weight = round(fromKg(repeatedJumpFailure?.fromKg ?? currentKg, opts.unit), 2);
      basis = `Consolida ${fmtN(weight)} ${unitLabel(opts.unit)}: mantén reps y carga hasta completar 2 sesiones al tope en el peso de origen o registrar menor RPE con las mismas reps.`;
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
    } else if (allAtTop && current > 0 && !effortReported(latest)) {
      const jump = nextLoadKg(currentKg, opts, incrementKg);
      if (jump !== null) {
        weight = round(fromKg(jump, opts.unit), 2);
        jumpFromKg = currentKg;
        isJump = true;
        basis = `Sube a ${fmtN(weight)} ${unitLabel(opts.unit)}: completaste ${count} series en el tope de ${max} reps${opts.mode && opts.mode !== 'none' ? ' con un salto montable' : ''}.`;
      } else {
        basis = `Mantén ${fmtN(current)} ${unitLabel(opts.unit)}: no hay un peso superior montable con el modo e inventario actuales.`;
      }
    } else {
      const observed = latestSets.map((set) => ({
        index: Math.max(0, set.setIndex ?? latest.entry.sets.indexOf(set)),
        reps: Math.max(min, Math.min(max, int(set.reps, 0))),
      })).filter(({ index }) => index < count);
      for (const point of observed) targets[point.index] = point.reps;
      const underTopIndex = observed.reduce((selected, point) => {
        const selectedPoint = observed.find((candidate) => candidate.index === selected);
        return point.reps < max && (selected < 0 || point.reps <= (selectedPoint?.reps ?? max))
          ? point.index
          : selected;
      }, -1);
      if (underTopIndex >= 0 && current > 0) {
        targetSetIndex = underTopIndex;
        targets[underTopIndex] = Math.min(max, Math.max(min, (targets[underTopIndex] ?? min) + 1));
      }
      if (isJump && activeRecommendation?.fromWeight != null) jumpFromKg = toKg(activeRecommendation.fromWeight, latest.session.unit);
      const totalDone = latestSets.length;
      const rpeSets = latestSets.filter((set) => set.rpe != null);
      const rpeText = rpeSets.length
        ? ` RPE registrado: ${fmtN(rpeSets.reduce((sum, set) => sum + num(set.rpe), 0) / rpeSets.length, 1)}.`
        : '';
      basis = `Mantén ${current > 0 ? `${fmtN(current)} ${unitLabel(opts.unit)}` : 'la carga actual'}: objetivo ${repsLabel(targets[targetSetIndex ?? 0] ?? startReps)} en la serie ${targetSetIndex === undefined ? '1' : String(targetSetIndex + 1)}; hiciste ${totalDone}/${count} series y ${belowMin} quedaron bajo ${min} reps.${rpeText}`;
    }
  }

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
