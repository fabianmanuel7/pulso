import { isTimedEntry, sessionDate, setKg } from '@/domain/analytics';
import { GROUPS } from '@/domain/data';
import { diffDays, iso } from '@/domain/dates';
import type { Exercise, Session, Settings } from '@/domain/types';
import { fromKg, prettyWeight } from '@/domain/units';

export interface ProactiveSignal {
  id: string;
  kind: 'return' | 'deload' | 'decline' | 'plateau' | 'group';
  title: string;
  evidence: string;
  question: string;
}

interface Input {
  sessions: readonly Session[];
  exercises: readonly Exercise[];
  settings: Pick<Settings, 'units'>;
  todayIso: string;
}

interface Sample {
  date: string;
  variant: string;
  sets: { kg: number; reps: number }[];
  hard: boolean;
  effort: number | null;
}

/** Señales locales para abrir una conversación. No modifica el plan ni lee notas. */
export function proactiveSignals({
  sessions,
  exercises,
  settings,
  todayIso,
}: Input): ProactiveSignal[] {
  const catalog = new Map(exercises.map((ex) => [ex.id, ex]));
  const days = new Set<string>();
  const groupedDays = new Set<string>();
  const groups = new Map<string, Set<string>>();
  const tracks = new Map<string, Sample[]>();
  const history = sessions
    .filter((s) => !s.demo && s.source !== 'demo')
    .map((s) => ({ s, date: sessionDate(s) }))
    .filter(
      ({ date }) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= todayIso && iso(date) === date,
    )
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const { s, date } of history) {
    for (const entry of s.entries) {
      const done = entry.sets.filter((set) => set.done && set.reps > 0);
      const ex = catalog.get(entry.exId);
      const group = ex?.group ?? entry.group;
      if (done.length) {
        days.add(date);
        if (group) {
          groupedDays.add(date);
          const dates = groups.get(group) ?? new Set<string>();
          dates.add(date);
          groups.set(group, dates);
        }
      }
      if (!ex || !ex.allowed || ex.type === 'cardio' || ex.type === 'movilidad') continue;
      const timed = isTimedEntry(entry);
      const plan = s.plan?.find((item) => item.exId === ex.id);
      const sets = done.map((set) => ({ kg: setKg(set, s.unit), reps: set.reps }));
      const feedback = entry.adaptation?.feedback;
      if (
        feedback === 'time' ||
        s.partial ||
        !sets.length ||
        sets.length !== entry.sets.length ||
        (s.unit !== 'kg' && s.unit !== 'lb') ||
        timed !== !!ex.tags?.includes('isometrico') ||
        done.some((set, i) => (set.setIndex ?? i) !== i) ||
        (!ex.bw && !timed && sets.some((set) => set.kg <= 0)) ||
        (plan?.sets && sets.length !== plan.sets)
      ) {
        tracks.delete(ex.id);
        continue;
      }
      const samples = tracks.get(ex.id) ?? [];
      const effort = done.every((set) => set.rpe != null)
        ? Math.max(...done.map((set) => set.rpe ?? 0))
        : null;
      samples.push({
        date,
        variant: JSON.stringify([
          plan?.sets,
          plan?.repMin,
          plan?.repMax,
          plan?.rest ?? entry.restSec,
          Boolean(entry.superset ?? plan?.superset),
          sets.length,
        ]),
        sets,
        effort,
        hard: feedback === 'difficulty' || done.some((set) => (set.rpe ?? 0) >= 9),
      });
      tracks.set(ex.id, samples);
    }
  }
  const dates = [...days];
  if (dates.length < 2) return [];
  const last = dates[dates.length - 1];
  const previous = dates[dates.length - 2];
  const paused = diffDays(todayIso, last) >= 14;
  if (paused || (diffDays(todayIso, last) <= 3 && diffDays(last, previous) >= 14)) {
    const start = paused ? last : previous;
    const end = paused ? todayIso : last;
    return [
      {
        id: `return:${start}`,
        kind: 'return',
        title: 'Retomar después de una pausa',
        evidence: `${diffDays(end, start)} días entre ${start} y ${end}, sin series completadas registradas entre ambas fechas.`,
        question:
          '¿Cómo puedo retomar de forma gradual según cómo me sienta y el tiempo que tenga?',
      },
    ];
  }

  const trends: ProactiveSignal[] = [];
  const ordered = [...tracks.entries()].sort(([, a], [, b]) =>
    b[b.length - 1].date.localeCompare(a[a.length - 1].date),
  );
  for (const [id, samples] of ordered) {
    const [a, b, c] = samples.slice(-3);
    if (
      !c ||
      a.variant !== b.variant ||
      b.variant !== c.variant ||
      a.date === b.date ||
      b.date === c.date ||
      diffDays(todayIso, c.date) > 7 ||
      diffDays(b.date, a.date) >= 14 ||
      diffDays(c.date, b.date) >= 14
    )
      continue;
    // La tolerancia absorbe el redondeo de una conversión kg/lb.
    const same = (x: Sample, y: Sample) =>
      x.sets.every(
        ({ kg, reps }, i) => Math.abs(kg - y.sets[i].kg) < 0.05 && reps === y.sets[i].reps,
      );
    const lower = (x: Sample, y: Sample) =>
      x.sets.every(({ kg, reps }, i) => y.sets[i].kg <= kg + 0.05 && y.sets[i].reps <= reps) &&
      x.sets.some(
        ({ kg, reps }, i) => (kg > 0 && y.sets[i].kg <= kg * 0.975) || y.sets[i].reps < reps,
      );
    const stable =
      same(a, b) &&
      same(b, c) &&
      same(a, c) &&
      !(a.effort !== null && c.effort !== null && c.effort < a.effort);
    if (!stable && !(lower(a, b) && lower(b, c))) continue;
    const kind = stable ? 'plateau' : b.hard && c.hard ? 'deload' : 'decline';
    const ex = catalog.get(id)!;
    const name = ex.name;
    const timed = ex.tags?.includes('isometrico');
    const describe = (sample: Sample) =>
      sample.sets
        .map((set) => {
          const load =
            set.kg > 0 ? prettyWeight(fromKg(set.kg, settings.units), settings.units) + ' × ' : '';
          return load + set.reps + (timed ? ' s' : ex.bw ? ' reps' : '');
        })
        .join(', ');
    const evidence = stable
      ? `Mismas series en 3 días de entrenamiento (${a.date} a ${c.date}): ${describe(c)}.`
      : [a, b, c].map((sample) => `${sample.date} · ${describe(sample)}`).join(' → ');
    trends.push({
      id: `${kind}:${id}:${c.date}`,
      kind,
      title: stable ? `${name} sin cambios` : `Dos bajadas seguidas en ${name}`,
      evidence:
        evidence +
        (kind === 'deload'
          ? ' Registraste esfuerzo alto o dificultad en las dos últimas sesiones.'
          : ''),
      question: stable
        ? '¿Cómo puedo distinguir si conviene mantener la marca o probar una progresión pequeña?'
        : kind === 'deload'
          ? '¿Qué señales de recuperación debería revisar antes de valorar una descarga?'
          : '¿Qué debería revisar para saber si hay fatiga o si el cambio encaja con mi plan?',
    });
  }

  const priority = { deload: 0, decline: 1, plateau: 2, group: 3, return: 4 };
  trends.sort((a, b) => priority[a.kind] - priority[b.kind]);
  for (const { key, label } of GROUPS) {
    const trained = [...(groups.get(key) ?? [])];
    if (!exercises.some((ex) => ex.group === key && ex.allowed)) continue;
    if (trained.length < 2 || key === 'cardio' || key === 'movilidad') continue;
    const latest = trained[trained.length - 1];
    const gap = diffDays(todayIso, latest);
    const since = [...groupedDays].filter((date) => date > latest).length;
    if (
      gap >= 14 &&
      gap <= 42 &&
      since >= 3 &&
      diffDays(latest, trained[trained.length - 2]) < 14
    ) {
      trends.push({
        id: `group:${key}:${latest}`,
        kind: 'group',
        title: `${label} lleva ${gap} días sin registro directo`,
        evidence: `Último registro el ${latest}. Después entrenaste otros grupos en ${since} días distintos.`,
        question: '¿Cómo puedo revisar si me conviene incluir este grupo en mi semana?',
      });
    }
  }
  return trends;
}
