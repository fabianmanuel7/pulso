/**
 * Shell de la app: barra superior, **vista por pestaña** (rutas por hash, `router.ts`)
 * y la barra de abajo. Cada pestaña monta su vista.
 */
import { lazy, Suspense } from 'preact/compat';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { closeMoreMenu, go, moreMenuOpen, openMoreMenu, route, selectMoreDestination, startRouter, TABS, type Tab } from '@/app/router';
import { TEMPLATES } from '@/domain/data';
import { today } from '@/domain/dates';
import { fmtClock } from '@/domain/format';
import { progress as sessionProgress } from '@/domain/session';
import { applyTheme } from '@/platform/theme';
import {
  active,
  lastFinished,
  rest,
  repeatSession,
  sessionSeconds,
  startLoop,
} from '@/state/session';
import { consistency } from '@/state/consistency';
import { startSyncAuto } from '@/state/sync';
import { activeProfile, activeProfileId, profileInitial } from '@/state/profiles';
import { meta, routines, sessions, settings, storageAvailable } from '@/state/store';
import { HoyView } from '@/ui/HoyView';
import { openHelp } from '@/ui/HelpModal';
import { Icon } from '@/ui/Icon';
import { Modal } from '@/ui/Modal';
import { Onboarding } from '@/ui/Onboarding';
import { ProfileSheet } from '@/ui/ProfileSheet';
import { RestDock, SessionCard, SessionDock } from '@/ui/SessionCard';
import { SessionDoneSheet } from '@/ui/SessionDoneSheet';
import { sessionDoneSummary } from '@/ui/session-done-helpers';
import { WeeklyStreak } from '@/ui/WeeklyStreak';
import { toast } from '@/ui/toast';

/**
 * Hoja de fin de sesión. Se monta en el SHELL, no en `SessionCard`, porque esa
 * tarjeta se desmonta al terminar si cierras desde Hoy: el acuse tiene que vivir
 * por encima de la pestaña y de la propia sesión.
 *
 * El resumen (récords, comparación con la anterior, racha) se calcula aquí a
 * partir de `lastFinished` y del historial ya guardado; el estado solo publica
 * la sesión cerrada.
 */
function FinishedSheet() {
  const done = lastFinished.value;
  if (!done) return null;
  return (
    <SessionDoneSheet
      summary={sessionDoneSummary(done, sessions.value, today(), settings.value)}
      onClose={() => {
        lastFinished.value = null;
      }}
      onProgress={() => {
        lastFinished.value = null;
        go('progreso');
      }}
      onCalendar={() => {
        lastFinished.value = null;
        go('calendario');
      }}
      onRepeat={(session) => {
        if (!repeatSession(session)) {
          toast('Termina la sesión actual primero', { kind: 'warn' });
          return false;
        }
        go('hoy');
        return true;
      }}
    />
  );
}

/**
 * Reloj de la sesión en la barra. Es un componente aparte A PROPÓSITO: es lo único
 * de la barra que lee `sessionSeconds`, así que solo él se repinta cada segundo y
 * los inputs de SessionCard no se reescriben mientras escribes.
 */
function SessionClock() {
  if (!active.value) return null;
  return (
    <button
      type="button"
      class="chip accent v2-clock"
      title="Sesión en curso · ir a Hoy"
      onClick={() => go('hoy')}
    >
      <span class="dot-live" />
      <span class="num">{fmtClock(sessionSeconds.value)}</span>
    </button>
  );
}

export function isMoreRoute(current: string): boolean {
  return current === 'coach' || current === 'ajustes';
}

/** Navegación inferior fija: los destinos menos frecuentes viven en «Más». */
function BottomNav({
  current,
  moreOpen,
  onMore,
}: {
  current: string;
  moreOpen: boolean;
  onMore: () => void;
}) {
  const visibleTabs = TABS.filter((t) => t.key !== 'coach' && t.key !== 'ajustes');
  return (
    <nav class="v2-tabs" aria-label="Navegación principal">
      {visibleTabs.map((t) => (
        <button
          key={t.key}
          type="button"
          class={`chip${t.key === current ? ' on accent' : ''}`}
          title={t.hint}
          aria-current={t.key === current ? 'page' : undefined}
          onClick={() => go(t.key)}
        >
          <Icon name={t.icon} />
          <span>{t.label}</span>
        </button>
      ))}
      <button
        type="button"
        class={`chip${isMoreRoute(current) ? ' on accent' : ''}`}
        title="Más opciones"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        aria-current={isMoreRoute(current) ? 'page' : undefined}
        onClick={onMore}
      >
        <span class="v2-more-icon" aria-hidden="true">⋯</span>
        <span>Más</span>
      </button>
    </nav>
  );
}

function MoreModal({ current, onClose }: { current: string; onClose: () => void }) {
  const destinations = TABS.filter((t) => t.key === 'coach' || t.key === 'ajustes');
  return (
    <Modal title="Más" onClose={onClose}>
      <div class="more-destinations">
        {destinations.map((t) => (
          <button
            key={t.key}
            type="button"
            class={`list-item tappable${t.key === current ? ' on accent' : ''}`}
            aria-current={t.key === current ? 'page' : undefined}
            onClick={() => selectMoreDestination(t.key)}
          >
            <Icon name={t.icon} />
            <span class="li-main"><span class="li-title">{t.label}</span></span>
            {t.key === current ? <span class="tiny muted">Actual</span> : null}
          </button>
        ))}
        <button
          type="button"
          class="list-item tappable"
          aria-haspopup="dialog"
          onClick={() => openHelp('guide')}
        >
          <Icon name="info" />
          <span class="li-main"><span class="li-title">Guía de la app</span></span>
        </button>
      </div>
    </Modal>
  );
}

/** Solo Rutinas delega su subtítulo en la barra común. */
export function tabSub(tab: string): string {
  if (tab === 'rutinas') {
    const n = routines.value.length;
    return n
      ? `${n} ${n === 1 ? 'rutina guardada' : 'rutinas guardadas'} · ${TEMPLATES.length} plantillas`
      : 'Crea tu primera rutina o usa una plantilla';
  }
  return '';
}

/**
 * La tarjeta completa de sesión solo vive en Entrenar y Hoy; en el resto de
 * pestañas manda la sección y, si hay sesión o descanso, queda la barra compacta
 * de abajo. En Hoy sin nada no se pinta el placeholder: el hero ya dice por dónde
 * empezar. `App.test.ts` fija este reparto.
 */
export function sessionDockMode(
  tab: string,
  hasSession: boolean,
  resting: boolean,
): { showSession: boolean; floatingDock: boolean } {
  const running = hasSession || resting;
  const showSession = tab === 'hoy' && running;
  return { showSession, floatingDock: !showSession && running };
}

// Mantén la sesión, los avisos y la navegación fuera de la espera de una vista.
function UnavailableView() {
  return <div class="card" role="alert">No se pudo cargar esta pantalla. Comprueba la conexión y vuelve a abrir Pulso.</div>;
}

const CalendarView = lazy(() => import('@/ui/CalendarView').then(
  (module) => module.CalendarView, () => UnavailableView,
));
const SettingsView = lazy(() => import('@/ui/SettingsView').then(
  (module) => module.SettingsView, () => UnavailableView,
));
const ProgressView = lazy(() => import('@/ui/ProgressView').then(
  (module) => module.ProgressView, () => UnavailableView,
));
const RoutinesView = lazy(() => import('@/ui/RoutinesView').then(
  (module) => module.RoutinesView, () => UnavailableView,
));
const CoachView = lazy(() => import('@/ui/CoachView').then(
  (module) => module.CoachView, () => UnavailableView,
));

/** El contenido de la pestaña activa. */
function CurrentView({ tab }: { tab: Tab }) {
  switch (tab.key) {
    case 'hoy':
      return <HoyView key={activeProfileId.value} />;
    case 'ajustes':
      return <SettingsView sub={route.value.sub} />;
    case 'progreso':
      /* contrato con I7: montaje único de la pestaña (ProgressCard + charts +
         historial) en su propio componente */
      return <ProgressView />;
    case 'rutinas':
      return <RoutinesView key={activeProfileId.value} profileId={activeProfileId.value} />;
    case 'calendario':
      return <CalendarView key={activeProfileId.value + '/' + (route.value.sub ?? 'calendar')} />;
    case 'coach':
      return <CoachView key={activeProfileId.value} />;
    default:
      /* todas las pestañas de `TABS` tienen su vista */
      return null;
  }
}

export function App() {
  const s = settings.value;
  const bar = useRef<HTMLElement | null>(null);
  const current = TABS.find((t) => t.key === route.value.tab) ?? TABS[0];
  const sub = tabSub(current.key);
  const day = today();
  const streak = useMemo(() => consistency(day), [day, sessions.value, s.daysPerWeek, s.consistency]);
  const [streakProfile, setStreakProfile] = useState<string | null>(null);
  const session = active.value;
  const focusedWorkout = Boolean(session && s.simpleWorkoutMode && current.key === 'hoy');
  const prog = session ? sessionProgress(session) : null;
  const { showSession, floatingDock } = sessionDockMode(
    current.key,
    Boolean(session),
    rest.value.running,
  );

  useEffect(() => applyTheme(s.theme, s.accent), [s.theme, s.accent]);

  /* Onboarding de primera vez (spec `onboarding.md`, hueco 1): 350 ms después de
     arrancar y solo si sigue sin verse. No se abre
     con una sesión o un descanso en marcha: taparía el entreno (caso e). El
     cierre lo detecta la signal `meta` (el modal la escribe al cerrarse). */
  const [boarding, setBoarding] = useState(false);
  const [profilesOpen, setProfilesOpen] = useState(false);
  const moreOpen = moreMenuOpen.value;
  const profile = activeProfile.value;
  useEffect(() => {
    if (meta.value.onboarded === true) return;
    const timer = setTimeout(() => {
      if (meta.value.onboarded === true || active.value || rest.value.running) return;
      setBoarding(true);
    }, 350);
    return () => clearTimeout(timer);
  }, []);

  /* Escucha `hashchange`: cualquier cambio de pestaña actualiza `route` y, con ella,
     la vista (el signal repinta solo). */
  useEffect(() => startRouter(), []);

  /* Al cambiar de pestaña, la nueva sección empieza arriba. Si no, se heredaba
     el scroll de la anterior y parecía que la pantalla no había cambiado. */
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [current.key]);

  /* El bucle de 500 ms: cuenta atrás, tics y aviso de fin de descanso. */
  useEffect(() => startLoop(), []);

  /* Sincronización automática (si hay un código vinculado): al arrancar, al
     volver a la pestaña, al recuperar la red y 8 s después de cada cambio. */
  useEffect(() => startSyncAuto(), []);

  /* El recuadro de descanso es pegajoso bajo la barra superior, así que la barra
     publica su altura en `--appbar-h`. */
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const publish = () =>
      document.documentElement.style.setProperty('--appbar-h', `${el.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div class={`v2-shell${focusedWorkout ? ' simple-workout-shell' : ''}`}>
      <header class="v2-bar" ref={bar}>
        <div class="v2-brand">
          <b>Pulso</b>
          <SessionClock />
          <button
            type="button"
            class="chip v2-streak"
            title="Constancia semanal"
            aria-label={`Racha semanal de ${streak.current} ${streak.current === 1 ? 'semana' : 'semanas'}${streak.paused ? ', en pausa' : ''}`}
            aria-haspopup="dialog"
            onClick={() => setStreakProfile(activeProfileId.value)}
          >
            <Icon name="fire" />
            <span>{streak.current}</span>
            {streak.paused && <span class="weekly-paused" aria-hidden="true" />}
          </button>
          {profile ? (
            <button
              type="button"
              class="pf-chip"
              title={`Perfil: ${profile.name}`}
              aria-label={`Cambiar de perfil (${profile.name})`}
              aria-haspopup="dialog"
              onClick={() => setProfilesOpen(true)}
            >
              <span class="pf-avatar" style={`background:${profile.color}`} aria-hidden="true">
                {profileInitial(profile.name)}
              </span>
            </button>
          ) : null}
        </div>
      </header>

      <main class="v2-main">
        {!focusedWorkout && sub ? <div class="v2-sub">{sub}</div> : null}

        {!storageAvailable ? (
          <div class="card tight">
            <div class="tiny warn" role="status">
              No se pueden guardar los entrenos ni los ajustes en este navegador. No cierres ni
              recargues la pestaña si tienes una sesión abierta.
            </div>
          </div>
        ) : null}

        {showSession ? <SessionCard /> : null}

        {!focusedWorkout && (
          <Suspense key={current.key} fallback={<div class="tiny muted" role="status">Cargando…</div>}>
            <CurrentView tab={current} />
          </Suspense>
        )}

        {floatingDock ? (
          rest.value.running ? (
            <RestDock show />
          ) : session && prog ? (
            <SessionDock
              show
              name={session.name}
              done={prog.done}
              total={prog.total}
              volume={prog.volume}
              pct={prog.pct}
            />
          ) : null
        ) : null}
      </main>

      {!focusedWorkout ? (
        <BottomNav
          current={current.key}
          moreOpen={moreOpen}
          onMore={openMoreMenu}
        />
      ) : null}

      {moreOpen ? <MoreModal current={current.key} onClose={closeMoreMenu} /> : null}

      {streakProfile === activeProfileId.value && (
        <WeeklyStreak streak={streak} onClose={() => setStreakProfile(null)} />
      )}

      <FinishedSheet />

      {profilesOpen ? (
        <ProfileSheet
          onClose={() => setProfilesOpen(false)}
          onManage={() => {
            setProfilesOpen(false);
            go('ajustes', 'perfil');
          }}
        />
      ) : null}

      {/* Overlay global de primera visita: se desmonta en cuanto la signal
          `meta.onboarded` pasa a true (los dos botones del modal lo marcan). */}
      {boarding && meta.value.onboarded !== true ? <Onboarding /> : null}
    </div>
  );
}
