import { ExerciseGuidePreview } from './ExerciseGuidePreview';
import { useId, useMemo, useRef, useState } from 'preact/hooks';

import { go } from '@/app/router';
import { isTimedEntry, sessionDate } from '@/domain/analytics';
import { resolveExercise } from '@/domain/data';
import { addDays, label as dateLabel, parse, startOfWeek, today } from '@/domain/dates';
import { fmtMmss, fmtN, fmtVol } from '@/domain/format';
import { norm } from '@/domain/text';
import type { ActiveSession, Session, Unit } from '@/domain/types';
import { fromKg, toKg, unitLabel } from '@/domain/units';
import { active, exercises, sessions, settings } from '@/state/store';
import { pickExercise, pickedExercise } from '@/state/progress';

import { LineChart, ProgressCharts } from './charts';
import { Icon } from './Icon';
import { LastStimulus } from './LastStimulus';
import { PrTableButton } from './PrTableModal';
import { SessionHistory } from './SessionHistory';
import { RecoveryMap } from './RecoveryMap';
import { SegToggle } from './kit';
import { MuscleFigure } from './MuscleFigure';
import {
  currentWeekSummary,
  compareExerciseSessions,
  type ExerciseComparisonPair,
  exerciseProgressSummary,
  historyExerciseIds,
  latestRecords,
  muscleWeekMap,
  type ExerciseSessionComparison,
  type ExerciseComparisonSet,
} from './progress-helpers';

import '../styles/progreso.css';

function exerciseName(id: string): string {
  const known = resolveExercise(exercises.value, id);
  if (known) return known.name;
  for (const session of sessions.value) {
    const entry = session.entries.find((item) => item.exId === id && item.name);
    if (entry?.name) return entry.name;
  }
  return id;
}

function loadLabel(weight: number | null, source: Unit, units: Unit, bodyweight: boolean): string {
  if (bodyweight && (weight === null || weight === 0)) return 'Peso corporal';
  if (weight === null) return 'Sin carga registrada';
  return `${fmtN(fromKg(toKg(weight, source), units))} ${unitLabel(units)}`;
}

function setLabel(set: { weight: number | null; reps: number }, source: Unit, units: Unit, bodyweight: boolean, timed=false) {
  if (timed)
    return (
      (set.weight ? loadLabel(set.weight, source, units, bodyweight) + ' × ' : '') +
      fmtN(set.reps, 0) +
      ' s'
    );
  const load = loadLabel(set.weight, source, units, bodyweight);
  return `${load} × ${fmtN(set.reps, 0)}`;
}

function EmptyAction({ workoutActive = false }: { workoutActive?: boolean }) {
  return (
    <div class="pg2-empty-action">
      <Icon name="chart" />
      <div class="pg2-empty-title">Aún no hay entrenamientos registrados</div>
      <div class="tiny muted">
        Tu semana, tus récords y la evolución por ejercicio aparecerán aquí después de entrenar.
      </div>
      {!workoutActive ? <button type="button" class="btn primary" onClick={() => go('hoy')}>
        Ir a entrenar
      </button> : null}
    </div>
  );
}

function WeekMuscleMap() {
  const sourceSessions = sessions.value;
  const currentWorkout = active.value;
  const weekStart = startOfWeek(today());
  const [mode, setMode] = useState('series');
  const recovery = mode === 'recovery';
  const rows = recovery ? [] : muscleWeekMap(sourceSessions, exercises.value, weekStart, addDays(weekStart, 6), currentWorkout);
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const total = rows.reduce((sum, row) => sum + row.sets, 0);
  const chosen = rows.find((row) => row.key === selected) ?? rows[0];
  const max = Math.max(1, ...rows.map((row) => row.sets));
  return (
    <section class="card pg2-muscle-map">
      <div class="row between mb-s">
        <h2>Mapa muscular</h2>
        {!recovery && (rows.length ? (
          <button type="button" class="pg2-muscle-total" aria-expanded={expanded}
            aria-label={`${total} ${total === 1 ? 'serie' : 'series'} por grupo muscular`}
            onClick={() => setExpanded(!expanded)}>
            {total} {total === 1 ? 'serie' : 'series'}
            <Icon name={expanded ? 'chev-u' : 'chev-d'} />
          </button>
        ) : <span class="tiny muted">0 series</span>)}
      </div>
      <SegToggle label="Vista del mapa muscular" value={mode} onChange={setMode}
        options={[{value: 'series', label: 'Series'}, {value: 'recovery', label: 'Recuperación'}]} />
      {recovery && <div class="tiny muted mt-s">Recuperación orientativa · Último día por grupo</div>}
      {recovery ? <RecoveryMap sessions={sourceSessions} exercises={exercises.value} active={currentWorkout} /> : rows.length ? <>
        <MuscleFigure rows={rows} selected={expanded ? chosen?.key : undefined}
          onSelect={(key) => { setSelected(key); setExpanded(true); }} />
        {expanded && <>
        <div class="pg2-muscle-groups" role="group" aria-label="Seleccionar grupo muscular">
          {rows.map((row) => (
            <button key={row.key} type="button" class={`pg2-muscle-group${chosen?.key === row.key ? ' is-selected' : ''}`}
              aria-pressed={chosen?.key === row.key} onClick={() => setSelected(row.key)}>
              <span class="pg2-muscle-label"><i style={{ backgroundColor: row.color }} />{row.label}</span>
              <span class="pg2-muscle-meter"><i style={{ width: `${Math.max(10, row.sets / max * 100)}%`, backgroundColor: row.color }} /></span>
              <strong>{row.sets}</strong>
            </button>
          ))}
        </div>
        {chosen ? <div class="pg2-muscle-detail" aria-live="polite">
          <strong>{chosen.label} · {chosen.sets} {chosen.sets === 1 ? 'serie' : 'series'}</strong>
          <div>{chosen.exercises.map((item) => <span key={item.id}>{item.name} <b>{item.sets}</b></span>)}</div>
        </div> : null}
        </>}
      </> : <div class="pg2-section-empty">Cuando marques series como hechas, verás aquí los grupos trabajados.</div>}
    </section>
  );
}

function ActiveWorkoutStatus({ workout }: { workout: ActiveSession }) {
  const done = workout.entries.reduce((sum, entry) => sum + entry.sets.filter((set) => set.done).length, 0);
  const total = workout.entries.reduce((sum, entry) => sum + entry.sets.length, 0);
  return <section class="card pg2-active-progress" role="status">
    <span class="pg2-active-dot" aria-hidden="true" />
    <div><strong>Sesión en curso</strong><span>{workout.name} · {done} de {total} series completadas</span></div>
    <button type="button" class="btn sm" onClick={() => go('hoy')}>Continuar</button>
  </section>;
}

function WeekCard() {
  const week = currentWeekSummary(sessions.value, today());
  const start = startOfWeek(today());
  const end = addDays(start, 6);
  return (
    <section class="card pg2-week">
      <div class="row between mb-s">
        <h2>Esta semana</h2>
        <span class="tiny muted">
          {new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' }).formatRange(parse(start), parse(end))}
        </span>
      </div>
      {week.sessions ? (
        <div class="pg2-week-stats">
          <div>
            <strong>{fmtN(week.sessions, 0)}</strong>
            <span>sesiones</span>
          </div>
          <div>
            <strong>{fmtN(week.sets, 0)}</strong>
            <span>series</span>
          </div>
          <div>
            <strong>
              {fmtVol(week.volume).replace(/k$/, ' mil')} kg
            </strong>
            <span>volumen</span>
          </div>
        </div>
      ) : (
        <div class="pg2-section-empty">Sin sesiones esta semana</div>
      )}
    </section>
  );
}

function RecentRecords({ onSelect }: { onSelect: (id: string) => void }) {
  const records = latestRecords(sessions.value, 3);
  return (
    <section class="card">
      <h2 class="mb-s">Últimos récords</h2>
      {records.length ? (
        <div class="pg2-record-list">
          {records.map((record) => (
            <button
              type="button"
              class="pg2-record"
              key={record.exId}
              onClick={() => onSelect(record.exId)}
            >
              <span class="pg2-record-name">{exerciseName(record.exId)}</span>
              <span class="pg2-record-value">
                {fmtN(record.weight)} kg × {fmtN(record.reps, 0)}
              </span>
              <span class="tiny muted">{dateLabel(record.date, 'medium')}</span>
            </button>
          ))}
        </div>
      ) : (
        <div class="pg2-section-empty">
          Completa una serie con peso para registrar tu primer récord.
        </div>
      )}
      <PrTableButton onPick={onSelect} />
    </section>
  );
}

function latestLoggedExercise(list: readonly Session[]): string | null {
  let latest: { id: string; date: string; ms: number; sessionId: string } | undefined;
  for (const session of list) {
    const entry = session.entries.find((item) => item.sets.some((set) => set.done && set.reps > 0));
    if (!entry) continue;
    const date = sessionDate(session);
    const ms = Date.parse(session.endedAt ?? session.startedAt) || 0;
    if (!latest || date > latest.date || (date === latest.date &&
      (ms > latest.ms || (ms === latest.ms && session.id > latest.sessionId)))) {
      latest = { id: entry.exId, date, ms, sessionId: session.id };
    }
  }
  return latest?.id ?? null;
}

type SetRow = {
  key: string;
  set: ExerciseComparisonSet;
  previous?: ExerciseComparisonSet;
  latest?: ExerciseComparisonSet;
  delta?: number;
};

function comparisonRows({ latest, previous, repsDelta }: ExerciseComparisonPair): SetRow[] {
  const rows = new Map<string, SetRow>();
  const add = (sets: ExerciseComparisonSet[], side: 'previous' | 'latest') => {
    const duplicates = new Map<string, number>();
    for (const [index, set] of sets.entries()) {
      const position = `${set.occurrence}:${set.setIndex}`;
      const ordinal = duplicates.get(position) ?? 0;
      duplicates.set(position, ordinal + 1);
      const key = `${position}:${ordinal}`;
      const row = rows.get(key) ?? { key, set };
      row[side] = set;
      if (side === 'latest' && repsDelta) row.delta = repsDelta[index];
      rows.set(key, row);
    }
  };
  add(previous?.sets ?? [], 'previous');
  add(latest.sets, 'latest');
  return [...rows.values()].sort((a, b) =>
    a.set.occurrence - b.set.occurrence || a.set.setIndex - b.set.setIndex,
  );
}

function signed(value: number): string {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${fmtN(Math.abs(value), 0)}`;
}

function ExerciseComparison({
  timed,
  comparison,
  bodyweight,
  units,
}: {
  timed:boolean;
  comparison: ExerciseSessionComparison;
  bodyweight: boolean;
  units: Unit;
}) {
  const [useComparable, setUseComparable] = useState(false);
  const alternative = useComparable ? comparison.comparable : null;
  const { latest } = comparison;
  const { previous, repsDelta } = alternative ?? comparison;
  const total = repsDelta?.reduce((sum, value) => sum + value, 0);
  const first = latest.sets[0];
  const uniform = first && latest.sets.every(({ weight }) =>
    bodyweight && (first.weight ?? 0) === 0
      ? (weight ?? 0) === 0
      : weight !== null && first.weight !== null &&
        Math.abs(toKg(weight, latest.unit) - toKg(first.weight, latest.unit)) < 0.01,
  );
  const duration = (sets: readonly ExerciseComparisonSet[]) =>
    fmtMmss(sets.reduce((sum, set) => sum + set.reps, 0));
  const headline =
    timed && total !== undefined
      ? `${signed(total)} s`
      : !previous
        ? 'Primera sesión'
        : total === undefined
          ? 'Sin cambio comparable'
          : total === 0
            ? repsDelta?.every((delta) => delta === 0)
              ? 'Mismas reps'
              : 'Mismo total de reps'
            : `${signed(total)} reps`;
  const detail = !previous
    ? 'Repite este ejercicio para poder comparar.'
    : repsDelta
      ? uniform && first ? `Misma carga · ${loadLabel(first.weight, latest.unit, units, bodyweight)}` : 'Misma carga por serie'
      : 'Cambió la carga o las series registradas, o falta un dato de carga.';
  const rows = comparisonRows({ latest, previous, repsDelta });
  const repeat = rows.some(({ set }) => set.occurrence > 0);
  const cell = (set: ExerciseComparisonSet | undefined, unit: Unit) => {
    if (!set) return <span aria-label="Sin serie registrada">—</span>;
    return <>
      {!repsDelta || !uniform ? <small>{loadLabel(set.weight, unit, units, bodyweight)}</small> : null}
      <span>{fmtN(set.reps, 0)}{timed ? ' s' : !repsDelta || !uniform ? ' reps' : ''}</span>
    </>;
  };
  return (
    <>
      {comparison.comparable ? (
        <div class="pg2-reference" role="group" aria-label="Comparar la última sesión con">
          <span aria-hidden="true">Comparar con</span>
          <button type="button" aria-pressed={!alternative} onClick={() => setUseComparable(false)}>Sesión anterior</button>
          <button type="button" aria-pressed={!!alternative} onClick={() => setUseComparable(true)}>Última comparable</button>
        </div>
      ) : null}
      <div class={`pg2-comparison-lead${timed?' pg2-duration':''}`}>
        <div>
          <div class="pg2-comparison-eyebrow">{alternative ? 'Frente a la última comparable' : previous ? 'Últimas dos sesiones' : 'Última sesión'}</div>
          <div aria-live="polite" aria-atomic="true">
            <strong class={total !== undefined && total > 0 ? 'pg2-gain' : undefined}>{headline}</strong>
            <p>{timed && repsDelta ? `en ${latest.sets.length} ${latest.sets.length===1?'serie':'series'}`:detail}</p>
            {timed && repsDelta && uniform && first?.weight ? <p>{detail}</p>:null}
            {previous && !repsDelta && !comparison.comparable ? <p>No hay una sesión anterior con las mismas cargas y series.</p> : null}
          </div>
        </div>
        {timed?<div class="pg2-totals"><b>{previous && duration(previous.sets)+' → '}{duration(latest.sets)}</b><p>Tiempo total</p></div>:<span class="pg2-comparison-icon" aria-hidden="true"><Icon name="chart" /></span>}
      </div>
      <table class="pg2-comparison-series" aria-label={timed?'Segundos por serie':'Repeticiones por serie'}>
        <thead>
          <tr>
            <th scope="col">Serie</th>
            {previous ? <th scope="col">{alternative ? 'Comparable' : 'Anterior'}<time dateTime={previous.date}>{dateLabel(previous.date, 'medium')}</time></th> : null}
            <th scope="col">Última<time dateTime={latest.date}>{dateLabel(latest.date, 'medium')}</time></th>
            {repsDelta ? <th scope="col">Cambio</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, set, previous: before, latest: now, delta }) => (
            <tr key={key}>
              <th scope="row">
                {repeat ? <small>Bloque {set.occurrence + 1}</small> : null}
                S{set.setIndex + 1}
              </th>
              {previous ? <td>{cell(before, previous.unit)}</td> : null}
              <td class="pg2-comparison-today">{cell(now, latest.unit)}</td>
              {delta !== undefined ? <td><span class={delta > 0 ? 'pg2-comparison-change pg2-gain' : 'pg2-comparison-change'}>{signed(delta)}{timed?' s':''}</span></td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function ExerciseProgress() {
  const list = sessions.value;
  const library = exercises.value;
  const units = settings.value.units;
  const selectId = useId();
  const options = useMemo(() => {
    const byId = new Map(library.map((exercise) => [exercise.id, exercise]));
    const savedNames = new Map<string, string>();
    for (const session of list) {
      for (const entry of session.entries) {
        if (entry.name && !savedNames.has(entry.exId)) savedNames.set(entry.exId, entry.name);
      }
    }
    const holds = new Set(list.flatMap((s) => s.entries.filter(isTimedEntry).map((e) => e.exId)));
    const names = new Map<string, number>();
    const items = historyExerciseIds(list).map((id) => {
      const exercise = byId.get(id);
      const name = exercise?.name ?? resolveExercise(library, id)?.name ?? savedNames.get(id) ?? id;
      const nameKey = norm(name);
      names.set(nameKey, (names.get(nameKey) ?? 0) + 1);
      return { id, name, nameKey, timed:holds.has(id)||!!exercise?.tags?.includes('isometrico'),bodyweight: exercise?.bw === true };
    });
    return items
      .map((item) => ({ ...item, label: (names.get(item.nameKey) ?? 0) > 1 ? `${item.name} · ${item.id}` : item.name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id));
  }, [list, library]);
  const recent = useMemo(() => latestLoggedExercise(list), [list]);
  const selected = options.find(({ id }) => id === pickedExercise.value) ??
    options.find(({ id }) => id === recent) ?? options[0];
  const stats = useMemo(() => selected ? exerciseProgressSummary(list, selected.id,selected.timed) : null, [list, selected]);
  const comparison = useMemo(
    () => selected ? compareExerciseSessions(list, selected.id, selected.bodyweight) : null,
    [list, selected],
  );
  const repsOnly = stats ? stats.best.e1rm <= 0 : false;
  const chartPoints = repsOnly
    ? (stats?.repsTrend ?? []).slice(-8).map((point) => ({ label: dateLabel(point.date, 'short'), value: point.reps }))
    : (stats?.trend ?? []).filter((point) => point.e1rm > 0).slice(-8)
        .map((point) => ({ label: dateLabel(point.date, 'short'), value: fromKg(point.e1rm, units) }));

  return (
    <>
      <section class="card pg2-comparison">
        {options.length ? (
          <>
            <div class="row">
              {selected && (
                <ExerciseGuidePreview
                  exerciseId={selected.id}
                  name={selected.name}
                  className="history-thumb"
                />
              )}
              <div class="grow">
                <label class="pg2-comparison-label" for={selectId}>
                  Comparar ejercicio
                </label>
                <div class="pg2-comparison-select">
                  <select
                    id={selectId}
                    class="input"
                    data-progress-picker
                    value={selected?.id ?? ''}
                    onChange={(event) => pickExercise(event.currentTarget.value)}
                  >
                    {options.map(({ id, label }) => (
                      <option value={id} key={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" />
                  </svg>
                </div>
              </div>
            </div>
          </>
        ) : (
          <h2>Comparar ejercicio</h2>
        )}
        {selected && comparison ? (
          <ExerciseComparison
            timed={selected.timed}
            key={selected.id}
            comparison={comparison}
            bodyweight={selected.bodyweight}
            units={units}
          />
        ) : (
          <div class="pg2-section-empty" role="status">
            Aún no hay series registradas para comparar.
          </div>
        )}
      </section>
      {selected && stats ? (
        <section class="card pg2-comparison-trend">
          <div class="pg2-comparison-trend-head">
            <div>
              <h2>Evolución</h2>
              <span>
                {selected.timed
                  ? 'Mejor serie de cada sesión'
                  : repsOnly
                    ? 'Reps por sesión'
                    : `1RM estimado · ${unitLabel(units)}`}
              </span>
            </div>
            <div class="pg2-comparison-personal">
              <span>Mejor serie</span>
              <strong>
                {setLabel(stats.best, 'kg', units, selected.bodyweight, selected.timed)}
              </strong>
            </div>
          </div>
          {stats.latest.weight !== stats.best.weight || stats.latest.reps !== stats.best.reps ? (
            <div class="pg2-comparison-latest tiny muted">
              Mejor serie de la última sesión:{' '}
              {setLabel(stats.latest, 'kg', units, selected.bodyweight, selected.timed)}
            </div>
          ) : null}
          {chartPoints.length ? (
            <LineChart
              series={[
                {
                  name: selected.timed ? 'Segundos' : repsOnly ? 'Repeticiones' : '1RM estimado',
                  color: 'var(--accent)',
                  points: chartPoints,
                },
              ]}
              format={selected.timed ? 'seconds' : repsOnly ? 'n' : 'w'}
              height={112}
              ariaLabel={`Evolución de ${selected.name}`}
            />
          ) : (
            <div class="pg2-section-empty">Sin datos para mostrar la evolución.</div>
          )}
        </section>
      ) : null}
    </>
  );
}

const PROGRESS_TABS = [
  { id: 'week', label: 'Resumen' },
  { id: 'exercise', label: 'Ejercicios' },
  { id: 'history', label: 'Historial' },
] as const;
type ProgressTab = (typeof PROGRESS_TABS)[number]['id'];

export function ProgressView() {
  const [activeTab, setActiveTab] = useState<ProgressTab>('week');
  const scope = useId();
  const root = useRef<HTMLDivElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const title = <h1 class="h1">Progreso</h1>;

  const selectRecord = (id: string): void => {
    pickExercise(id);
    setActiveTab('exercise');
    requestAnimationFrame(() => root.current?.querySelector<HTMLSelectElement>('[data-progress-picker]')?.focus());
  };

  if (!sessions.value.length) return <div class="pg2-view">
    {title}
    {active.value ? <><ActiveWorkoutStatus workout={active.value} /><WeekMuscleMap /></> : null}
    <EmptyAction workoutActive={!!active.value} />
  </div>;

  return (
    <div class="pg2-view" ref={root}>
      {title}
      <div class="pg2-progress-tabs" role="tablist" aria-label="Vistas de progreso">
        {PROGRESS_TABS.map(({ id, label }, index) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${scope}-tab-${id}`}
            aria-selected={id === activeTab}
            aria-controls={`${scope}-panel-${id}`}
            tabIndex={id === activeTab ? 0 : -1}
            ref={(button) => { buttons.current[index] = button; }}
            onClick={() => setActiveTab(id)}
            onKeyDown={(event) => {
              const length = PROGRESS_TABS.length;
              const next = event.key === 'ArrowRight' ? (index + 1) % length
                : event.key === 'ArrowLeft' ? (index + length - 1) % length
                : event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : -1;
              if (next < 0) return;
              event.preventDefault();
              setActiveTab(PROGRESS_TABS[next].id);
              buttons.current[next]?.focus();
            }}
          >{label}</button>
        ))}
      </div>
      {PROGRESS_TABS.map(({ id }) => (
        <div
          role="tabpanel"
          key={id}
          id={`${scope}-panel-${id}`}
          aria-labelledby={`${scope}-tab-${id}`}
          hidden={id !== activeTab}
          class="pg2-progress-panel"
        >
          {activeTab !== id ? null : id === 'exercise' ? <ExerciseProgress />
            : id === 'history' ? <>
                <SessionHistory />
                <a class="btn ghost pg2-history-export" href="#/ajustes/datos">Exportar datos</a>
              </>
              : <>
                <WeekCard />
                <WeekMuscleMap />
                <details class="pg2-statistics">
                  <summary>Ver estadísticas y récords</summary>
                  <RecentRecords onSelect={selectRecord} />
                  <div class="card pg2-statistics-body">
                    <div class="tiny muted">
                      Elige un periodo para consultar volumen, sesiones, grupos musculares, progresión y consistencia.
                    </div>
                    <ProgressCharts groupExtra={<LastStimulus />} prExtra={<PrTableButton onPick={selectRecord} />} />
                  </div>
                </details>
              </>}
        </div>
      ))}
    </div>
  );
}
