import { describe, expect, it } from 'vitest';

import { hasUnseenSavedWorkout, isProgressProfileStorageEvent } from './progress-notice';

describe('aviso de sesiones nuevas en otra pestaña', () => {
  const saved = { id: 'nueva', date: '2026-12-04', entries: [{ sets: [{ done: true }] }] };
  const raw = (sessions: unknown[]) => JSON.stringify({ sessions });

  it('sólo avisa de un nuevo ID guardado como completado', () => {
    expect(hasUnseenSavedWorkout(raw([saved]), new Set())).toBe(true);
    expect(hasUnseenSavedWorkout(raw([saved, { ...saved, name: 'Nombre editado' }]), new Set(['nueva']))).toBe(false);
  });

  it('ignora demos, un ejercicio todavía en curso, ajustes, datos incompletos y JSON corrupto', () => {
    expect(hasUnseenSavedWorkout(raw([{ ...saved, demo: true }, { id: 'vacía', entries: [] }]), new Set())).toBe(false);
    expect(hasUnseenSavedWorkout(JSON.stringify({ active: saved, settings: { units: 'lb' } }), new Set())).toBe(false);
    expect(hasUnseenSavedWorkout(raw([{ id: 'pendiente', date: '2026-12-04', entries: [{ sets: [{ done: false }] }] }]), new Set())).toBe(false);
    expect(hasUnseenSavedWorkout(raw([null, { id: 'inválida', entries: [null, { sets: [] }] }]), new Set())).toBe(false);
    expect(hasUnseenSavedWorkout(raw([{ ...saved, date: undefined }]), new Set())).toBe(false);
    expect(hasUnseenSavedWorkout('{', new Set())).toBe(false);
  });

  it('procesa sólo la clave de este perfil en localStorage', () => {
    const local = {} as Storage;
    const key = 'pulso.state.principal-qa';
    expect(isProgressProfileStorageEvent({ key, storageArea: local }, local, key)).toBe(true);
    expect(isProgressProfileStorageEvent({ key: 'pulso.state.otro', storageArea: local }, local, key)).toBe(false);
    expect(isProgressProfileStorageEvent({ key: 'pulso.rest.principal-qa', storageArea: local }, local, key)).toBe(false);
    expect(isProgressProfileStorageEvent({ key, storageArea: {} as Storage }, local, key)).toBe(false);
    expect(isProgressProfileStorageEvent({ key: null, storageArea: local }, local, key)).toBe(false);
  });
});
