/**
 * The progress notice observes saved completions, not the active workout. Do not
 * deserialize the entire profile using the normal reader: it can write a backup
 * on corruption, and seeing another tab's data must never write local storage.
 */
export function hasUnseenSavedWorkout(
  raw: string | null,
  knownIds: ReadonlySet<string>,
): boolean {
  if (raw === null) return false;
  try {
    const profile = JSON.parse(raw) as { sessions?: unknown } | null;
    if (!Array.isArray(profile?.sessions)) return false;
    return profile.sessions.some((session: unknown) => {
      if (session === null || typeof session !== 'object') return false;
      const row = session as { id?: unknown; date?: unknown; demo?: unknown; entries?: unknown };
      return typeof row.id === 'string' && row.id.trim() !== '' && typeof row.date === 'string' && row.demo !== true &&
        !knownIds.has(row.id) && Array.isArray(row.entries) &&
        row.entries.some((entry: { sets?: unknown } | null) =>
          Array.isArray(entry?.sets) && entry.sets.some((set: { done?: unknown } | null) => set?.done === true),
        );
    });
  } catch {
    return false;
  }
}

export function isProgressProfileStorageEvent(
  event: Pick<StorageEvent, 'key' | 'storageArea'>,
  storage: Storage,
  stateKey: string,
): boolean {
  return event.storageArea === storage && event.key === stateKey;
}
