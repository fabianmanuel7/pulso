import { fmtMmss } from '@/domain/format';
import { rest, restSeconds } from '@/state/session';
import { Icon } from './Icon';
import { Ring } from './Ring';
import { newHoldClock } from './hold-clock';
import { settings } from '@/state/store';
import { clockFor, resetHold, toggleSeriesClock } from './hold-session';

import '../styles/hold-timer.css';

/** Reinicia al cambiar de serie u objetivo. La cuenta nunca edita los inputs. */
export function HoldTimer({
  sessionId,
  entryIndex,
  seconds,
  index,
  target,
}: {
  sessionId: string;
  entryIndex: number;
  seconds: number | '';
  index: number;
  target?: string;
}) {
  if (rest.value.running && restSeconds.value > 0) {
    return (
      <p class="sub hold-wait">El reloj de la serie estará disponible al terminar el descanso.</p>
    );
  }
  const series = { sessionId, entryIndex, index, seconds: Number(seconds) };
  const initial = newHoldClock(series.seconds);
  const clock = clockFor(series);
  const prefs = settings.value;
  const audible = prefs.sound && prefs.volume > 0;
  const notice =
    audible && prefs.vibrate
      ? 'Sonido y vibración'
      : audible
        ? 'Sonido'
        : prefs.vibrate
          ? 'Vibración'
          : 'Solo visual';
  const running = clock.until !== null;
  const done = clock.leftMs === 0 && initial.leftMs > 0;
  const idle = clock.leftMs === initial.leftMs && !running;
  const left = Math.ceil(clock.leftMs / 1000);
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
                ? `Serie ${index + 1} en curso`
                : idle
                  ? `Serie ${index + 1}`
                  : 'En pausa'}
        </span>
        {target && <span class="tiny muted">Objetivo · {target} s</span>}
        <div class="hold-buttons">
          <button
            type="button"
            class="btn"
            aria-label={`${action} reloj de la serie`}
            disabled={!initial.leftMs}
            onClick={() => toggleSeriesClock(series)}
          >
            {!running && <Icon name="play" />} {action}
          </button>
          <button
            type="button"
            class="icon-btn"
            disabled={idle}
            aria-label="Reiniciar reloj de la serie"
            title="Reiniciar reloj de la serie"
            onClick={() => resetHold(series)}
          >
            <Icon name="refresh" />
          </button>
        </div>
        <small class="hold-notice">{notice}</small>
      </div>
    </div>
  );
}
