/** Memoria deportiva derivada de sesiones; nunca lee notas o estado global. */
import { e1rm, sessionDate, setKg, setsOf, volumeOf } from '@/domain/analytics';
import { GROUPS } from '@/domain/data';
import { addDays, diffDays } from '@/domain/dates';
import { fmtN, fmtVol } from '@/domain/format';
import { num } from '@/domain/num';
import { fromKg, unitLabel } from '@/domain/units';
import type { Exercise, RoutineItem, Session, Unit } from '@/domain/types';
import type { CoachRoutine } from './types';

interface Sample {
  date: string;
  sets: { weight: number | null; reps: number; rpe?: number | null }[];
  best: number;
  variant: string;
  feedback?: 'time' | 'difficulty';
  recommendation?: { weight: number | null; reps: number }[];
}
interface Track { exId: string; name: string; variant: string; range: string; dates: string[]; samples: Sample[] }

const kgLabel = (kg: number | null, unit: Unit): string =>
  kg === null ? 'sin peso' : `${fmtN(fromKg(kg, unit), 2)} ${unitLabel(unit)}`;
const setLabel = (set: { weight: number | null; reps: number }, unit: Unit): string =>
  `${kgLabel(set.weight, unit)}×${fmtN(set.reps)}`;

function prescription(session: Session, exId: string, routines: readonly CoachRoutine[]): RoutineItem | undefined {
  const snap = session.plan?.find((item) => item.exId === exId);
  if (snap) return snap;
  return routines.find((routine) => routine.id === session.routineId)?.items.find((item) => item.exId === exId);
}

function variantOf(item: RoutineItem | undefined): { key: string; label: string } {
  if (!item) return { key: 'sin-prescripcion', label: 'sin prescripción guardada' };
  const hasRange = Number.isFinite(item.repMin) || Number.isFinite(item.repMax);
  const range = hasRange ? `${num(item.repMin)}-${num(item.repMax)}` : 'rango s/d';
  const sets = Number.isFinite(item.sets) ? num(item.sets) : null;
  return { key: `${sets ?? '?'}:${range}`, label: `${sets ?? '?'}×${range}` };
}

function recommendationResult(sample: Sample, unit: Unit, previousBest?: number): string {
  if (!sample.recommendation?.length) return '';
  const matched = sample.sets.filter((actual, index) => {
    const recommended = sample.recommendation?.[index];
    return recommended && actual.weight === recommended.weight && actual.reps === recommended.reps;
  }).length;
  const suggestedBest = Math.max(...sample.recommendation.map((set) => e1rm(set.weight ?? 0, set.reps)));
  const intent = previousBest !== undefined && suggestedBest > previousBest + 0.05 ? 'intento de progresión; ' : 'ajuste recomendado; ';
  return `; ${intent}recomendó ${sample.recommendation.slice(0, 12).map((set) => setLabel(set, unit)).join(', ')} y se registraron ${matched}/${sample.recommendation.length} series iguales`;
}

/** Resume tendencias por variante y carga de perfil sin incorporar texto privado. */
export function buildLongitudinalMemory(
  sessions: readonly Session[],
  exercises: readonly Exercise[],
  routines: readonly CoachRoutine[],
  todayIso: string,
  unit: Unit,
  maxTracks = 16,
): string[] {
  const map = new Map<string, Track>();
  const ordered = sessions.filter(session => sessionDate(session) && sessionDate(session) <= todayIso && !session.demo)
    .sort((a,b) => sessionDate(a).localeCompare(sessionDate(b)) || String(a.startedAt).localeCompare(String(b.startedAt)));
  for (const session of ordered) {
    for (const entry of session.entries) {
      const done = entry.sets.filter((set) => set.done && num(set.reps) > 0);
      if (!done.length) continue;
      const variant = variantOf(prescription(session, entry.exId, routines));
      const key = `${entry.exId}\u0000${variant.key}`;
      let track = map.get(key);
      if (!track) {
        track = { exId: entry.exId, name: entry.name ?? exercises.find((ex) => ex.id === entry.exId)?.name ?? entry.exId, variant: variant.label, range: variant.key, dates: [], samples: [] };
        map.set(key, track);
      }
      const sets = done.map((set) => ({ weight: set.weight === null ? null : setKg(set, session.unit), reps: num(set.reps), rpe: set.rpe }));
      const weighted = done.map((set) => e1rm(setKg(set, session.unit), set.reps));
      const adaptation = entry.adaptation;
      track.dates.push(sessionDate(session));
      track.samples.push({
        date: sessionDate(session), sets,
        best: Math.max(...weighted), variant: variant.label,
        ...(adaptation?.feedback ? { feedback: adaptation.feedback } : {}),
        ...(adaptation?.recommended?.sets?.length ? {
          recommendation: adaptation.recommended.sets.map((set) => ({ weight: set.weight === null ? null : setKg({ weight: set.weight, reps: set.reps, done: true }, session.unit), reps: num(set.reps) })),
        } : {}),
      });
    }
  }

  const lines: string[] = [];
  const tracks = [...map.values()].sort((a, b) => b.samples[b.samples.length - 1].date.localeCompare(a.samples[a.samples.length - 1].date)).slice(0, Math.max(0, maxTracks));
  if (tracks.length) {
    lines.push('Tendencia por ejercicio y variante prescrita (separadas por series/rango; sin mezclar):');
    for (const track of tracks) {
      const samples = track.samples;
      const first = samples[0], last = samples[samples.length - 1];
      const firstValue = fromKg(first.best, unit), lastValue = fromKg(last.best, unit);
      const weighted = firstValue > 0 && lastValue > 0;
      const trend = !weighted ? 'comparar repeticiones o tiempo, sin e1RM comparable' : samples.length < 2 ? 'una sola sesión' : lastValue > firstValue + 0.05 ? `mejora de e1RM ${fmtN(firstValue, 1)}→${fmtN(lastValue, 1)} ${unitLabel(unit)}` : lastValue < firstValue - 0.05 ? `baja de e1RM ${fmtN(firstValue, 1)}→${fmtN(lastValue, 1)} ${unitLabel(unit)}` : 'e1RM similar entre primera y última';
      const recent = samples.slice(-3).reverse().map((sample) => {
        const index = samples.indexOf(sample);
        return `${sample.date} [${sample.sets.slice(0, 12).map((set) => setLabel(set, unit) + (set.rpe ? ` RPE ${set.rpe}` : '')).join(', ')}${sample.feedback ? `; feedback: ${sample.feedback === 'time' ? 'tiempo' : 'dificultad'}` : ''}${recommendationResult(sample, unit, index > 0 ? samples[index - 1].best : undefined)}]`;
      }).join(' · ');
      const pauses = samples.slice(1).map((sample, index) => diffDays(sample.date, samples[index].date)).filter((days) => days >= 14);
      const flat = weighted && samples.length >= 3 && samples.slice(-3).every(sample => sample.feedback !== 'time') && Math.max(...samples.slice(-3).map((sample) => sample.best)) - Math.min(...samples.slice(-3).map((sample) => sample.best)) < 0.05;
      const stagnant = flat ? '; últimas 3 sesiones sin cambio de e1RM apreciable' : '';
      const pauseText = pauses.length ? `; pausa de ${Math.max(...pauses)} días entre sesiones comparables` : '';
      lines.push(`- ${track.name} [${track.variant}]: ${samples.length} sesiones (${first.date}→${last.date}), ${trend}${stagnant}${pauseText}; últimas series: ${recent}`);
    }
  } else lines.push('Sin sesiones registradas todavía.');

  const cutoffWeek = addDays(todayIso, -6);
  const cutoffMonth = addDays(todayIso, -29);
  const recentWeek = ordered.filter((session) => sessionDate(session) >= cutoffWeek && sessionDate(session) <= todayIso);
  const recentMonth = ordered.filter((session) => sessionDate(session) >= cutoffMonth && sessionDate(session) <= todayIso);
  const totalsLine = (label: string, group: readonly Session[]) => `${label}: ${group.length} sesiones, ${group.reduce((n, session) => n + setsOf(session), 0)} series, ${fmtVol(group.reduce((n, session) => n + volumeOf(session), 0))} kg`;
  lines.push(`Perfil reciente: ${totalsLine('7 días', recentWeek)}; ${totalsLine('30 días', recentMonth)}.`);

  const groups = GROUPS.map((group) => {
    const ids = new Set(exercises.filter((ex) => ex.group === group.key).map((ex) => ex.id));
    let last: string | null = null;
    let sets7 = 0;
    for (const session of ordered) {
      const count = session.entries.filter((entry) => ids.has(entry.exId) || entry.group === group.key).reduce((n, entry) => n + entry.sets.filter((set) => set.done).length, 0);
      if (count && (!last || sessionDate(session) > last)) last = sessionDate(session);
      if (count && sessionDate(session) >= cutoffWeek && sessionDate(session) <= todayIso) sets7 += count;
    }
    if (!last && !sets7) return '';
    return `${group.label}: ${last ? `${diffDays(todayIso, last)} días desde estímulo` : 'sin estímulo identificado'}, ${sets7} series/7d`;
  }).filter(Boolean);
  if (groups.length) lines.push(`Recuperación orientativa por grupo (tiempo desde el último estímulo y series recientes; no es una medida fisiológica): ${groups.join('; ')}.`);
  return lines.map(line => line.length > 800 ? line.slice(0, 799) + '…' : line);
}
