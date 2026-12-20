import { useMemo, useState } from 'preact/hooks';
import { fmtN, inputNum } from '@/domain/format';
import { round } from '@/domain/num';
import {
  barMount,
  barType,
  exerciseBars,
  endCapacity,
  inventory,
  PLATE_MODES,
  solvePlates,
  type PlateGroup,
} from '@/domain/plates';
import type { BarType, BarWeights, PlateModeKey, PlateStock, Unit } from '@/domain/types';
import { fromKg, unitIncrement } from '@/domain/units';
import { active, patchSettings, settings } from '@/state/store';
import type { PairMount } from '@/features/coach/mounts';
import { mountKey, plateChanges, plateLabel as label } from './plate-changes';
import { PairInfo } from './PairInfo';
import { LoadView } from './LoadView';
import '@/styles/plates.css';

export interface PlatesProps {
  plates: readonly PlateStock[];
  bars: BarWeights;
  unit: Unit;
  initialTarget?: number | string;
  initialMode?: PlateModeKey;
  exerciseId?: string;
  exerciseEquip?: string;
  exerciseName?: string;
  onModeChange?: (mode: PlateModeKey) => void;
  onUse?: (weight: number) => void;
  series?: number;
  paired?: {
    position: number;
    resolve: (weight: number, mode: PlateModeKey, profileBars?: BarWeights) => PairMount | null;
  };
}

type MountOverride = Pick<BarWeights, 'barType' | 'iron'>;

function withOverride(bars: BarWeights, id: string | undefined, update: MountOverride) {
  if (!id) return { ...bars, ...update };
  const { byExercise } = bars;
  const override = { ...byExercise?.[id], ...update };
  if (override.iron === undefined) delete override.iron;
  return { ...bars, byExercise: { ...byExercise, [id]: override } };
}

function describe(list: string[]) {
  return (
    [...new Set(list)].map((w) => list.filter((x) => x === w).length + ' × ' + w).join(' + ') ||
    'Sin discos'
  );
}

export function Plates({
  plates,
  bars: savedBars,
  unit,
  initialTarget = '',
  initialMode,
  exerciseId,
  exerciseEquip,
  exerciseName,
  onModeChange,
  onUse,
  series,
  paired,
}: PlatesProps) {
  const [mode, setMode] = useState<PlateModeKey>(initialMode ?? 'db2');
  const [target, setTarget] = useState(() => inputNum(initialTarget));
  // Probar otra herramienta no debe separar la pareja si cierras sin aplicar.
  const [draft, setDraft] = useState<MountOverride>();
  const profileBars = useMemo(
    () => (draft ? withOverride(savedBars, exerciseId, draft) : savedBars),
    [savedBars, exerciseId, draft],
  );
  const bars = useMemo(
    () =>
      exerciseBars(
        profileBars,
        exerciseId
          ? { id: exerciseId, name: exerciseName ?? '', equip: exerciseEquip ?? '' }
          : undefined,
      ),
    [profileBars, exerciseId, exerciseName, exerciseEquip],
  );
  const barKey = barType(bars);
  const pair = mode === 'db2',
    bar = mode === 'bar';

  const valid = target !== '' && Number(target) >= 0;
  const value = (kg: number) => round(fromKg(kg, unit), 2);
  const individual = useMemo(
    () => solvePlates(valid ? Number(target) : 0, { plates, bars, mode, unit, barKey }),
    [valid, target, plates, bars, mode, unit, barKey],
  );
  const proposed = value(individual.achieveKg);
  const plan = valid && paired ? paired.resolve(proposed, mode, profileBars) : null;
  const planned = paired && plan?.mounts[paired.position];
  const res = planned?.solution ?? individual;
  const canAuto = !!exerciseId && !!profileBars.spareIron;
  const auto = canAuto && profileBars.byExercise?.[exerciseId]?.iron == null;
  const iron = mode === 'db1' && (!!bars.iron || (auto && planned?.kind === 'iron'));
  const separate = paired && valid && !plan;
  const alternative = separate
    ? individual.nearbyKg
        .filter((kg) => kg > 0 && value(kg) !== proposed)
        .sort((a, b) => Math.abs(a - individual.achieveKg) - Math.abs(b - individual.achieveKg))
        .find((kg) => paired.resolve(value(kg), mode, profileBars))
    : undefined;
  const previous = settings.value.lastMount;
  const { layout, outer: outerCount } = barMount(barKey, res.discsPerHole, bars, exerciseName);
  const connected = bar && (layout === 'kit' || layout === 'interior');
  const split = bar && layout === 'interior';
  const amount = (kg: number) => fmtN(value(kg), 2) + ' ' + unit;
  const discs = res.perHole.flatMap((p) => Array<PlateGroup>(p.n).fill(p));
  const cut = split ? outerCount : discs.length;
  const outer = discs.slice(0, cut),
    inner = discs.slice(cut);
  const mount = {
    key: mountKey(
      series == null ? undefined : active.value?.id,
      bar
        ? layout
        : iron
          ? 'iron'
          : mode === 'db1' && plan && !plan.shared
            ? 'db1:' + exerciseId
            : mode,
      res.handleKg,
      bars,
      plates,
    ),
    outer: outer.map(label),
    inner: inner.map(label),
  };
  const changes = valid ? plateChanges(mount, previous) : null;
  const diff = value(res.achieveKg) - Number(target);
  const actual = value(res.achieveKg);
  const changeBars = (update: MountOverride) => {
    if (paired) setDraft((current) => ({ ...current, ...update }));
    else patchSettings({ bars: withOverride(savedBars, exerciseId, update) });
  };
  const choose = (kg: number) => setTarget(inputNum(value(kg)));
  const step = (dir: number) => {
    const next = dir > 0 ? individual.aboveKg : individual.belowKg;
    if (res.noPlates)
      setTarget(inputNum(Math.max(0, round(Number(target) + dir * unitIncrement(unit), 2))));
    else if (next !== null) choose(next);
  };
  const canUse = valid && (actual > 0 || res.noPlates) && series !== 0;
  function zone(name: string, key: 'inner' | 'outer') {
    const change = changes?.[key];
    return (
      <div class="pc-zone">
        <small>{name}</small>
        <strong>{describe(mount[key])}</strong>
        {change && <div class="accent">{change}</div>}
      </div>
    );
  }
  return (
    <div class="pc">
      <div class="pc-tabs">
        {(['db2', 'db1', 'bar', 'none'] as const).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={key === mode}
            onClick={() => {
              setMode(key);
              if (!paired) onModeChange?.(key);
            }}
          >
            {PLATE_MODES[key].label}
          </button>
        ))}
      </div>
      <div class="pc-row">
        <label>
          Objetivo · {unit}
          <input
            aria-label={`Peso objetivo (${unit})`}
            class="input"
            type="number"
            inputmode="decimal"
            step="any"
            min="0"
            placeholder="—"
            value={target}
            onInput={(e) => setTarget(e.currentTarget.value)}
          />
        </label>
        {mode === 'db1' && (
          <select
            class="select"
            aria-label="Mango"
            value={auto ? 'auto' : iron ? 'iron' : 'kit'}
            onChange={(e) => {
              const choice = e.currentTarget.value;
              changeBars({ iron: choice === 'auto' ? undefined : choice === 'iron' });
            }}
          >
            {canAuto && (
              <option value="auto">Automático{auto ? (iron ? ' · Hierro' : ' · Kit') : ''}</option>
            )}
            <option value="kit">Kit ajustable</option>
            <option value="iron">Hierro</option>
          </select>
        )}
        {bar && (
          <select
            class="select"
            aria-label="Barra"
            value={barKey}
            onChange={(e) => changeBars({ barType: e.currentTarget.value as BarType })}
          >
            <option value="auto">Automático</option>
            <option value="interior">Interior + exterior</option>
            <option value="kit">Solo exteriores</option>
            <option value="olimpica">Olímpica</option>
            <option value="ez">Barra EZ</option>
          </select>
        )}
        {!bar && mode !== 'db1' && target && (
          <button
            class="pc-clear"
            type="button"
            onClick={() => setTarget('')}
            aria-label="Limpiar objetivo"
          >
            ×
          </button>
        )}
      </div>
      <div class="pc-center">
        {pair
          ? 'Peso por mano'
          : bar
            ? 'Peso total de la barra'
            : res.noPlates
              ? 'Peso a registrar'
              : 'Peso de la mancuerna'}
        <div class="pc-step">
          <button
            type="button"
            aria-label="Peso anterior"
            disabled={res.noPlates ? !(Number(target) > 0) : individual.belowKg === null}
            onClick={() => step(-1)}
          >
            −
          </button>
          <strong aria-live="polite">
            {valid ? fmtN(actual, 2) : '—'} <span>{unit}</span>
          </strong>
          <button
            type="button"
            aria-label="Peso siguiente"
            disabled={!res.noPlates && individual.aboveKg === null}
            onClick={() => step(1)}
          >
            +
          </button>
        </div>
        <small>
          {!valid
            ? 'Escribe un objetivo o elige un peso'
            : pair
              ? amount(2 * res.achieveKg) + ' entre ambas · Se anota ' + amount(res.achieveKg)
              : connected
                ? 'Dos mangos unidos · Conector de ' + amount(bars.conector ?? 0)
                : res.noPlates
                  ? 'Máquina o peso fijo'
                  : (bar ? 'Barra' : 'Mango') + ' de ' + amount(res.handleKg)}
        </small>
      </div>
      {!res.noPlates && (
        <>
          <div class="pc-card">
            <div class="pc-row">
              <b>
                {pair
                  ? 'Ambas iguales'
                  : connected
                    ? barKey === 'auto'
                      ? split
                        ? 'Auto · Interior + exterior'
                        : 'Auto · Solo exteriores'
                      : 'Kit en modo barra'
                    : bar
                      ? 'Barra'
                      : iron
                        ? 'Mancuerna de hierro'
                        : 'Kit ajustable'}
              </b>
              <small class="accent">
                {!valid
                  ? 'Sin objetivo'
                  : individual.exact
                    ? 'Objetivo exacto'
                    : Math.abs(diff) < 0.005
                      ? 'Aproximado'
                      : (diff > 0 ? '+' : '−') +
                        fmtN(Math.abs(diff), 2) +
                        ' ' +
                        unit +
                        ' del objetivo'}
              </small>
            </div>
            {plan?.mounts.every((m) => m.solution) && <PairInfo plan={plan} unit={unit} />}
            <LoadView {...{ pair, bar, connected, iron, inner, outer }} />
            {changes && (
              <small>
                {changes.outer || changes.inner
                  ? 'Desde el último montaje aplicado' + (pair ? ' · Repite en los 4 extremos' : '')
                  : 'Mismos discos que en el último montaje aplicado'}
              </small>
            )}
            {zone(
              split || changes?.inner
                ? 'Exterior de cada lado'
                : bar
                  ? 'En cada lado de la barra'
                  : 'En cada extremo',
              'outer',
            )}
            {(split || changes?.inner) && zone('Interior de cada lado', 'inner')}
            <small>
              {res.discsTotal} discos en total · {amount(res.sideKg)} por {bar ? 'lado' : 'extremo'}{' '}
              · Máx. {amount(res.maxKg)}
              {pair ? ' por mano' : ''}
            </small>
          </div>
          <div class="pc-row">
            <b>Pesos disponibles</b>
            <small>
              {unit} {pair ? 'por mano' : 'en total'}
            </small>
          </div>
          <div class="pc-choices">
            {individual.nearbyKg
              .filter((kg) => kg > 0)
              .map((kg) => (
                <button
                  key={kg}
                  type="button"
                  aria-pressed={valid && value(kg) === actual}
                  onClick={() => choose(kg)}
                >
                  {fmtN(value(kg), 2)}
                </button>
              ))}
          </div>
          {res.maxKg === 0 && <small>Revisa el inventario en Ajustes → Discos.</small>}
        </>
      )}
      {separate && series !== 0 && (
        <div class="pc-card">
          <strong class="warn" style="display:block" role="status">
            Este peso requiere desmontar la superserie.
          </strong>
          {alternative !== undefined && (
            <button type="button" class="btn mt-s" onClick={() => choose(alternative)}>
              Mantener la superserie con {amount(alternative)}
              {pair ? ' por mano' : ''}
            </button>
          )}
        </div>
      )}
      {paired && series !== 0 && (
        <small>Se aplica a todas las series pendientes de este ejercicio.</small>
      )}
      {onUse && (
        <button
          type="button"
          disabled={!canUse}
          class="btn primary"
          onClick={() => {
            if (!canUse) return;
            if (paired && mode !== initialMode) onModeChange?.(mode);
            patchSettings({
              ...(profileBars !== savedBars ? { bars: profileBars } : {}),
              lastMount: res.noPlates ? undefined : mount,
            });
            onUse(actual);
          }}
        >
          {series === 0
            ? 'Sin series pendientes'
            : (series ? 'Usar ' : 'Tomar como referencia ') +
              (valid ? amount(res.achieveKg) : '') +
              (pair ? ' por mano' : '') +
              (separate ? ' y separar' : paired ? '' : series ? ' · Serie ' + series : '')}
        </button>
      )}
      {!res.noPlates && (
        <details>
          <summary>Inventario y ajustes del montaje</summary>
          {inventory(plates).map((item) => (
            <div key={label(item)} class="pc-row">
              <b>{label(item)}</b>
              <span>
                {res.usage.find((p) => p.srcUnit === item.srcUnit && p.srcW === item.srcW)?.used ??
                  0}{' '}
                de {item.discs} usados
              </span>
            </div>
          ))}
          <p>
            Discos compartidos en kg y lb. Comprueba el espacio físico antes de cerrar los seguros.
          </p>
          {(!bar || connected) && (
            <small>
              Máximo de {endCapacity(bars)} discos por extremo · Mango de{' '}
              {amount(iron ? (bars.hierro ?? 0) : bars.mancuerna)}. Configurable en Ajustes →
              Discos.
            </small>
          )}
        </details>
      )}
    </div>
  );
}
