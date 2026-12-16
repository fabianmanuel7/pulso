/** El historial conserva el orden descendente del store. Carga en bloques de 40. */
import { useMemo, useRef, useState } from 'preact/hooks';

import { label as dateLabel } from '@/domain/dates';
import { fmtDur, fmtN } from '@/domain/format';
import { norm } from '@/domain/text';
import type { Session } from '@/domain/types';
import { exercises, sessions } from '@/state/store';

import { Icon } from './Icon';
import { SectionHead } from './kit';
import { filterHistory, historyDate, historyIndex, sessionSummary } from './progress-helpers';
import { SessionDetailModal } from './SessionDetailModal';

import '../styles/progreso.css';

const LIST_LIMIT = 40;

function HistoryRow({ session, onView }: { session: Session; onView: (id: string) => void }) {
  const s = sessionSummary(session, exercises.value);
  const date = historyDate(s.date);
  const [day, month, year] = date ? dateLabel(date, 'medium').split(' ') : [];
  return (
    <li>
      <button
        type="button"
        class="pg2-history-row"
        aria-haspopup="dialog"
        onClick={() => onView(s.id)}
      >
        {date ? (
          <time class="pg2-day" dateTime={date}>
            <b>{day}</b> <span>{month}</span> <small>{year}</small>
          </time>
        ) : (
          <span class="pg2-day">Sin fecha</span>
        )}
        <span class="pg2-summary">
          <span class="pg2-title">
            <strong>{s.name}</strong>
            {s.time ? <span class="muted num">{s.time}</span> : null}
          </span>
          {s.groups.length || s.partial ? (
            <span class="pg2-muscles">
              {s.partial ? <span class="badge">Suelto</span> : null}
              {s.groups.join(' · ')}
            </span>
          ) : null}
          <span class="pg2-numbers num">
            <span>
              <Icon name="list" />
              {fmtN(s.sets, 0)} {s.sets === 1 ? 'serie' : 'series'}
            </span>
            {s.time && s.minutes > 0 ? (
              <span>
                <Icon name="clock" />
                {fmtDur(s.minutes * 60_000).replace(/m$/, ' min')}
              </span>
            ) : null}
            {s.volume > 0 ? (
              <span>
                <Icon name="dumbbell" />
                {fmtN(s.volume, 1)} kg
              </span>
            ) : null}
          </span>
        </span>
        <Icon name="chev-r" class="muted" />
      </button>
    </li>
  );
}

export function SessionHistory() {
  const list = sessions.value;
  const library = exercises.value;
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(LIST_LIMIT);
  const [detailId, setDetailId] = useState<string | null>(null);
  const searching = Boolean(norm(query));
  // El primer render no indexa años de actividad si nadie ha buscado todavía.
  const index = useMemo(
    () => (searching ? historyIndex(list, library) : null),
    [searching, list, library],
  );
  const results = index ? filterHistory(index, query) : list;

  const search = (text: string): void => {
    setQuery(text);
    setLimit(LIST_LIMIT);
  };

  return (
    <section class="card pg2-history">
      <SectionHead
        title="Historial de sesiones"
        right={
          <span role="status">
            {searching ? fmtN(results.length, 0) + ' de ' : ''}
            {fmtN(list.length, 0)}
            {searching ? '' : ' en total'}
          </span>
        }
      />
      {list.length ? (
        <>
          <div class="search">
            <Icon name="search" />
            <input
              class="input"
              type="search"
              ref={input}
              aria-label="Buscar en el historial"
              placeholder="Ejercicio, músculo o fecha"
              autocomplete="off"
              value={query}
              onInput={(event) => search(event.currentTarget.value)}
            />
          </div>
          {results.length ? (
            <ul class="pg2-history-list">
              {results.slice(0, limit).map((s) => (
                <HistoryRow key={s.id} session={s} onView={setDetailId} />
              ))}
            </ul>
          ) : (
            <div class="empty">
              Sin resultados para esta búsqueda.
              <button
                type="button"
                class="btn ghost mt-s"
                onClick={() => {
                  search('');
                  input.current?.focus();
                }}
              >
                Ver todas las sesiones
              </button>
            </div>
          )}
          {results.length > limit ? (
            <button
              class="btn block ghost mt-s"
              type="button"
              onClick={() => setLimit(limit + LIST_LIMIT)}
            >
              Mostrar más ({fmtN(results.length - limit, 0)}{' '}
              {results.length - limit === 1 ? 'restante' : 'restantes'})
            </button>
          ) : null}
        </>
      ) : (
        <div class="empty">Sin sesiones</div>
      )}

      {detailId ? <SessionDetailModal id={detailId} onClose={() => setDetailId(null)} /> : null}
    </section>
  );
}
