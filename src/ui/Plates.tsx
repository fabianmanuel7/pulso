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
import { patchSettings, settings } from '@/state/store';
import type { PairMount } from '@/features/coach/mounts';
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
  paired?: { plan: PairMount; position: number };
}

function label(p: Pick<PlateGroup, 'srcW' | 'srcUnit'>) {
  return fmtN(p.srcW, 2) + ' ' + p.srcUnit;
}

function describe(list: string[]) {
  return (
    [...new Set(list)].map((w) => list.filter((x) => x === w).length + ' × ' + w).join(' + ') ||
    'Sin discos'
  );
}

function changes(now: string[], before: string[]) {
  return [...new Set([...before, ...now])]
    .map((w) => {
      const delta = now.filter((x) => x === w).length - before.filter((x) => x === w).length;
      return delta ? (delta > 0 ? 'Añade ' : 'Quita ') + Math.abs(delta) + ' × ' + w : '';
    })
    .filter(Boolean)
    .join(' · ');
}

export function Plates({
  plates,
  bars: profileBars,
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
    bar = mode === 'bar',
    iron = mode === 'db1' && !!bars.iron;

  const valid = target !== '' && Number(target) >= 0;
  const planned = paired?.plan.mounts[paired.position].solution;
  const usingPair =
    planned && planned.mode === mode && valid && Number(target) === Number(initialTarget);
  const res = useMemo(
    () =>
      usingPair
        ? planned
        : solvePlates(valid ? Number(target) : 0, { plates, bars, mode, unit, barKey }),
    [usingPair, planned, valid, target, plates, bars, mode, unit, barKey],
  );
  const previous = settings.value.lastMount;
  const { layout, outer: outerCount } = barMount(barKey, res.discsPerHole, bars, exerciseName);
  const connected = bar && (layout === 'kit' || layout === 'interior');
  const split = bar && layout === 'interior';
  const value = (kg: number) => round(fromKg(kg, unit), 2);
  const amount = (kg: number) => fmtN(value(kg), 2) + ' ' + unit;
  const discs = res.perHole.flatMap((p) => Array<PlateGroup>(p.n).fill(p));
  const cut = split ? outerCount : discs.length;
  const outer = discs.slice(0, cut),
    inner = discs.slice(cut);
  const mount = {
    key: bar ? layout : iron ? 'iron' : mode,
    outer: outer.map(label),
    inner: inner.map(label),
  };
  const diff = value(res.achieveKg) - Number(target);
  const actual = value(res.achieveKg);
  const changeBars = (update: Pick<BarWeights, 'barType' | 'iron'>) => {
    const byExercise = profileBars.byExercise;
    patchSettings({
      bars: exerciseId
        ? {
            ...profileBars,
            byExercise: { ...byExercise, [exerciseId]: { ...byExercise?.[exerciseId], ...update } },
          }
        : { ...profileBars, ...update },
    });
  };
  const choose = (kg: number) => setTarget(inputNum(value(kg)));
  const step = (dir: number) => {
    const next = dir > 0 ? res.aboveKg : res.belowKg;
    if (res.noPlates)
      setTarget(inputNum(Math.max(0, round(Number(target) + dir * unitIncrement(unit), 2))));
    else if (next !== null) choose(next);
  };
  const canUse = valid && (actual > 0 || res.noPlates) && series !== 0;
  function zone(name: string, key: 'inner' | 'outer') {
    const change =
      previous?.key === mount.key && Array.isArray(previous[key])
        ? changes(mount[key], previous[key])
        : '';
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
              onModeChange?.(key);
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
            value={iron ? 'iron' : 'kit'}
            onChange={(e) => changeBars({ iron: e.currentTarget.value === 'iron' })}
          >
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
            disabled={res.noPlates ? !(Number(target) > 0) : res.belowKg === null}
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
            disabled={!res.noPlates && res.aboveKg === null}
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
                  : res.exact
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
            {paired &&
              (usingPair ? (
                <PairInfo plan={paired.plan} unit={unit} />
              ) : (
                <small>
                  Objetivo individual. Vuelve a la carga inicial para ver ambos montajes.
                </small>
              ))}
            <LoadView {...{ pair, bar, connected, iron, inner, outer }} />
            {zone(
              split
                ? 'Exterior de cada lado'
                : bar
                  ? 'En cada lado de la barra'
                  : 'En cada extremo',
              'outer',
            )}
            {split && zone('Interior de cada lado', 'inner')}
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
            {res.nearbyKg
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
      {onUse && (
        <button
          type="button"
          disabled={!canUse}
          class="btn primary"
          onClick={() => {
            if (!canUse) return;
            if (!res.noPlates) patchSettings({ lastMount: mount });
            onUse(actual);
          }}
        >
          {series === 0
            ? 'Sin series pendientes'
            : (series ? 'Usar ' : 'Tomar como referencia ') +
              (valid ? amount(res.achieveKg) : '') +
              (pair ? ' por mano' : '') +
              (series ? ' · Serie ' + series : '')}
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
