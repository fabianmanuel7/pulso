import { useEffect, useState } from 'preact/hooks';
import { fmtMmss } from '@/domain/format';
import { rest, restSeconds } from '@/state/session';
import { Icon } from './Icon';
import { Ring } from './Ring';
import { newHoldClock, readHold, toggleHold } from './hold-clock';

import '../styles/hold-timer.css';

/** Reinicia al cambiar de serie u objetivo. La cuenta nunca edita los inputs. */
export function HoldTimer({
  seconds,
  index,
  target,
}: {
  seconds: number | '';
  index: number;
  target: string;
}) {
  if (rest.value.running && restSeconds.value > 0) {
    return (
      <p class="sub hold-wait">El reloj de la serie estará disponible al terminar el descanso.</p>
    );
  }
  return (
    <Countdown
      key={`${index}:${seconds}`}
      seconds={Number(seconds)}
      index={index}
      target={target}
    />
  );
}

function Countdown({ seconds, index, target }: { seconds: number; index: number; target: string }) {
  const initial = newHoldClock(seconds);
  const [clock, setClock] = useState(initial);
  const running = clock.until !== null;
  const done = clock.leftMs === 0 && initial.leftMs > 0;
  const idle = clock.leftMs === initial.leftMs && !running;
  const left = Math.ceil(clock.leftMs / 1000);
  useEffect(() => {
    if (clock.until === null) return;
    let timer = 0;
    const tick = () => {
      clearTimeout(timer);
      const now = Date.now();
      const remaining = (clock.until ?? now) - now;
      setClock((value) => readHold(value, now));
      // El siguiente cambio de segundo; no se escribe en el almacenamiento.
      if (remaining > 0) timer = window.setTimeout(tick, (remaining % 1000 || 1000) + 1);
    };
    tick();
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [clock.until]);

  const action = running ? 'Pausar' : done ? 'Repetir' : idle ? 'Iniciar' : 'Seguir';
  return (
    <div class="hold-clock" role="group" aria-label={`Reloj de la serie ${index + 1}`}>
      <div class="hold-dial">
        <Ring
          frac={initial.leftMs ? clock.leftMs / initial.leftMs : 0}
          size={108}
          width={5}
          over={done}
        />
        <strong role="timer" aria-label="Tiempo restante de la serie">
          {initial.leftMs ? fmtMmss(left).padStart(5, '0') : '—'}
        </strong>
      </div>
      <div class="hold-controls">
        <span class="hold-state" role="status">
          {!initial.leftMs
            ? 'Indica los segundos'
            : done
              ? 'Tiempo cumplido'
              : running
                ? 'En curso'
                : idle
                  ? `Serie ${index + 1}`
                  : 'En pausa'}
        </span>
        <span class="tiny muted">Objetivo: {target} s</span>
        <div class="hold-buttons">
          <button
            type="button"
            class="btn"
            aria-label={`${action} reloj de la serie`}
            disabled={!initial.leftMs}
            onClick={() =>
              setClock((value) => toggleHold(value.leftMs ? value : initial, Date.now()))
            }
          >
            {!running && <Icon name="play" />} {action}
          </button>
          <button
            type="button"
            class="icon-btn"
            disabled={idle}
            aria-label="Reiniciar reloj de la serie"
            title="Reiniciar reloj de la serie"
            onClick={() => setClock(initial)}
          >
            <Icon name="refresh" />
          </button>
        </div>
      </div>
    </div>
  );
}
