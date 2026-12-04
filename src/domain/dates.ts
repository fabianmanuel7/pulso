/**
 * Fechas en ISO local `YYYY-MM-DD`.
 *
 * Nunca uses `toISOString().slice(0, 10)` para fechas de calendario: eso
 * convierte a UTC y desplaza el día según la zona horaria.
 */
import { int } from './num';

export const DOW = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'] as const;
export const DOW_LONG = [
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
  'domingo',
] as const;
export const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
] as const;

export type DateStyle = 'short' | 'medium' | 'month' | 'long';

/** Día civil gregoriano en el formato del calendario; no normaliza desbordamientos. */
export function isCalendarDate(value: string): boolean {
  if (value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8));
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const last = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  return day <= last;
}

export function iso(date?: Date | string | number): string {
  /* `new Date('2026-09-24')` se interpreta como medianoche UTC; con la fecha ya
     ISO local hay que construirla en local para no perder un día en zonas UTC-. */
  const ymd = typeof date === 'string' ? date.trim() : '';
  const x =
    date === undefined
      ? new Date()
      : /^\d{4}-\d{2}-\d{2}$/.test(ymd)
        ? parse(ymd)
        : new Date(date);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** ISO local → Date a medianoche local (sin sustos de zona horaria). */
export function parse(isoDate?: string): Date {
  if (!isoDate) {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }
  const p = String(isoDate).slice(0, 10).split('-');
  return new Date(int(p[0]), int(p[1], 1) - 1, int(p[2], 1));
}

export const today = (): string => iso(new Date());
export const nowTs = (): string => new Date().toISOString();

export function addDays(isoDate: string, n: number): string {
  const x = parse(isoDate);
  x.setDate(x.getDate() + int(n));
  return iso(x);
}

/**
 * Suma meses ACOTANDO el día al último del mes destino: `Date.setMonth` desborda
 * (31 ene + 1 mes → 3 mar), y avanzar de mes no puede saltar al siguiente. Por eso
 * se fija el día a 1, se mueve el mes y luego se repone `min(día, último del mes)`.
 */
export function addMonths(isoDate: string, n: number): string {
  const x = parse(isoDate);
  const day = x.getDate();
  x.setDate(1);
  x.setMonth(x.getMonth() + int(n));
  const lastDay = new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate();
  x.setDate(Math.min(day, lastDay));
  return iso(x);
}

/** Días de `a` menos `b`. */
export function diffDays(a: string, b: string): number {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / 86_400_000);
}

/** 0 = lunes (en JS `getDay()` el domingo es 0). */
export const dowIdx = (isoDate: string): number => (parse(isoDate).getDay() + 6) % 7;

export const startOfWeek = (isoDate?: string): string => {
  const base = isoDate ?? today();
  return addDays(base, -dowIdx(base));
};

export function weekDates(isoDate?: string): string[] {
  const start = startOfWeek(isoDate);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export const dow = (isoDate: string): string => DOW[dowIdx(isoDate)];
export const dowLong = (isoDate: string): string => DOW_LONG[dowIdx(isoDate)];

export function label(isoDate: string, style?: DateStyle): string {
  const x = parse(isoDate);
  if (style === 'short') return `${DOW[dowIdx(isoDate)]} ${x.getDate()}`;
  if (style === 'month') return `${MONTHS[x.getMonth()]} de ${x.getFullYear()}`;
  if (style === 'medium') {
    return `${x.getDate()} ${MONTHS[x.getMonth()].slice(0, 3)} ${x.getFullYear()}`;
  }
  return `${DOW[dowIdx(isoDate)]}, ${x.getDate()} de ${MONTHS[x.getMonth()]}`;
}

export function relative(isoDate: string): string {
  const n = diffDays(today(), isoDate);
  if (n === 0) return 'hoy';
  if (n === 1) return 'ayer';
  if (n === -1) return 'mañana';
  return n > 1 ? `hace ${n} días` : `en ${Math.abs(n)} días`;
}

/**
 * «hace X» de un timestamp ISO. `now` se inyecta (mismo patrón que
 * `durationOf` en `analytics.ts`) porque el redondeo con `Math.round` hace que
 * cada umbral dependa del instante exacto («hace 1 min» empieza a 30 s): con el
 * reloj real ese caso no se podría fijar en un test.
 */
export function timeAgo(ts: string, now: number = Date.now()): string {
  const m = Math.round((now - new Date(ts).getTime()) / 60_000);
  if (m < 1) return 'ahora';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}
