import { changePause, weeklyConsistency } from '@/domain/consistency';
import { today } from '@/domain/dates';
import { patchSettings, readState, sessions, settings } from './store';

export function consistency(todayIso = today()) {
  return weeklyConsistency(sessions.value, settings.value, todayIso);
}

export function setPaused(paused: boolean): void {
  // Puede haber cambios de meta o entrenos guardados desde otra pestaña.
  const state = readState();
  const history = changePause(
    Array.isArray(state.sessions) ? state.sessions : [],
    state.settings,
    paused,
    today(),
  );
  patchSettings({ consistency: history });
}
