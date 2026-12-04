import { describe, expect, it } from 'vitest';

import { updateWorkoutNoteText } from './workout-note-draft';

describe('consentimiento de una nota del entreno', () => {
  it('conserva el permiso si el único cambio son espacios periféricos que no viajan', () => {
    expect(updateWorkoutNoteText({ text: 'Me sentí bien', share: true }, ' Me sentí bien ')).toEqual({
      text: ' Me sentí bien ',
      share: true,
    });
  });

  it('desmarca al cambiar el texto vigente y no recupera el permiso al revertir el borrador', () => {
    const original = { text: 'Me sentí bien', share: true };
    const changed = updateWorkoutNoteText(original, 'Me sentí mal');
    const reverted = updateWorkoutNoteText(changed, original.text);
    expect(changed.share).toBe(false);
    expect(reverted.share).toBe(false);
    expect(original.share).toBe(true);
  });

  it('cambiar una nota privada nunca la comparte, aunque vuelva a coincidir al editar', () => {
    const privateDraft = { text: 'Nota privada', share: false };
    expect(updateWorkoutNoteText(privateDraft, 'Nota nueva').share).toBe(false);
    expect(updateWorkoutNoteText(privateDraft, ' Nota privada ').share).toBe(false);
  });
});
