import type { Consistency } from '@/domain/consistency';
import { setPaused } from '@/state/consistency';
import { AchievementGallery } from './AchievementGallery';
import { Icon } from './Icon';
import { Modal } from './Modal';
import '../styles/weekly-streak.css';

export function WeeklyStreak({ streak, onClose }: { streak: Consistency; onClose: () => void }) {
  const { current, best, goal, days, shields, paused, protectedLast, earnedWeeks } = streak;
  const next = 4 - (earnedWeeks % 4);
  return (
    <Modal title="Constancia semanal" onClose={onClose} help="glossary.streak">
      <div class="weekly-streak">
        <section class="weekly-summary">
          <div class="row">
            <Icon name="fire" />
            <strong>
              {current} {current === 1 ? 'semana' : 'semanas'}
            </strong>
          </div>
          <span>
            Mejor racha de {best} {best === 1 ? 'semana' : 'semanas'}
          </span>
        </section>
        <section>
          <div class="row between">
            <strong>Esta semana</strong>
            <span>
              {days > goal
                ? `${days} días · meta de ${goal}`
                : `${days} de ${goal} ${goal === 1 ? 'día' : 'días'}`}
            </span>
          </div>
          <div class="weekly-track" aria-hidden="true">
            {Array.from({ length: goal }, (_, i) => (
              <i key={i} class={i < days ? 'done' : ''} />
            ))}
          </div>
          <div class="sub" role="status">
            {paused
              ? 'En pausa. Al reanudar, se contará la semana en curso.'
              : days >= goal
                ? 'Meta cumplida. Esta semana ya suma para tu racha.'
                : 'Cuenta cada día que entrenes de lunes a domingo, aunque hagas varias sesiones.'}
          </div>
        </section>
        <AchievementGallery />
        <section>
          <div class="row between">
            <strong>Protectores</strong>
            <span class="weekly-shields">
              {shields} de 3
              {[1, 2, 3].map((n) => (
                <svg
                  key={n}
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  class={n <= shields ? 'saved' : ''}
                >
                  <path d="M12 2 21 6v5q0 7-9 11Q3 18 3 11V6z" />
                </svg>
              ))}
            </span>
          </div>
          {protectedLast && (
            <div class="weekly-notice">Un protector mantuvo tu racha la semana pasada.</div>
          )}
          <p class="sub">
            Ganas uno cada cuatro semanas cumplidas. Si una semana termina sin alcanzar tu meta, se
            usa uno automáticamente para mantener la racha sin sumarle semanas.
          </p>
          <div class="tiny">
            {shields === 3
              ? 'Ya tienes el máximo de protectores.'
              : next === 1
                ? 'Cumple una semana más para ganar un protector.'
                : `Cumple ${next} semanas más para ganar un protector.`}
          </div>
        </section>
        <section>
          <strong>Vacaciones o salud</strong>
          <p class="sub">
            Conservas lo ganado. Hasta que reanudes, la racha no aumenta ni gasta protectores.
          </p>
          <button
            type="button"
            class={`btn ${paused ? 'primary' : 'quiet'}`}
            onClick={() => setPaused(!paused)}
          >
            {paused ? 'Reanudar racha' : 'Pausar racha'}
          </button>
        </section>
      </div>
    </Modal>
  );
}
