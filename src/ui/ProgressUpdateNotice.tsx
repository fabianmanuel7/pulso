import { useEffect, useState } from 'preact/hooks';

import { activeProfileId, stateKeyFor } from '@/state/profiles';
import { active, sessions } from '@/state/store';

import { hasUnseenSavedWorkout, isProgressProfileStorageEvent } from './progress-notice';

// ProgressView is loaded with the app. Remember IDs already seen in this tab so
// that a same-tab deletion that failed to persist cannot look like a new finish.
const bootProfile = activeProfileId.peek();
const knownIds = new Set<string>();
const stopTracking = sessions.subscribe((rows) => {
  if (activeProfileId.peek() !== bootProfile) return;
  for (const row of rows) knownIds.add(row.id);
});
import.meta.hot?.dispose(stopTracking);

export function ProgressUpdateNotice() {
  const [pending, setPending] = useState(false);
  const localHistory = sessions.value;
  const profile = activeProfileId.value;

  useEffect(() => {
    // The profile picker reloads once it switches profiles. Until then, do not
    // compare one profile's stored data with a different profile's in-memory IDs.
    if (profile !== bootProfile) {
      setPending(false);
      return;
    }
    const key = stateKeyFor(bootProfile);
    const read = () => {
      if (activeProfileId.peek() !== bootProfile) return;
      try {
        setPending(hasUnseenSavedWorkout(window.localStorage.getItem(key), knownIds));
      } catch {
        setPending(false);
      }
    };
    const onStorage = (event: StorageEvent) => {
      try {
        if (isProgressProfileStorageEvent(event, window.localStorage, key)) read();
      } catch {
        // localStorage can be disabled, even for a document that booted earlier.
      }
    };
    read();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [localHistory, profile]);

  return pending ? (
    <aside class="card tight pg2-update-notice" aria-label="Entrenos guardados en otra pestaña">
      <p role="status">Se guardó un entreno en otra pestaña. Recarga para verlo.</p>
      <button type="button" class="btn" onClick={() => {
        if (active.peek() && !window.confirm(
          'Esta pestaña aún muestra una sesión en curso. Al recargar se abre la copia guardada; los cambios sin guardar se perderán. ¿Recargar?',
        )) return;
        window.location.reload();
      }}>
        Recargar
      </button>
    </aside>
  ) : null;
}
