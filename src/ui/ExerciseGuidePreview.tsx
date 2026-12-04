import { useEffect, useRef, useState } from 'preact/hooks';

import { EXERCISE_GUIDES } from '@/domain/exercise-guides';
import type { ExerciseGuide, ExerciseGuidePhase } from '@/domain/exercise-guides';

import { offlineGuide, type GuideAvailability } from '@/platform/sw-guide';

import { Icon } from './Icon';
import { Modal } from './Modal';

function guideImageSrc(src: string): string {
  const base = import.meta.env.BASE_URL.endsWith('/')
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  return `${base}${src.replace(/^\.\//, '').replace(/^\/+/, '')}`;
}

function ExerciseDemoThumb({ phase }: { phase: ExerciseGuidePhase }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      class={`exercise-demo-thumb${phase.crop ? ` crop-${phase.crop}` : ''}`}
      aria-hidden="true"
    >
      {failed ? (
        <Icon name="eye" />
      ) : (
        <img
          src={guideImageSrc(phase.src)}
          alt=""
          aria-hidden="true"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function OfflineGuideAction({ guide, onSaved }: { guide: ExerciseGuide; onSaved: () => void }) {
  const [status, setStatus] = useState<GuideAvailability | 'checking' | 'saving' | 'incomplete'>(
    'checking',
  );
  const requestId = useRef(0);
  const saveButton = useRef<HTMLButtonElement>(null);
  const sources = () => guide.phases.map((phase) => guideImageSrc(phase.src));
  useEffect(() => {
    const check = () => {
      const id = ++requestId.current;
      setStatus('checking');
      void offlineGuide(guide.phases.map((phase) => guideImageSrc(phase.src))).then((result) => {
        if (requestId.current === id) setStatus(result);
      });
    };
    check();
    const sw = navigator.serviceWorker;
    sw?.addEventListener('controllerchange', check);
    return () => {
      ++requestId.current;
      sw?.removeEventListener('controllerchange', check);
    };
  }, [guide]);
  const save = () => {
    if (status !== 'missing' && status !== 'incomplete') return;
    const id = ++requestId.current;
    setStatus('saving');
    void offlineGuide(sources(), true).then((result) => {
      if (requestId.current !== id) return;
      const button = saveButton.current;
      if (result !== 'missing' && button && document.activeElement === button) {
        // El control se va a desmontar. Mantén el foco en este diálogo,
        // salvo que la persona ya haya elegido otro control.
        const dialog = button.closest('[role="dialog"]');
        const next =
          dialog?.querySelector<HTMLElement>('.simple-demo-phases button[aria-pressed="true"]') ??
          dialog?.querySelector<HTMLElement>('.modal-head button');
        next?.focus();
      }
      setStatus(result === 'missing' ? 'incomplete' : result);
      if (result === 'saved') onSaved();
    });
  };
  const label = status === 'incomplete' ? 'Reintentar guardado' : 'Guardar guía sin conexión';
  return (
    <div class="guide-offline-row">
      <span class="tiny muted" role="status">
        {status === 'saved'
          ? 'Guía disponible sin conexión en este dispositivo.'
          : status === 'incomplete'
            ? 'No se guardó toda la guía. Comprueba la conexión o el espacio.'
            : status === 'unavailable'
              ? 'El guardado sin conexión no está disponible en esta ventana.'
              : status === 'saving'
                ? 'Guardando la guía…'
                : status === 'checking'
                  ? 'Comprobando disponibilidad…'
                  : null}
      </span>
      {status === 'missing' || status === 'incomplete' || status === 'saving' ? (
        <button
          ref={saveButton}
          type="button"
          class="btn sm quiet"
          onClick={save}
          aria-disabled={status === 'saving' ? 'true' : undefined}
        >
          {label}
        </button>
      ) : null}
    </div>
  );
}

function ExerciseDemoModal({
  guide,
  name,
  cue,
  onClose,
}: {
  guide: ExerciseGuide;
  name: string;
  cue: string;
  onClose: () => void;
}) {
  const phases = guide.phases;
  const [phaseIndex, setPhaseIndex] = useState(0);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const phase = phases[phaseIndex] ?? phases[0];
  if (!phase) return null;
  const failed = failedSources.includes(phase.src);
  return (
    <Modal title={name} sub="Guía visual" onClose={onClose}>
      <div class="simple-demo-body">
        {failed ? (
          <div class="simple-demo-fallback" role="status">
            <Icon name="info" />
            <span>Esta fase no está disponible. Puedes seguir con el ejercicio.</span>
          </div>
        ) : (
          <div class={`simple-demo-stage${phase.crop ? ` crop-${phase.crop}` : ''}`}>
            <img
              key={phase.src}
              class="simple-demo-image"
              src={guideImageSrc(phase.src)}
              alt={`${name}: ${phase.label}`}
              onError={() =>
                setFailedSources((previous) =>
                  previous.includes(phase.src) ? previous : [...previous, phase.src],
                )
              }
            />
          </div>
        )}
        {phases.length > 1 ? (
          <div class="simple-demo-phases" role="group" aria-label="Fases del movimiento">
            {phases.map((item, index) => (
              <button
                key={`${item.src}:${item.crop ?? ''}:${index}`}
                type="button"
                class={index === phaseIndex ? 'on' : ''}
                aria-pressed={index === phaseIndex}
                onClick={() => setPhaseIndex(index)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : (
          <div class="simple-demo-single-label">{phase.label}</div>
        )}
        {cue ? <p class="simple-demo-cue">{cue}</p> : null}
        <OfflineGuideAction
          guide={guide}
          // Una descarga confirmada puede recuperar una fase que falló en este visor.
          onSaved={() => setFailedSources((previous) => (previous.length ? [] : previous))}
        />
      </div>
    </Modal>
  );
}

/** Guía visual reutilizada desde una sesión y el editor de rutinas. */
export function ExerciseGuidePreview({
  exerciseId,
  name,
  cue = '',
  className = 'btn sm quiet exercise-demo-trigger',
}: {
  exerciseId: string;
  name: string;
  cue?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const guide = Object.prototype.hasOwnProperty.call(EXERCISE_GUIDES, exerciseId)
    ? EXERCISE_GUIDES[exerciseId]
    : undefined;
  const phase = guide?.phases[0];
  if (!guide || !phase) return null;

  return (
    <>
      <button
        type="button"
        class={className}
        aria-label={`Ver movimiento de ${name}`}
        aria-haspopup="dialog"
        title="Ver movimiento"
        onClick={() => setOpen(true)}
      >
        <ExerciseDemoThumb key={phase.src} phase={phase} />
      </button>
      {open ? (
        <ExerciseDemoModal guide={guide} name={name} cue={cue} onClose={() => setOpen(false)} />
      ) : null}
    </>
  );
}
