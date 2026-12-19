import { describe, expect, it } from 'vitest';
import type { ActiveSession } from '@/domain/types';
import { liveOpportunity, parseLiveAdvice, type LiveMaterial } from './live';

function fixture(): ActiveSession {
  return {
    id: 'a',
    routineId: null,
    name: 'privado',
    notes: 'privado',
    startedAt: '',
    dayIso: '',
    source: '',
    unit: 'kg',
    entries: [
      {
        name: 'Press',
        exId: 'press',
        repMin: 8,
        repMax: 12,
        restSec: 90,
        notes: 'privado',
        cue: 'privado',
        sets: [10, 8, 8].map((reps, i) => ({ weight: 40, reps, done: i < 2, ts: null, rpe: null })),
      },
    ],
  };
}
const advice = { weight: 40, reps: 7, extraRest: 15, reason: 'Bajaron las repeticiones.' };
function parse(session: ActiveSession, patch: object, material?: LiveMaterial) {
  return parseLiveAdvice(
    JSON.stringify({ ...advice, ...patch }),
    session,
    liveOpportunity(session, 0, material)!,
    material,
  );
}

describe('Coach durante la sesión', () => {
  it('detecta la caída a igual carga y omite notas, consejos y nombre de sesión', () => {
    const session = fixture();
    const op = liveOpportunity(session, 0)!;
    expect(op.setIndex).toBe(2);
    expect(op.trigger).toContain('10 a 8');
    expect(op.prompt).not.toContain('privado');
    expect(parse(session, {})).toEqual(advice);
    session.entries[0].sets[0].weight = 39;
    expect(liveOpportunity(session, 0)).toBeNull();
  });
  it('silencia las bajadas programadas cumplidas salvo esfuerzo alto', () => {
    const session = fixture();
    const sets = session.entries[0].sets;
    sets[0].target = 10;
    sets[1].target = 8;
    expect(liveOpportunity(session, 0)).toBeNull();
    sets[1].rpe = 10;
    expect(liveOpportunity(session, 0)?.trigger).toBe('RPE 10');
  });
  it('requiere una serie pendiente y un desvío claro o esfuerzo alto', () => {
    const session = fixture();
    const sets = session.entries[0].sets;
    sets[0].reps = 9;
    expect(liveOpportunity(session, 0)).toBeNull();
    sets[1].target = 10;
    expect(liveOpportunity(session, 0)?.trigger).toContain('8 reps de 10');
    sets[1].rpe = 9;
    expect(liveOpportunity(session, 0)?.trigger).toContain('RPE');
    sets[2].done = true;
    expect(liveOpportunity(session, 0)).toBeNull();
  });
  it('invalida al editar y rechaza respuestas ilegibles', () => {
    const session = fixture();
    const op = liveOpportunity(session, 0)!;
    expect(parseLiveAdvice('sin datos', session, op)).toBeNull();
    session.entries[0].sets[2].reps = 9;
    expect(parseLiveAdvice(JSON.stringify(advice), session, op)).toBeNull();
  });
  it.each([
    { weight: 41 },
    { weight: 0 },
    { weight: 39 },
    { weight: null },
    { reps: 9 },
    { reps: 0 },
    { reps: 6.5 },
    { extraRest: 61 },
    { extraRest: -1 },
    { reason: ' ' },
    { reps: 8, extraRest: 0 },
  ])('descarta %o', (patch) => {
    expect(parse(fixture(), patch)).toBeNull();
  });
  it('distingue peso vacío de peso corporal', () => {
    const session = fixture();
    for (const weight of ['', 0] as const) {
      session.entries[0].sets.forEach((set) => {
        set.weight = weight;
        set.rpe = 9;
      });
      expect(parse(session, { weight: 40 })).toBeNull();
      expect(parse(session, { weight: weight === '' ? null : weight })).toBeTruthy();
    }
  });
  it('usa la barra y discos del perfil en unidades de sesión', () => {
    const material: LiveMaterial = {
      settings: {
        units: 'lb',
        increment: 5,
        plateModes: {},
        bars: { olimpica: 20, ez: 8, mancuerna: 5 },
        plates: [{ w: 2.5, unit: 'kg', discs: 8, on: true }],
      },
      equipment: { barra_olimpica: true },
      exercises: [
        {
          id: 'press',
          name: 'Press',
          equip: 'barra_olimpica',
          group: 'pecho',
          type: 'compuesto',
          sets: 3,
          repMin: 8,
          repMax: 12,
          rest: 90,
          allowed: true,
          custom: false,
          bw: false,
          tags: [],
          tips: '',
        },
      ],
    };
    const session = fixture();
    expect(parse(session, { weight: 35 }, material)).toBeTruthy();
    expect(parse(session, { weight: 38 }, material)).toBeNull();
    material.settings.plates[0].on = false;
    expect(parse(session, { weight: 35 }, material)).toBeNull();
  });
});

it('interpreta la fatiga isométrica en segundos incluso sin peso y sin recortar a 100', () => {
  const s = fixture();
  const e = s.entries[0];
  e.timed = true;
  e.repMin = 120;
  e.repMax = 180;
  e.sets.forEach((set, i) => { set.weight = ''; set.reps = i === 1 ? 110 : 120; });
  const opportunity = liveOpportunity(s, 0)!;
  expect(opportunity.trigger).toContain('110 s');
  expect(opportunity.prompt).toContain('segundos enteros');
  expect(opportunity.maxReps).toBe(110);
  expect(parse(s, { weight: null, reps: 105 })?.reps).toBe(105);
  expect(parse(s, { weight: 2, reps: 105 })).toBeNull();
});

it('evita cambiar el montaje de una superserie para aliviar la fatiga', () => {
  const s = fixture();
  s.entries[0].superset = 'coach-A';
  expect(liveOpportunity(s, 0)?.weights).toEqual([40]);
});
