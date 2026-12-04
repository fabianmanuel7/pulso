import { describe, expect, it } from 'vitest';

import { addDays, addMonths, isCalendarDate, iso, parse, relative, today } from './dates';

describe('iso / parse', () => {
  it('una fecha YYYY-MM-DD se interpreta como local (no se desplaza de día)', () => {
    expect(iso('2026-09-24')).toBe('2026-09-24');
    expect(iso('2026-01-01')).toBe('2026-01-01');
  });

  it('parse("") devuelve la medianoche local de hoy, no la hora actual', () => {
    const d = parse('');
    expect([d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()]).toEqual([
      0, 0, 0, 0,
    ]);
    expect(iso(d)).toBe(today());
  });
});

describe('addMonths', () => {
  it('acota el día al último del mes destino (no desborda al siguiente)', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-01-15', 1)).toBe('2026-02-15');
    expect(addMonths('2026-01-31', 0)).toBe('2026-01-31');
  });
});

describe('relative', () => {
  it('las fechas pasadas van «hace» y las futuras «en»', () => {
    expect(relative(today())).toBe('hoy');
    expect(relative(addDays(today(), -1))).toBe('ayer');
    expect(relative(addDays(today(), -3))).toBe('hace 3 días');
    expect(relative(addDays(today(), 1))).toBe('mañana');
    expect(relative(addDays(today(), 3))).toBe('en 3 días');
  });
});

describe('isCalendarDate', () => {
  it.each(['2000-02-29', '2024-02-29', '2026-11-30', '2026-12-31'])('acepta %s', (day) => {
    expect(isCalendarDate(day)).toBe(true);
  });

  it.each(['', 'fecha-invalida', '2026-1-05', '2026-01-05T12:00:00', '2026-12-00', '2026-13-01',
    '2026-11-31', '2024-02-30', '2025-02-29', '1900-02-29'])('rechaza %s', (day) => {
    expect(isCalendarDate(day)).toBe(false);
  });
});
