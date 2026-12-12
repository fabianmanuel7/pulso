import { useMemo, useState } from 'preact/hooks';
import { achievements } from '@/domain/achievements';
import { today } from '@/domain/dates';
import { consistency } from '@/state/consistency';
import { sessions } from '@/state/store';
import { Icon } from './Icon';
import '../styles/achievements.css';

export function AchievementGallery() {
  const date = today();
  const history = sessions.value;
  const { best } = consistency(date);
  const badges = useMemo(() => achievements(history, best, date), [history, best, date]);
  const [selection, select] = useState('');
  const selected =
    badges.find((item) => item.id === selection) ??
    badges.find((item) => !item.unlocked) ??
    badges[0];
  const earned = badges.filter((item) => item.unlocked).length;
  return (
    <section class="card achievements" aria-label="Logros">
      <div class="row between">
        <h2>Logros</h2>
        <span class="tiny muted">
          {earned} de {badges.length} desbloqueados
        </span>
      </div>
      <div class="achievement-list" role="group" aria-label="Insignias">
        {badges.map((item) => (
          <button
            key={item.id}
            type="button"
            class={item.unlocked ? 'earned' : ''}
            aria-label={item.title + (item.unlocked ? ', desbloqueado' : ', pendiente')}
            aria-pressed={item.id === selected.id}
            onClick={() => select(item.id)}
          >
            <span class="achievement-medal">
              <Icon name={item.icon} />
            </span>
            {item.unlocked && <Icon name="check" class="achievement-tick" />}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        <div class="row between">
          <strong>{selected.title}</strong>
          <span class={selected.unlocked ? 'tiny ok' : 'tiny muted num'}>
            {selected.unlocked ? 'Desbloqueado' : selected.progress + ' / ' + selected.target}
          </span>
        </div>
        <div class="tiny muted mt-s">{selected.requirement}</div>
      </div>
    </section>
  );
}
