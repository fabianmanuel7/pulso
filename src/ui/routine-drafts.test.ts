import { describe, expect, it } from 'vitest';
import { makeRoutineDrafts, type EditorTarget } from './routine-drafts';

describe('borradores de rutina en memoria', () => {
  const empty: EditorTarget = { kind: 'new' };
  const routine: EditorTarget = { kind: 'routine', id: 'un-id' };
  const day: EditorTarget = {
    kind: 'day',
    draft: { iso: '2026-12-03', name: 'Plan', focus: '', items: [] },
  };
  const draft = { name: 'Borrador', focus: '', notes: '', items: [] };

  it('recupera editor y valores al volver a Rutinas sin mezclarlos con otro perfil', () => {
    const ledger = makeRoutineDrafts();
    ledger.select('fabian', empty);
    ledger.write('fabian', empty, draft);
    expect(ledger.current('other')).toBeNull();
    expect(ledger.read('other', empty)).toBeUndefined();
    expect(ledger.current('fabian')).toEqual(empty);
    expect(ledger.read('fabian', empty)).toEqual(draft);
  });

  it('no mezcla la rutina guardada, una nueva ni el día al cerrar o cambiar de editor', () => {
    const ledger = makeRoutineDrafts();
    ledger.select('fabian', day);
    ledger.write('fabian', day, draft);
    ledger.select('fabian', routine);
    ledger.write('fabian', routine, { ...draft, name: 'Rutina previa' });
    ledger.close('fabian', day);
    expect(ledger.current('fabian')).toEqual(routine);
    expect(ledger.read('fabian', empty)).toBeUndefined();
    expect(ledger.read('fabian', day)).toBeUndefined();
    expect(ledger.read('fabian', routine)?.name).toBe('Rutina previa');
    ledger.close('fabian', routine);
    expect(ledger.current('fabian')).toBeNull();
  });
});
