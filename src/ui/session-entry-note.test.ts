import { describe, expect, it } from 'vitest';

import type { SessionEntry } from '@/domain/types';
import { sessionEntryNote } from './session-entry-note';

const entry = (overrides: Partial<SessionEntry> = {}): SessionEntry => ({
  exId: 'remo',
  sets: [],
  ...overrides,
});

describe('notas locales de un ejercicio guardado', () => {
  it('presenta la nota personal de un registro actual sin depender del permiso del Coach', () => {
    const base = { personalNote: '  El remo salió cómodo  ', cue: 'No tirar del cuello' };
    const expected = { kind: 'personal', text: 'El remo salió cómodo' };
    expect(sessionEntryNote(entry(base))).toEqual(expected);
    expect(sessionEntryNote(entry({ ...base, coachNoteShared: false }))).toEqual(expected);
    expect(sessionEntryNote(entry({ ...base, coachNoteShared: true }))).toEqual(expected);
  });

  it('prioriza el campo actual y no recupera una nota anterior si el nuevo campo está vacío', () => {
    expect(sessionEntryNote(entry({ personalNote: 'Texto actual', notes: 'Texto sustituido' }))).toEqual({
      kind: 'personal',
      text: 'Texto actual',
    });
    expect(sessionEntryNote(entry({ personalNote: '  ', notes: 'Texto sustituido' }))).toBeNull();
  });

  it('no presenta como nota un consejo conocido del ejercicio, ni de su plantilla', () => {
    expect(sessionEntryNote(entry({ notes: ' Baja despacio ', cue: 'Baja despacio' }))).toBeNull();
    expect(sessionEntryNote(entry({ notes: 'Baja despacio' }), [
      { exId: 'remo', notes: 'Baja despacio' },
      { exId: 'remo', notes: 'Sujeta el agarre' },
    ])).toBeNull();
    expect(sessionEntryNote(entry({ cue: 'Baja despacio' }))).toBeNull();
  });

  it('etiqueta la nota legacy de procedencia desconocida sin adjudicar consentimiento ni mutar datos', () => {
    const note = entry({ notes: 'Texto legado' });
    const plan = [{ exId: 'press', notes: 'Texto legado' }];
    const original = structuredClone({ note, plan });
    expect(sessionEntryNote(note, plan)).toEqual({ kind: 'legacy', text: 'Texto legado' });
    expect({ note, plan }).toEqual(original);
  });
});
