import { describe, expect, it } from 'vitest';

import { backupPreviewText, individualBackupPreview, profilesBackupPreview } from './backup-preview';

describe('recuento y prevalidación de una copia antes de confirmar', () => {
  it('rechaza JSON ajeno que sólo tiene un objeto settings', () => {
    expect(individualBackupPreview({ application: 'otro-programa', settings: {} })).toBeNull();
    expect(individualBackupPreview({ settings: [], sessions: [] })).toBeNull();
  });

  it('acepta una exportación vacía y los respaldos parciales que ya utiliza Pulso', () => {
    const empty = { sessions: 0, routines: 0, days: 0 };
    expect(individualBackupPreview({ version: 7, createdAt: '2026-12-04T00:00:00.000Z', settings: {} })).toEqual(empty);
    expect(individualBackupPreview({ settings: { name: 'Copia' }, equipment: { barra_olimpica: true } })).toEqual(empty);
    expect(individualBackupPreview({ settings: { ai: { apiKey: '' }, plates: [] } })).toEqual(empty);
    expect(individualBackupPreview({ settings: {}, sessions: [], routines: [] })).toEqual(empty);
  });

  it('cuenta lo visible antes del reemplazo; no cuenta demos ni filas inválidas', () => {
    const preview = individualBackupPreview({
      settings: {},
      sessions: [{ date: '2026-12-04', entries: [] }, null, { demo: true, date: '2026-12-03', entries: [] }],
      routines: [{ id: 'rt-a', items: [] }, { label: 'No es una rutina' }],
      schedule: { '2026-12-04': { title: 'Entreno' } },
    });
    expect(preview).toEqual({ sessions: 1, routines: 1, days: 1 });
    expect(backupPreviewText(preview!)).toContain('Sesiones: 1 · Rutinas: 1 · Días de calendario: 1');
  });

  it('un lote sólo permite confirmar cuando todos sus perfiles son válidos y distintos', () => {
    const a = { profile: { id: ' a ', name: 'Uno' }, state: { settings: {}, equipment: {} } };
    const b = { profile: { id: 'b', name: 'Dos' }, state: { settings: {}, sessions: [{ date: '2026-12-04', entries: [] }] } };
    expect(profilesBackupPreview([a, b])).toEqual({ sessions: 1, routines: 0, days: 0 });
    expect(profilesBackupPreview([a, null])).toBeNull();
    expect(profilesBackupPreview([a, { ...b, profile: { ...b.profile, id: 'a' } }])).toBeNull();
  });
});
