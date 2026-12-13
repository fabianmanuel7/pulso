/** Preflight for the file picker only; keep the store's legacy import contract. */
type BackupRecord = Record<string, unknown>;

function record(value: unknown): value is BackupRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

interface ImportPreview {
  sessions: number;
  routines: number;
  days: number;
}

export function individualBackupPreview(value: unknown): ImportPreview | null {
  if (!record(value) || !record(value.settings)) return null;
  const { settings, sessions, routines, schedule } = value;
  const versioned = typeof value.version === 'number' && Number.isInteger(value.version) &&
    value.version > 0 && typeof value.createdAt === 'string';
  // A fresh export can have no workouts. Older formats can instead be
  // recognized by the inventory or a Pulso settings/collection field.
  const pulsoFields = Array.isArray(sessions) || Array.isArray(routines) ||
    Array.isArray(value.exercises) || record(value.equipment) || record(schedule) ||
    (record(value.meta) && typeof value.meta.onboarded === 'boolean') ||
    Array.isArray(settings.plates) || typeof settings.simpleWorkoutMode === 'boolean' ||
    (record(settings.ai) && typeof settings.ai.apiKey === 'string');
  if (!versioned && !pulsoFields) return null;

  return {
    sessions: Array.isArray(sessions)
      ? sessions.filter((row) => record(row) && typeof row.date === 'string' && Array.isArray(row.entries) && row.demo !== true && row.source !== 'demo').length
      : 0,
    routines: Array.isArray(routines)
      ? routines.filter((row) => record(row) && typeof row.id === 'string' && Array.isArray(row.items)).length
      : 0,
    days: record(schedule) ? Object.keys(schedule).length : 0,
  };
}

export function profilesBackupPreview(items: readonly unknown[]): ImportPreview | null {
  const ids = new Set<string>();
  const totals: ImportPreview = { sessions: 0, routines: 0, days: 0 };
  for (const item of items) {
    if (!record(item) || !record(item.profile)) return null;
    const { id, name } = item.profile;
    if (typeof id !== 'string' || !id.trim() || typeof name !== 'string' || ids.has(id.trim())) return null;
    const preview = individualBackupPreview(item.state);
    if (!preview) return null;
    ids.add(id.trim());
    totals.sessions += preview.sessions;
    totals.routines += preview.routines;
    totals.days += preview.days;
  }
  return ids.size ? totals : null;
}

export function backupPreviewText(preview: ImportPreview): string {
  const { sessions, routines, days } = preview;
  return `Contenido de la copia · Sesiones: ${sessions} · Rutinas: ${routines} · Días de calendario: ${days}.`;
}
