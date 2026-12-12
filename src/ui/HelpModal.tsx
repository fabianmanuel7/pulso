/**
 * Modal de ayuda (spec `help-ux.md` §3.2): un solo mecanismo de apertura para
 * los tres niveles — ⓘ de cada opción, chips «Ver también» y la guía general.
 *
 * El patrón es el de `toast.tsx`: una signal con el id abierto y un host
 * `<div id="help-root">` que este módulo monta en `document.body` a la primera
 * llamada, fuera del shell. Así cualquier vista abre ayuda sin cablear nada en
 * `App.tsx`, el modal sobrevive a cambios de pestaña y, al ir montado el
 * ÚLTIMO, su `.modal-scrim` queda encima de cualquier otro modal sin tocar
 * `z-index`. Sin DOM (tests en Node) `openHelp` solo mueve la señal.
 *
 * El texto vive en `help-content.ts`: aquí no se escribe ni una frase. El tema
 * `guide` presenta el buscador, los accesos directos y las áreas compactas.
 */
import { signal } from '@preact/signals';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import {
  HELP_IDS,
  SECTION_LABELS,
  searchHelp,
  seeLinks,
  topic,
  topicsBySection,
  type HelpSection,
  type HelpId,
  type HelpTopic,
} from './help-content';
import { Icon } from './Icon';
import { Modal } from './Modal';

import '../styles/help.css';

/** El id abierto, o `null` con el modal cerrado. Solo lo lee `HelpHost`. */
export const helpId = signal<HelpId | null>(null);

/**
 * Pila de temas visitados DENTRO del modal: es lo que hace funcionar el «Volver».
 * Al abrir el modal desde cero se vacía; al saltar de un tema a otro (chips «ver
 * también», índice de la guía) se apila el que dejas atrás.
 */
const trail = signal<HelpId[]>([]);

/** Estado de navegación del índice: se conserva mientras el tema ocupa la vista. */
const guideQuery = signal('');
const guideArea = signal<string | null>(null);
let guideScrollTop = 0;
let guideFocusId: string | null = null;

const GUIDE_AREAS: { id: string; title: string; icon: string; sections: HelpSection[] }[] = [
  { id: 'inicio', title: 'Primeros pasos', icon: 'home', sections: ['app', 'tabs'] },
  { id: 'entreno', title: 'Entrenar', icon: 'dumbbell', sections: ['hoy', 'entreno'] },
  {
    id: 'planificacion',
    title: 'Rutinas y calendario',
    icon: 'calendar',
    sections: ['rutinas', 'calendario'],
  },
  { id: 'coach', title: 'Coach y Gemini', icon: 'sparkles', sections: ['coach'] },
  { id: 'progreso', title: 'Progreso', icon: 'chart', sections: ['progreso'] },
  { id: 'ajustes', title: 'Ajustes y conceptos', icon: 'gear', sections: ['ajustes', 'glosario'] },
];

function rememberGuidePosition(target: string): void {
  guideFocusId = target;
  guideScrollTop = document.querySelector<HTMLElement>('#help-root .modal-body')?.scrollTop ?? 0;
}

/** Para ignorar en runtime ids pasados a mano con un cast (los válidos los ve `tsc`). */
const KNOWN = new Set<string>(HELP_IDS);

let host: HTMLElement | null = null;

/**
 * Abre el modal de un tema. Un id desconocido se ignora en silencio (defensa
 * frente a `as HelpId` escrito a mano) y sin `document` no lanza: la señal
 * cambia igual, que es lo que comprueba `help.test.ts`.
 */
export function openHelp(id: HelpId): void {
  if (!KNOWN.has(id)) return;
  const current = helpId.value;
  if (current === null) trail.value = [];
  else if (current !== id) trail.value = [...trail.value, current];
  if (current !== null && current !== id && typeof document !== 'undefined') {
    const body = document.querySelector<HTMLElement>('#help-root .modal-body');
    if (body) body.scrollTop = 0;
  }
  helpId.value = id;
  ensureHelpHost();
}

/** Retrocede al tema anterior; con la pila vacía, cierra el modal. */
export function backHelp(): void {
  const prev = trail.value;
  if (!prev.length) {
    closeHelp();
    return;
  }
  const destination = prev[prev.length - 1];
  helpId.value = destination;
  trail.value = prev.slice(0, -1);
  if (destination !== 'guide' && typeof document !== 'undefined') {
    const body = document.querySelector<HTMLElement>('#help-root .modal-body');
    if (body) body.scrollTop = 0;
  }
}

/** Cierra el modal (el scrim, la X y ESC llaman a esto vía `Modal`). */
export function closeHelp(): void {
  helpId.value = null;
  trail.value = [];
  guideArea.value = null;
  guideQuery.value = '';
  guideScrollTop = 0;
  guideFocusId = null;
}

/**
 * El botón ⓘ. Va FUERA de cualquier `<label>` y de cualquier control: su
 * `preventDefault`/`stopPropagation` lo hacen seguro también dentro de un
 * `<summary>` o de una fila pulsable (spec §3.3, «regla dura»).
 */
export function HelpBtn({ id, title }: { id: HelpId; title?: string }) {
  return (
    <button
      type="button"
      class="icon-btn help-btn"
      aria-label={title ? `Ayuda: ${title}` : 'Ayuda'}
      aria-haspopup="dialog"
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openHelp(id);
      }}
    >
      <Icon name="info" />
    </button>
  );
}

/** Fila del índice: un tema del que se puede abrir su modal. */
function TopicRow({ t }: { t: HelpTopic }) {
  return (
    <li>
      <button
        type="button"
        class="list-item tappable"
        data-help-topic={t.id}
        onClick={() => {
          rememberGuidePosition(`topic:${t.id}`);
          openHelp(t.id);
        }}
      >
        <span class="li-main">
          <span class="li-title">{t.title}</span>
        </span>
        <Icon name="chev-r" />
      </button>
    </li>
  );
}

/**
 * Índice de la guía: buscador por relevancia, tres accesos concretos y seis áreas.
 */
export function GuideIndex() {
  const q = guideQuery.value;
  const index = useRef<HTMLDivElement>(null);
  const areaHeading = useRef<HTMLHeadingElement>(null);
  const results = searchHelp(q);
  const groups = topicsBySection();
  const activeArea = GUIDE_AREAS.find((area) => area.id === guideArea.value);
  const topicsForArea = activeArea
    ? activeArea.sections
        .flatMap((section) => groups.find((group) => group.section === section)?.topics ?? [])
        .filter((t) => t.id !== 'guide')
    : [];
  useEffect(() => {
    const body = index.current?.closest<HTMLElement>('.modal-body');
    if (body && guideFocusId !== 'area-heading') body.scrollTop = guideScrollTop;
    if (guideFocusId?.startsWith('topic:')) {
      const id = guideFocusId.slice('topic:'.length);
      index.current?.querySelector<HTMLElement>(`[data-help-topic="${id}"]`)?.focus();
    } else if (guideFocusId?.startsWith('quick:')) {
      const id = guideFocusId.slice('quick:'.length);
      index.current?.querySelector<HTMLElement>(`[data-help-quick="${id}"]`)?.focus();
    } else if (guideFocusId?.startsWith('area:')) {
      const id = guideFocusId.slice('area:'.length);
      index.current?.querySelector<HTMLElement>(`[data-help-area="${id}"]`)?.focus();
    } else if (guideFocusId === 'area-heading') {
      areaHeading.current?.focus();
    }
    guideFocusId = null;
  }, [activeArea?.id]);
  return (
    <div class="help-index" ref={index}>
      {activeArea ? (
        <div class="help-area-view">
          <button
            type="button"
            class="help-area-back"
            onClick={() => {
              const body = index.current?.closest<HTMLElement>('.modal-body');
              if (body) body.scrollTop = 0;
              guideArea.value = null;
              guideFocusId = `area:${activeArea.id}`;
            }}
          >
            <Icon name="chev-l" />
            Todas las áreas
          </button>
          <h2 ref={areaHeading} tabIndex={-1} class="help-area-title">
            <Icon name={activeArea.icon} />
            {activeArea.title}
          </h2>
          <ul class="help-list">
            {topicsForArea.map((t) => (
              <TopicRow key={t.id} t={t} />
            ))}
          </ul>
        </div>
      ) : (
        <>
          <div class="search">
            <Icon name="search" />
            <input
              class="input help-search"
              type="search"
              placeholder="Buscar: 1RM, descanso, racha…"
              aria-label="Buscar en la ayuda"
              autocomplete="off"
              value={q}
              onFocus={() => {
                if (guideFocusId === 'search') guideFocusId = null;
              }}
              onInput={(event) => {
                guideQuery.value = event.currentTarget.value;
              }}
            />
          </div>
          {q ? (
            <ul class="help-list">
              {results
                .filter((t) => t.id !== 'guide')
                .map((t) => (
                  <TopicRow key={t.id} t={t} />
                ))}
              {results.filter((t) => t.id !== 'guide').length === 0 ? (
                <li class="tiny muted help-empty">Sin resultados.</li>
              ) : null}
            </ul>
          ) : (
            <>
              <div class="help-quick" aria-label="Accesos rápidos">
                {(
                  [
                    ['flow.start', 'Empezar a entrenar', 'play'],
                    ['flow.repeat', 'Repetir sesión', 'refresh'],
                    ['coach.apiKey', 'Conectar Gemini', 'key'],
                  ] as const
                ).map(([id, label, icon]) => (
                  <button
                    type="button"
                    class="help-quick-link"
                    data-help-quick={id}
                    key={id}
                    onClick={() => {
                      rememberGuidePosition(`quick:${id}`);
                      openHelp(id);
                    }}
                  >
                    <Icon name={icon} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <ul class="help-area-list" aria-label="Temas de ayuda">
                {GUIDE_AREAS.map((area) => (
                  <li key={area.id}>
                    <button
                      type="button"
                      class="help-area-row"
                      data-help-area={area.id}
                      onClick={() => {
                        rememberGuidePosition(`area:${area.id}`);
                        const body = index.current?.closest<HTMLElement>('.modal-body');
                        if (body) body.scrollTop = 0;
                        guideArea.value = area.id;
                        guideFocusId = 'area-heading';
                      }}
                    >
                      <Icon name={area.icon} class="help-area-icon" />
                      <span>{area.title}</span>
                      <Icon name="chev-r" class="help-area-chevron" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** El contenido del modal: sección, párrafos, «ver también» e índice (solo en `guide`). */
function TopicView({ id }: { id: HelpId }) {
  const t = topic(id);
  const see = seeLinks(id);
  return (
    <>
      {id !== 'guide' ? <div class="tiny muted help-sec">{SECTION_LABELS[t.section]}</div> : null}
      {id !== 'guide' ? (
        <div class="help-body">
          {t.paras.map((p, i) => (
            <p class="sub" key={i}>
              {p}
            </p>
          ))}
        </div>
      ) : null}
      {see.length && id !== 'guide' ? (
        <div class="help-see">
          <div class="tiny muted help-see-head">Ver también</div>
          <div class="help-see-chips">
            {see.map((s) => (
              <button type="button" class="help-see-link" key={s.id} onClick={() => openHelp(s.id)}>
                {s.title}
                <Icon name="chev-r" />
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {id === 'guide' ? <GuideIndex /> : null}
    </>
  );
}

function HelpHost() {
  const id = helpId.value;
  if (id === null) return null;
  const canBack = trail.value.length > 0;
  return (
    <Modal
      title={topic(id).title}
      onClose={closeHelp}
      foot={
        canBack || id !== 'guide' ? (
          <>
            <button
              type="button"
              class="btn ghost"
              onClick={() => {
                if (canBack) backHelp();
                else openHelp('guide');
              }}
            >
              <Icon name="chev-l" />
              {canBack ? 'Volver' : 'Guía'}
            </button>
          </>
        ) : null
      }
    >
      <TopicView id={id} />
    </Modal>
  );
}

/** Crea `#help-root` en el `body` una sola vez (patrón `toast.tsx`). */
function ensureHelpHost(): void {
  if (host || typeof document === 'undefined') return;
  host = document.createElement('div');
  host.id = 'help-root';
  document.body.appendChild(host);
  render(<HelpHost />, host);
}
