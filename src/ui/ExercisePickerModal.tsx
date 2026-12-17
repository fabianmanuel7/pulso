/**
 * Picker de ejercicios en modal, con multiselección: sustituye al `<select>` de
 * una sola opción de la tarjeta de sesión (antes `App.ui.exercisePicker({multi:true})`
 * de `app.js:353`, con el mismo comportamiento):
 *
 * - **excluye** los `exId` que ya están en la sesión (no se pueden añadir dos veces);
 * - **solo disponibles por defecto** (spec `ejercicios-revamp.md` §3.2): la lista
 *   arranca con lo que puedes hacer hoy y se abre con el chip «Solo
 *   disponibles»; los ocultos (`hidden`) no salen nunca;
 * - **orden** (`ui/picker-helpers.ts`): ★ → permitidos y disponibles →
 *   familiaridad (los que ya has hecho, de más a menos) → nombre. Con el filtro
 *   abierto lo que te falta material o lo tienes desactivado no aparece; con el
 *   filtro apagado queda ABAJO, pero **se puede añadir igual**: solo es un aviso;
 * - búsqueda por nombre o músculo, sin importar tildes ni el orden de palabras;
 * - la bandeja conserva el orden de selección aunque cambien los filtros;
 * - `onlyIds` limita el conjunto de candidatos (por ejemplo, al sustituir).
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { GROUPS, groupKeysInUse, groupLabel, missingEquipment } from '@/domain/data';
import { fmtN } from '@/domain/format';
import { norm } from '@/domain/text';
import { equipment, exercises, sessions } from '@/state/store';
import { ExerciseGuidePreview } from './ExerciseGuidePreview';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { movePick, orderPickerItems, pickerMatches, visiblePickerItems } from './picker-helpers';

import '../styles/exercise-picker.css';

export interface ExercisePickerModalProps {
  title?: string;
  single?: boolean;
  /** `exId` que no se pueden elegir (los que ya están en la sesión). */
  exclude?: readonly string[];
  /** Si se pasa, SOLO se pueden elegir estos (antes `onlyDone`: los ya entrenados). */
  onlyIds?: readonly string[];
  onClose: () => void;
  onPick: (ids: string[]) => void;
}

export function ExercisePickerModal({
  title = 'Añadir ejercicios',
  single = false,
  exclude = [],
  onlyIds,
  onClose,
  onPick,
}: ExercisePickerModalProps) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [selected, setSelected] = useState<readonly string[]>([]);
  /* comportamiento por defecto: solo lo que puedes hacer hoy (spec §3.2) */
  const [onlyAvail, setOnlyAvail] = useState(true);

  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const tray = useRef<HTMLDivElement>(null);
  const filters = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState(-1);
  const [drag, setDrag] = useState<string | null>(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useLayoutEffect(() => {
    const el = filters.current;
    if (!el) return;
    const measure = () =>
      setEdge({
        left: el.scrollLeft > 1,
        right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1,
      });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure);
    measure();
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [onlyAvail, exclude.length]);
  const equip = equipment.value;
  const library = exercises.value;
  const history = sessions.value;
  const needle = norm(query);
  const fam = useMemo(() => {
    const counts = new Map<string, number>();
    for (const session of history) {
      for (const entry of session.entries) {
        counts.set(entry.exId, (counts.get(entry.exId) ?? 0) + 1);
      }
    }
    return counts;
  }, [history]);

  // Los filtros de búsqueda no pierden la selección. Las exclusiones y los
  // ejercicios que dejan de estar en la biblioteca sí la invalidan.
  const pool = visiblePickerItems(library, { availableOnly: false, exclude, onlyIds });
  const byId = new Map(pool.map((exercise) => [exercise.id, exercise]));
  const picks = selected.flatMap((id) => byId.get(id) ?? []);
  const items = orderPickerItems(visiblePickerItems(pool, { equip, availableOnly: onlyAvail }), {
    fam,
    equip,
  }).filter((ex) => (!group || ex.group === group) && pickerMatches(ex, needle));
  const inUse = groupKeysInUse(pool);
  const groups = GROUPS.filter((g) => inUse.has(g.key));

  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [needle, group, onlyAvail]);

  const previousCount = useRef(0);
  useLayoutEffect(() => {
    const row = tray.current;
    if (row && picks.length > previousCount.current) row.scrollTop = row.scrollHeight;
    previousCount.current = picks.length;
  }, [picks.length]);

  const toggle = (id: string): void =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : single ? [id] : [...current, id],
    );

  return (
    <Modal
      title={title}
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={!picks.length}
            onClick={() => onPick(picks.map((ex) => ex.id))}
          >
            {single ? 'Continuar' : picks.length ? `Añadir ${fmtN(picks.length, 0)}` : 'Añadir'}
          </button>
        </>
      }
    >
      <div class="search">
        <Icon name="search" />
        <input
          class="input"
          type="search"
          ref={search}
          placeholder="Buscar ejercicio o músculo"
          aria-label="Buscar ejercicio"
          autocomplete="off"
          value={query}
          onInput={(event) => setQuery(event.currentTarget.value)}
        />
      </div>

      <div class="picker-filters mt-s">
        {edge.left && (
          <button
            type="button"
            aria-label="Grupos anteriores"
            onClick={() => filters.current?.scrollBy({ left: -180 })}
          >
            ‹
          </button>
        )}
        <div class="seg" ref={filters} role="group" aria-label="Grupo muscular">
          <button
            type="button"
            class={group ? '' : 'on'}
            aria-pressed={group === ''}
            onClick={() => setGroup('')}
          >
            Todos
          </button>
          {groups.map((g) => (
            <button
              key={g.key}
              type="button"
              class={group === g.key ? 'on' : ''}
              aria-pressed={group === g.key}
              onClick={() => setGroup(g.key)}
            >
              {g.label}
            </button>
          ))}
        </div>

        {edge.right && (
          <button
            type="button"
            aria-label="Más grupos"
            onClick={() => filters.current?.scrollBy({ left: 180 })}
          >
            <Icon name="chev-r" />
          </button>
        )}
      </div>
      <div class="row between mt-s" style="gap:8px">
        <button
          type="button"
          class={`toggle-pill ${onlyAvail ? 'on' : 'off'}`}
          aria-pressed={onlyAvail}
          onClick={() => setOnlyAvail((on) => !on)}
        >
          <Icon name="filter" />
          Solo disponibles
        </button>
        <span class="tiny muted" role="status">
          {fmtN(items.length, 0)} {items.length === 1 ? 'resultado' : 'resultados'}
        </span>
      </div>

      <div class="card flush mt-s picker-results" ref={results}>
        {items.length ? (
          items.map((ex) => {
            const on = selected.includes(ex.id);
            const missing = missingEquipment(ex, equip);
            return (
              <div key={ex.id} class={`picker-option${on ? ' chosen' : ''}`}>
                <ExerciseGuidePreview
                  exerciseId={ex.id}
                  name={ex.name}
                  className="picker-preview"
                  cue={ex.tips}
                />
                <button
                  type="button"
                  class="picker-select"
                  aria-pressed={on}
                  onClick={() => toggle(ex.id)}
                >
                  <span class="grow">
                    <strong>
                      {ex.fav === true ? <span class="ex-star">★ </span> : null}
                      {ex.name}
                    </strong>
                    <span class="tiny muted">
                      {groupLabel(ex.group)}
                      {missing.length > 0 && (
                        <span class="warn"> · Falta {missing.join(', ')}</span>
                      )}
                      {!ex.allowed && <span class="warn"> · Desactivado</span>}
                    </span>
                  </span>
                  <span class="picker-mark">
                    {on && !single ? (
                      picks.findIndex((item) => item.id === ex.id) + 1
                    ) : (
                      <Icon name={on ? 'check' : 'plus'} />
                    )}
                  </span>
                </button>
              </div>
            );
          })
        ) : (
          <div class="empty picker-empty">
            <span>No hay ejercicios con esos filtros.</span>
            {(needle || group || onlyAvail) && pool.length > 0 && (
              <button
                type="button"
                class="btn quiet"
                onClick={() => {
                  setQuery('');
                  setGroup('');
                  if (!needle && !group) setOnlyAvail(false);
                  search.current?.focus();
                }}
              >
                {needle || group ? 'Limpiar búsqueda y grupo' : 'Incluir los no disponibles'}
              </button>
            )}
          </div>
        )}
      </div>
      {picks.length ? (
        <>
          {!single && (
            <div class="between mt-s">
              <strong>Tu selección</strong>
              {picks.length > 1 && <span class="tiny muted">Arrastra para ordenar</span>}
            </div>
          )}
          <div class="picker-tray" ref={tray} role="group" aria-label="Tu selección en orden">
            {picks.map((ex, index) => (
              <div
                class={drop === index ? 'row picker-drop' : drag === ex.id ? 'row chosen' : 'row'}
                key={ex.id}
              >
                {!single && (
                  <button
                    type="button"
                    class="picker-grip"
                    disabled={picks.length < 2}
                    aria-label={`Mover ${ex.name}, posición ${index + 1}. Usa las flechas arriba y abajo`}
                    onPointerDown={(event) => {
                      if (event.button !== 0) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      setDrag(ex.id);
                    }}
                    onLostPointerCapture={() => {
                      setDrag(null);
                      setDrop(-1);
                    }}
                    onPointerUp={(event) => {
                      if (event.currentTarget.hasPointerCapture(event.pointerId))
                        setSelected(
                          movePick(
                            picks.map((p) => p.id),
                            index,
                            drop,
                          ),
                        );
                    }}
                    onPointerMove={(event) => {
                      const row = tray.current;
                      if (!row || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
                      const bounds = row.getBoundingClientRect();
                      if (event.clientY < bounds.top + 12) row.scrollTop -= 10;
                      if (event.clientY > bounds.bottom - 12) row.scrollTop += 10;
                      const y = Math.min(
                        bounds.bottom - 2,
                        Math.max(bounds.top + 2, event.clientY),
                      );
                      const target = Array.from(row.children).findIndex(
                        (child) => y <= child.getBoundingClientRect().bottom,
                      );
                      setDrop(target < 0 ? picks.length - 1 : target);
                    }}
                    onKeyDown={(event) => {
                      if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                      event.preventDefault();
                      const handle = event.currentTarget;
                      setSelected(
                        movePick(
                          picks.map((p) => p.id),
                          index,
                          index + (event.key === 'ArrowUp' ? -1 : 1),
                        ),
                      );
                      requestAnimationFrame(() => {
                        handle.focus();
                        handle.scrollIntoView({ block: 'nearest' });
                      });
                    }}
                  >
                    <span aria-hidden="true">⠿</span>
                    <b>{index + 1}</b>
                  </button>
                )}
                <span class="grow ellipsis">{ex.name}</span>
                <button
                  type="button"
                  aria-label={`Quitar ${ex.name} de la selección`}
                  onClick={(event) => {
                    const parent = event.currentTarget.parentElement;
                    const neighbor = parent?.nextElementSibling ?? parent?.previousElementSibling;
                    toggle(ex.id);
                    if (neighbor)
                      neighbor.querySelector<HTMLButtonElement>('button:last-child')?.focus();
                    else if (event.detail === 0) search.current?.focus();
                  }}
                >
                  <Icon name="x" />
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p class="tiny muted mt-s">
          {single ? 'Elige un ejercicio.' : 'Elige los ejercicios en el orden en que los harás.'}
        </p>
      )}
    </Modal>
  );
}
