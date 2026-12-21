/**
 * `state/coach.ts`: la capa que orquesta el coach IA contra las signals del store.
 *
 * Se prueban con `localStorage` simulado (mismo patrón que `store.test.ts`: el
 * `storageAvailable` se decide AL CARGAR el módulo, así que el stub va antes del
 * import dinámico) y con `generateFn` mockeado, porque lo que hay que verificar
 * aquí es la orquestación: número de llamadas, qué prompt viaja en cada una,
 * que la memoria y las rutinas se PERSISTEN y que una API key vacía ni siquiera
 * llega a la red.
 *
 * Al final se agregan tres describes con aserciones SUELTAS del store
 * (`setSettingsPath` anidado, `rememberPlateMode` y `setEquipment`): son
 * comprobaciones del auto-test  que no podían entrar en `store.test.ts`
 * en esta tanda, y este es el fichero que ya manipula el estado fuera del coach.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildAdaptiveDecision } from '@/domain/adaptive';
import { findExerciseByName, isAvailable } from '@/domain/data';
import { addDays, startOfWeek, today } from '@/domain/dates';
import type { UnresolvedName } from '@/domain/match';
import type { Exercise, Session } from '@/domain/types';
import { GeminiError } from '@/features/coach/client';
import type { GenOpts, GenResult } from '@/features/coach/client';
import { queryHistory } from '@/features/coach/history';
import { HISTORY_MODEL_LIMIT, PROMPT_HISTORY_LIMIT } from '@/features/coach/prompts';
import { PLAN_RESPONSE_SCHEMA, SUGGEST_RESPONSE_SCHEMA } from '@/features/coach/schema';
import type { Routine } from './store';

const mem = new Map<string, string>();

vi.stubGlobal('localStorage', {
  getItem: (key: string): string | null => (mem.has(key) ? (mem.get(key) as string) : null),
  setItem: (key: string, value: string): void => {
    mem.set(key, String(value));
  },
  removeItem: (key: string): void => {
    mem.delete(key);
  },
  clear: (): void => {
    mem.clear();
  },
  key: (index: number): string | null => [...mem.keys()][index] ?? null,
  get length(): number {
    return mem.size;
  },
});

const store = await import('./store');
const coach = await import('./coach');
const sessionState = await import('./session');
const create = await import('./exercise-create');
const routinesHelpers = await import('@/ui/routines-helpers');
const localPlanner = await import('@/features/coach/local');

const NOMBRE = 'Press de Piso con Mancuernas';
const FECHA_SESION = '2026-09-20';
/* una semana FUTURA respecto de hoy: `applyWeek` descarta los días pasados, así
   que un lunes fijo en el calendario dejaría de served en cuanto pasara la fecha */
const INICIO_SEMANA = addDays(today(), 7);
/** Id real del ejercicio del fixture (la biblioteca ya está fusionada al cargar). */
function pressId(): string {
  const found = findExerciseByName(store.exercises.value, NOMBRE);
  if (!found) throw new Error(`el fixture usa un ejercicio inexistente: ${NOMBRE}`);
  return found.id;
}

const persistedRoutines = (): Routine[] => {
  const raw = store.readState().routines;
  return Array.isArray(raw) ? (raw as Routine[]) : [];
};

function seedSessions(list: Session[]): void {
  const state = store.readState();
  state.sessions = list;
  store.writeState(state);
  store.refresh();
}

const SESION: Session = {
  id: 's-coach-1',
  name: 'Empuje A',
  date: FECHA_SESION,
  startedAt: `${FECHA_SESION}T10:00:00.000Z`,
  endedAt: `${FECHA_SESION}T11:00:00.000Z`,
  unit: 'kg',
  entries: [
    {
      exId: 'press-de-piso-con-mancuernas',
      name: NOMBRE,
      group: 'pecho',
      sets: [
        { weight: 80, reps: 6, done: true },
        { weight: 80, reps: 6, done: true },
        { weight: 80, reps: 5, done: true },
      ],
    },
  ],
};

function res(text: string, extra: Partial<GenResult> = {}): GenResult {
  return { text, model: 'mock', ms: 7, ...extra };
}

/** `generate` mockeado: devuelve las respuestas en orden y guarda cada llamada. */
function makeGen(results: GenResult[]) {
  let call = 0;
  return vi.fn((_opts: GenOpts, _fetchFn?: typeof fetch): Promise<GenResult> => {
    const next = results[Math.min(call, results.length - 1)];
    call++;
    return Promise.resolve(next);
  });
}

/** `generate` mockeado que FALLA con el `GeminiError` dado (para el fallback). */
function makeFailing(err: GeminiError) {
  return vi.fn((_opts: GenOpts, _fetchFn?: typeof fetch): Promise<GenResult> =>
    Promise.reject(err),
  );
}

beforeEach(() => {
  mem.clear();
  store.writeState(store.defaultState());
  store.refresh();
  store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: 'test-key' } });
});

describe('runCoachTask', () => {
  it('chat feliz: una sola llamada, texto limpio y ajustes de settings.ai', async () => {
    const gen = makeGen([
      res('Aquí tienes mi respuesta.', {
        finish: 'STOP',
        usage: { prompt: 120, candidates: 30, total: 150 },
        thoughts: 'estoy pensando',
      }),
    ]);

    const out = await coach.runCoachTask('chat', { userText: '¿cómo voy?' }, { generateFn: gen });

    expect(out.text).toBe('Aquí tienes mi respuesta.');
    expect(out.memoryAdded).toEqual([]);
    expect(out.consulted).toEqual([]);
    expect(out.finish).toBe('STOP');
    expect(out.thoughts).toBe('estoy pensando');
    expect(out.usage).toEqual({ prompt: 120, candidates: 30, total: 150 });
    expect(out.ms).toBeGreaterThanOrEqual(0);

    expect(gen).toHaveBeenCalledTimes(1);
    const arg = gen.mock.calls[0]?.[0];
    expect(arg?.apiKey).toBe('test-key');
    expect(arg?.model).toBe('gemini-helium');
    expect(arg?.json).toBe(false);
    /* sin esquema: la conversación libre no tiene forma cerrada */
    expect(arg?.responseSchema).toBeUndefined();
    expect(arg?.prompt).toBe('¿cómo voy?');
    expect(arg?.system).toContain('Eres Pulso Coach');
    expect(arg?.system).toContain('CONTEXTO DEL USUARIO');
    expect(arg?.system).toContain('MEMORIA DEL COACH');
    expect(arg?.maxOutputTokens).toBe(4096);
    expect(arg?.thinkingLevel).toBe('low');
    expect(arg?.includeThoughts).toBe(true);
  });

  it('suggest pide JSON y lleva el extra DÍA DE HOY en el contexto', async () => {
    const gen = makeGen([res('{"title":"x","exercises":[]}')]);

    await coach.runCoachTask('suggest', {}, { generateFn: gen });

    const arg = gen.mock.calls[0]?.[0];
    expect(arg?.json).toBe(true);
    expect(arg?.responseSchema).toBe(SUGGEST_RESPONSE_SCHEMA);
    expect(arg?.system).toContain('DÍA DE HOY');
    expect(arg?.system).not.toContain('CONSULTA');
  });

  it('Gemini decide sin un borrador del planificador local', async () => {
    const gen = makeGen([res('{"exercises":[]}'),res('{"days":[]}')]);
    await coach.runCoachTask('suggest', {}, {generateFn:gen});
    await coach.runCoachTask('plan', {}, {generateFn:gen});
    for (const [request] of gen.mock.calls) {
      expect(request.prompt).not.toContain('generada en el dispositivo');
      expect(request.system).not.toContain('DECISIONES LOCALES');
      expect(request.json).toBe(true);
    }
  });

  it('reutiliza solo propuestas solicitadas con el mismo contexto y permite regenerar', async () => {
    const gen=makeGen([res('{"title":"A","exercises":[{"name":"Plancha"}]}')]);
    const opts={reuse:true,userText:'Quiero 20 minutos'};
    await coach.runCoachTask('suggest',opts,{generateFn:gen});
    const cached=await coach.runCoachTask('suggest',opts,{generateFn:gen});
    expect(cached.cached).toBe(true);
    expect(gen).toHaveBeenCalledTimes(1);
    await coach.runCoachTask('suggest',{...opts,reuse:false},{generateFn:gen});
    store.setSettingsPath('daysPerWeek', 2);
    await coach.runCoachTask('suggest',opts,{generateFn:gen});
    expect(gen).toHaveBeenCalledTimes(3);
  });

  it('omite historial, chat previo, memoria y consultas si se desactivan', async () => {
    seedSessions([SESION]);
    store.setSettingsPath('ai.memory','PREFERENCIA PRIVADA');
    store.setSettingsPath('ai.shareMemory',false);
    store.setSettingsPath('ai.shareTrainingHistory',false);
    const gen=makeGen([res('Respuesta')]);
    await coach.runCoachTask('chat',{userText:'Hola',history:[{role:'user',text:'OTRO MENSAJE'}]},{generateFn:gen});
    const arg=gen.mock.calls[0][0];
    expect(arg.historyTool).toBeFalsy();
    expect(JSON.stringify(arg)).not.toMatch(/PREFERENCIA PRIVADA|OTRO MENSAJE|Empuje A/);
  });

  it('responde a consultar_historial con las series sin guardar el turno técnico', async () => {
    seedSessions([SESION]);
    const toolParts=[{functionCall:{name:'consultar_historial',id:'q1',args:{ejercicio:NOMBRE}}}];
    const gen=makeGen([res('',{toolParts}),res('Mejoraste')]);
    const result=await coach.runCoachTask('chat',{userText:'¿Cómo voy?'},{generateFn:gen});
    expect(result.consulted).toEqual([NOMBRE]);
    expect(result.text).toBe('Mejoraste');
    const exchange=gen.mock.calls[1][0].historyExchange!;
    expect(exchange.modelParts).toEqual(toolParts);
    expect(exchange.answers[0].functionResponse.id).toBe('q1');
    expect(exchange.answers[0].functionResponse.response.result).toContain('80');
  });

  it('cancela el resultado si cambian los permisos durante la petición', async () => {
    const pending = coach.runCoachTask('chat',{userText:'hola'},{generateFn:makeGen([res('respuesta')])});
    store.setSettingsPath('ai.shareTrainingHistory',false);
    await expect(pending).rejects.toMatchObject({name:'AbortError'});
  });

  it.each([
    ['low', 8192],
    ['high', 16_384],
    ['xhigh', 16_384],
  ] as const)(
    'suggest/plan con %s usan al menos %i tokens de salida',
    async (thinkingLevel, minimum) => {
      const gen = makeGen([
        res('{"title":"x","focus":"","rationale":[],"exercises":[]}'),
        res('{"rationale":"x","days":[]}'),
        res('ok'),
        res('{"title":"x","focus":"","rationale":[],"exercises":[]}'),
      ]);
      const conMax = (maxTokens: number): void => {
        store.patchSettings({
          ai: { ...store.settings.value.ai, apiKey: 'test-key', maxTokens, thinkingLevel },
        });
      };

      conMax(2048);
      await coach.runCoachTask('suggest', {}, { generateFn: gen });
      expect(gen.mock.calls[0]?.[0].maxOutputTokens).toBe(minimum);
      await coach.runCoachTask('plan', {}, { generateFn: gen });
      expect(gen.mock.calls[1]?.[0].maxOutputTokens).toBe(minimum);
      await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
      expect(gen.mock.calls[2]?.[0].maxOutputTokens).toBe(2048);

      /* un tope del usuario MÁS ALTO se respeta: el mínimo nunca lo recorta */
      conMax(32768);
      await coach.runCoachTask('suggest', {}, { generateFn: gen });
      expect(gen.mock.calls[3]?.[0].maxOutputTokens).toBe(32768);
    },
  );

  it('espera por intento: automática según el thinking, y `ai.timeoutSec` la pisa', async () => {
    const gen = makeGen([res('ok'), res('ok'), res('ok')]);

    store.patchSettings({
      ai: { ...store.settings.value.ai, apiKey: 'test-key', thinkingLevel: 'high', timeoutSec: 0 },
    });
    await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
    expect(gen.mock.calls[0]?.[0].timeoutMs).toBe(240_000);

    store.patchSettings({
      ai: { ...store.settings.value.ai, apiKey: 'test-key', thinkingLevel: 'high', timeoutSec: 45 },
    });
    await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
    expect(gen.mock.calls[1]?.[0].timeoutMs).toBe(45_000);

    store.patchSettings({
      ai: { ...store.settings.value.ai, apiKey: 'test-key', thinkingLevel: 'low', timeoutSec: 0 },
    });
    await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
    expect(gen.mock.calls[2]?.[0].timeoutMs).toBe(60_000);
  });

  it('onSlow viaja a la llamada y cancelar NO se disfraza de plan local', async () => {
    const onSlow = (): void => undefined;
    const gen = makeGen([res('ok')]);
    await coach.runCoachTask('chat', { userText: 'hola', onSlow }, { generateFn: gen });
    expect(gen.mock.calls[0]?.[0].onSlow).toBe(onSlow);

    /* cancelado por el usuario: suggest PROPAGA el aborto en vez de resolver
       con el plan local (no es un fallo, es que ya no se quiere esperar) */
    const abortado = new AbortController();
    abortado.abort();
    const cancelado = makeFailing(new GeminiError('network', 'Llamada a Gemini cancelada'));
    await expect(
      coach.runCoachTask('suggest', { signal: abortado.signal }, { generateFn: cancelado }),
    ).rejects.toBeInstanceOf(GeminiError);
  });

  it('la petición del usuario llega al prompt en suggest y plan (chips con contexto)', async () => {
    const gen = makeGen([
      res('{"title":"x","focus":"","rationale":[],"exercises":[]}'),
      res('{"rationale":"x","days":[]}'),
    ]);
    const contexto = 'Genera el entreno de hoy para mí.\n\nContexto adicional: solo empuje';

    await coach.runCoachTask('suggest', { userText: contexto }, { generateFn: gen });
    const enSuggest = gen.mock.calls[0]?.[0];
    expect(enSuggest?.json).toBe(true);
    /* en crudo y al final: la última cosa que lee el modelo es lo que se pide */
    expect(enSuggest?.prompt).toContain(contexto);
    expect(enSuggest?.prompt.trimEnd().endsWith('Contexto adicional: solo empuje')).toBe(true);
    expect(enSuggest?.prompt).not.toContain('Petición del usuario');

    await coach.runCoachTask(
      'plan',
      { userText: 'Planifica mi semana de entrenamiento.' },
      {
        generateFn: gen,
      },
    );
    expect(
      gen.mock.calls[1]?.[0].prompt.trimEnd().endsWith('Planifica mi semana de entrenamiento.'),
    ).toBe(true);
    expect(gen.mock.calls[1]?.[0].prompt).not.toContain('Petición del usuario');
    expect(gen.mock.calls[1]?.[0].responseSchema).toBe(PLAN_RESPONSE_SCHEMA);
  });

  it('P1: el transcript anterior viaja como contents en suggest/plan/chat', async () => {
    const RECORDS = 'Encogimientos (Shrugs con barra) 43.5kg · Remo con Barra 38.5kg';
    const history: GenOpts['history'] = [
      {
        role: 'user',
        text: `Genera el entreno de hoy para mí.\n\nContexto adicional: mis records:\n${RECORDS}`,
      },
      { role: 'model', text: '{"title":"Torso Hipertrofia: Reactivación","rationale":["ok"]}' },
    ];
    const gen = makeGen([
      res('{"title":"x","focus":"","rationale":[],"exercises":[]}'),
      res('{"rationale":"x","days":[]}'),
      res('Aquí tienes.'),
    ]);

    /* suggest: los récords de un turno anterior viajan en `history`, no en el prompt */
    await coach.runCoachTask(
      'suggest',
      { userText: 'dame una nueva, corta, que son las 10 de la noche', history },
      { generateFn: gen },
    );
    const enSuggest = gen.mock.calls[0]?.[0];
    expect(enSuggest?.prompt).not.toContain('CONVERSACIÓN PREVIA');
    expect(enSuggest?.prompt).not.toContain(RECORDS);
    expect(enSuggest?.prompt.trimEnd().endsWith('que son las 10 de la noche')).toBe(true);
    expect(enSuggest?.history?.map((m) => m.role)).toEqual(['user', 'model']);
    expect(enSuggest?.history?.[0]?.text).toContain(RECORDS);

    /* plan: ídem */
    await coach.runCoachTask('plan', { userText: '¿y la semana?', history }, { generateFn: gen });
    const enPlan = gen.mock.calls[1]?.[0];
    expect(enPlan?.prompt).not.toContain('CONVERSACIÓN PREVIA');
    expect(enPlan?.prompt).not.toContain(RECORDS);
    expect(enPlan?.history?.[0]?.text).toContain(RECORDS);

    /* chat: sigue siendo historial de Gemini, con el turno actual como prompt */
    await coach.runCoachTask('chat', { userText: '¿cómo voy?', history }, { generateFn: gen });
    const enChat = gen.mock.calls[2]?.[0];
    expect(enChat?.prompt).toBe('¿cómo voy?');
    expect(enChat?.history?.map((m) => m.role)).toEqual(['user', 'model']);
    expect(enChat?.history?.[0]?.text).toContain(RECORDS);
  });

  it('sin historial las cuatro tareas mandan el campo `history` vacío', async () => {
    const gen = makeGen([
      res('{"title":"x","focus":"","rationale":[],"exercises":[]}'),
      res('{"rationale":"x","days":[]}'),
      res('ok'),
      res('ok'),
    ]);

    await coach.runCoachTask('suggest', { userText: 'hola' }, { generateFn: gen });
    await coach.runCoachTask('plan', { userText: 'hola' }, { generateFn: gen });
    await coach.runCoachTask('analyze', { userText: 'hola' }, { generateFn: gen });
    await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });

    for (const call of gen.mock.calls) {
      expect(call[0].prompt).not.toContain('CONVERSACIÓN PREVIA');
      expect(call[0].history ?? []).toEqual([]);
    }
  });

  it('sin userText el prompt cierra con las reglas, sin cola de petición', async () => {
    const gen = makeGen([res('{"title":"x","focus":"","rationale":[],"exercises":[]}')]);

    await coach.runCoachTask('suggest', {}, { generateFn: gen });

    const prompt = gen.mock.calls[0]?.[0].prompt;
    expect(prompt).not.toContain('Petición del usuario');
    expect(prompt.endsWith('60-75 s).')).toBe(true);
  });

  it('bloque ```consulta``` → queryHistory y 2ª llamada con el MISMO system', async () => {
    seedSessions([SESION]);
    const gen = makeGen([
      res(
        'Déjame mirar tu historial.\n' +
          '```consulta\n{"ejercicio":"Press de Piso con Mancuernas","tipo":"full"}\n```',
      ),
      res('Con esos datos: mantén 80 kg y sube a 82,5 kg la próxima semana.'),
    ]);

    const out = await coach.runCoachTask(
      'chat',
      { userText: '¿cómo voy en press banca?' },
      { generateFn: gen },
    );

    expect(gen).toHaveBeenCalledTimes(2);
    const esperado = queryHistory(
      store.sessions.value,
      { exercise: NOMBRE, kind: 'full' },
      { unit: 'kg', exercises: store.exercises.value },
    );
    const segunda = gen.mock.calls[1]?.[0];
    expect(segunda?.prompt).toContain('DATOS DE LA CONSULTA');
    expect(segunda?.prompt).toContain(esperado);
    expect(segunda?.prompt).toContain('Continúa con tu respuesta.');
    expect(segunda?.prompt).not.toContain('```consulta');
    expect(segunda?.system).toBe(gen.mock.calls[0]?.[0].system);

    const historial = segunda?.history ?? [];
    expect(historial.map((m) => m.role)).toEqual(['user', 'model']);
    expect(historial[0]?.text).toBe('¿cómo voy en press banca?');
    expect(historial[1]?.text).toContain('```consulta');

    expect(out.consulted).toEqual([NOMBRE]);
    expect(out.text).toContain('Con esos datos');
    expect(out.text).not.toContain('```consulta');
  });
  it('aplica en el prompt y al consultar historial el consentimiento de cada nota', async () => {
    const entry = SESION.entries[0];
    const samples = [
      { notes: 'anotación antigua sin permiso' },
      { personalNote: 'anotación actual privada', coachNoteShared: false },
      { personalNote: 'anotación actual autorizada', coachNoteShared: true },
      { notes: 'anotación antigua autorizada', coachNoteShared: true },
      { personalNote: 'actual y única autorizada', notes: 'anterior suplida', coachNoteShared: true },
    ] satisfies Partial<typeof entry>[];
    seedSessions(samples.map((sample, i) => ({
      ...SESION,
      id: `nota-qa-${i}`,
      date: `2026-09-2${i}`,
      notes: 'anotación privada de toda la sesión',
      entries: [{ ...entry, ...sample }],
    })));
    const before = structuredClone(store.sessions.value);
    const gen = makeGen([
      res(`\`\`\`consulta\n{"ejercicio":"${NOMBRE}","tipo":"full"}\n\`\`\``),
      res('Respuesta local simulada'),
    ]);

    await coach.runCoachTask('chat', { userText: 'Revisa mis series' }, { generateFn: gen });

    expect(gen).toHaveBeenCalledTimes(2);
    for (const outbound of [gen.mock.calls[0]?.[0].system, gen.mock.calls[1]?.[0].prompt]) {
      expect(outbound).not.toContain('anotación antigua sin permiso');
      expect(outbound).not.toContain('anotación actual privada');
      expect(outbound).not.toContain('anotación privada de toda la sesión');
      expect(outbound).not.toContain('anterior suplida');
      expect(outbound).toContain('anotación actual autorizada');
      expect(outbound).toContain('anotación antigua autorizada');
      expect(outbound).toContain('actual y única autorizada');
    }
    expect(gen.mock.calls[1]?.[0].prompt).toContain('DATOS DE LA CONSULTA');
    expect(store.sessions.value).toEqual(before);
  });


  it('P6: el bucle de consulta respeta el tope de turnos y acota lo que añade', async () => {
    seedSessions([SESION]);
    /* 20 turnos de historial: `buildRequest` deja los 12 más recientes y el
       bucle tiene que MANTENER ese tope en la 2ª y la 3ª llamada (antes sumaba
       2 mensajes por vuelta y la 2ª salía con 14) */
    const history: GenOpts['history'] = Array.from({ length: 20 }, (_, i) => {
      const role: 'user' | 'model' = i % 2 ? 'model' : 'user';
      return { role, text: `turno ${i}` };
    });
    const prosa = 'Voy a mirar tu historial. '.repeat(60); /* > HISTORY_MODEL_LIMIT */
    const gen = makeGen([
      res(`${prosa}\n\`\`\`consulta\n{"ejercicio":"${NOMBRE}","tipo":"full"}\n\`\`\``),
      res(`${prosa}\n\`\`\`consulta\n{"ejercicio":"${NOMBRE}","tipo":"reciente"}\n\`\`\``),
      res('Con esos datos: mantén 80 kg.'),
    ]);

    await coach.runCoachTask(
      'chat',
      { userText: '¿cómo voy?', history, consultRounds: 2 },
      { generateFn: gen },
    );

    expect(gen).toHaveBeenCalledTimes(3);
    expect(gen.mock.calls.map((call) => call[0].history?.length ?? 0)).toEqual([12, 12, 12]);
    /* los turnos NUEVOS son pares petición + respuesta: el del usuario entra
       entero (es la petición completa) y el del modelo se acota, porque su
       prosa no aporta y el bloque ```consulta``` ya vive en `res.text` */
    const h = gen.mock.calls[2]?.[0].history ?? [];
    expect(h.filter((m) => m.role === 'user').map((m) => m.text)).toContain('¿cómo voy?');
    expect(h.some((m) => m.text.startsWith('DATOS DE LA CONSULTA'))).toBe(true);
    expect(
      h.filter((m) => m.role === 'model').every((m) => m.text.length <= HISTORY_MODEL_LIMIT),
    ).toBe(true);
    /* se pierden los turnos MÁS ANTIGUOS, nunca los recientes */
    expect(gen.mock.calls[0]?.[0].history?.[0]?.text).toBe('turno 8');
    expect(gen.mock.calls[0]?.[0].history?.[11]?.text).toBe('turno 19');
  });

  it('P6: el turno del usuario del bucle entra SIN recortar (es la petición completa)', async () => {
    seedSessions([SESION]);
    const pregunta = 'x'.repeat(1200); /* por encima de HISTORY_USER_LIMIT */
    const gen = makeGen([
      res('Miro tu historial.\n```consulta\n{"ejercicio":"' + NOMBRE + '"}\n```'),
      res('Hecho.'),
    ]);

    await coach.runCoachTask('analyze', { userText: pregunta }, { generateFn: gen });

    expect(gen).toHaveBeenCalledTimes(2);
    const historia = gen.mock.calls[1]?.[0].history ?? [];
    expect(historia.length).toBeLessThanOrEqual(6);
    expect(
      historia
        .filter((m) => m.role === 'user')
        .map((m) => m.text)
        .join('\n'),
    ).toContain(pregunta);
  });

  it('bloque ```memoria``` → requiere confirmación y sale del texto', async () => {
    const gen = makeGen([
      res('Te lo digo claro.\n\n```memoria\n- Prefiere entrenar por la mañana\n```'),
    ]);

    const out = await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });

    expect(out.text).toBe('Te lo digo claro.');
    expect(out.text).not.toContain('```memoria');
    expect(out.memoryAdded).toEqual([]);
    expect(out.memoryProposed?.[0]).toContain('Prefiere entrenar por la mañana');

    expect(store.settings.value.ai.memory ?? '').not.toContain('Prefiere entrenar por la mañana');
    expect(store.readState().settings.ai.memory ?? '').not.toContain('Prefiere entrenar por la mañana');
    expect(out.consulted).toEqual([]);
  });

  it('sin apiKey → chat y analyze: aviso amable, SIN lanzar y sin llamar a nadie', async () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: '   ' } });
    expect(coach.hasApiKey()).toBe(false);
    const gen = makeGen([res('nunca debería llegar')]);

    const chat = await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
    const analyze = await coach.runCoachTask(
      'analyze',
      { userText: '¿cómo voy?' },
      { generateFn: gen },
    );

    for (const out of [chat, analyze]) {
      expect(out.text).toContain('API key');
      expect(out.text).toContain('Ajustes');
      expect(out.payload).toBeUndefined();
      expect(out.memoryAdded).toEqual([]);
      expect(out.consulted).toEqual([]);
      expect(out.ms).toBeGreaterThanOrEqual(0);
      expect(out.origin).toBe('local'); /* no salió de la IA… */
      expect(out.fallback).toBeUndefined(); /* …pero tampoco falló nada */
    }
    expect(gen).not.toHaveBeenCalled();
  });

  it('sin apiKey → suggest y plan se resuelven en el dispositivo con payload aplicable', async () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: '' } });
    const gen = makeGen([res('{"title":"nunca","exercises":[]}')]);

    const sug = await coach.runCoachTask('suggest', {}, { generateFn: gen });
    expect(gen).not.toHaveBeenCalled();
    expect(sug.payload).toBeTruthy();
    expect(sug.origin).toBe('local');
    expect(sug.fallback).toBeUndefined();
    const payloadSug = sug.payload as Record<string, unknown>;
    expect(payloadSug.source).toBe('local');
    expect(Array.isArray(payloadSug.exercises)).toBe(true);
    expect((payloadSug.exercises as unknown[]).length).toBeGreaterThan(0);
    expect(sug.text).toContain('```json');
    expect(sug.text).toContain(payloadSug.title as string);

    /* el mismo payload que ve la vista es el que se aplica */
    const { routine: creada, unresolved } = coach.applySuggestionAsRoutine(sug.payload);
    expect(unresolved).toEqual([]);
    expect(creada).not.toBeNull();
    expect(creada?.source).toBe('generador'); /* 'local' se guarda como 'generador'  */
    expect(creada?.items.length).toBeGreaterThan(0);

    const plan = await coach.runCoachTask('plan', {}, { generateFn: gen });
    expect(gen).not.toHaveBeenCalled();
    const payloadPlan = plan.payload as { source: string; days: { date: string }[]; from: string };
    expect(payloadPlan.source).toBe('local');
    expect(payloadPlan.days).toHaveLength(7);
    expect(payloadPlan.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    /* el plan local cubre la semana en curso desde el lunes, así que `applyWeek`
       descarta los días ya pasados: se comprueba contra las fechas del payload */
    const hoy = today();
    const futuros = payloadPlan.days.filter((d) => d.date >= hoy);
    const aplicado = coach.applyWeek(plan.payload);
    expect(aplicado.days).toBe(futuros.length);
    expect(aplicado.skipped).toBe(payloadPlan.days.length - futuros.length);
    expect(aplicado.unresolved).toEqual([]);
    /* los días futuros SÍ quedan escritos (los del pasado, no) */
    for (const day of futuros) expect(store.schedule.value[day.date]).toBeDefined();
    expect(store.meta.value.lastPlanAt).toEqual(expect.any(String));
  });

  it('el fallback local de plan usa la semana pedida aunque no sea la actual', async () => {
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: '' } });
    const from = startOfWeek(addDays(today(), 14));
    const out = await coach.runCoachTask('plan', { from });
    const payload = out.payload as { from: string; days: { date: string }[] };

    expect(payload.from).toBe(from);
    expect(payload.days.map((day) => day.date)).toEqual(
      Array.from({ length: 7 }, (_, index) => addDays(from, index)),
    );
  });

  it('la IA recibe en contexto y prompt la semana elegida', async () => {
    const from = startOfWeek(addDays(today(), 14));
    const to = addDays(from, 6);
    const gen = makeGen([res(JSON.stringify({ days: [{ date: from, type: 'descanso', exercises: [] }] }))]);
    await coach.runCoachTask('plan', { from }, { generateFn: gen });
    const args = gen.mock.calls[0]?.[0];

    expect(args?.prompt).toContain(`Planifica la semana de entrenamiento del ${from} al ${to}`);
    expect(args?.system).toContain(`PLAN SEMANAL (${from} → ${to}, día a día)`);
  });

  it('con apiKey → suggest sigue yendo a la IA y el payload sale de su respuesta', async () => {
    const gen = makeGen([
      res(
        '{"title":"Propuesta IA","focus":"Pecho","rationale":["por cierto"],' +
          '"exercises":[{"name":"Press de Piso con Mancuernas","sets":4,"repMin":6,"repMax":8,' +
          '"weight":80,"rest":180,"notes":""}]}',
      ),
    ]);

    const out = await coach.runCoachTask('suggest', {}, { generateFn: gen });

    expect(gen).toHaveBeenCalledTimes(1);
    expect((out.payload as { title: string }).title).toBe('Propuesta IA');
    expect(out.adjustments?.[0]).toContain('sin historial');
    expect(JSON.parse(out.text)).toEqual(out.payload);
    expect(out.text).not.toContain('"weight":80');
  });

  it('con apiKey pero fallo de auth/red/cuota en suggest → plan local, sin lanzar', async () => {
    for (const kind of ['auth', 'network', 'quota'] as const) {
      const gen = makeFailing(new GeminiError(kind, `se cayó ${kind}`));
      const out = await coach.runCoachTask('suggest', {}, { generateFn: gen });

      expect(gen).toHaveBeenCalledTimes(1);
      expect((out.payload as { source: string }).source).toBe('local');
      expect(out.text).toContain('IA no disponible');
      expect(out.text).toContain('```json');
      /* el motivo NO se pierde: la vista lo enseña en el pie y en el aviso */
      expect(out.origin).toBe('local');
      expect(out.fallback).toEqual({ kind, message: `se cayó ${kind}` });
      expect(out.usage).toBeUndefined(); /* sin tokens: no hubo llamada buena */
    }
  });

  it('P6: un 429 diario cae al plan local con el motivo visible, sin reintentar', async () => {
    const gen = makeFailing(
      new GeminiError(
        'quota',
        'Cuota diaria de Gemini agotada: Quota exceeded for GenerateRequestsPerDayPerProject',
        429,
        true,
      ),
    );
    const out = await coach.runCoachTask('suggest', {}, { generateFn: gen });

    expect(gen).toHaveBeenCalledTimes(1);
    expect(out.origin).toBe('local');
    expect(out.payload).toBeTruthy();
    expect(out.fallback?.kind).toBe('quota');
    expect(out.fallback?.message).toContain('Cuota diaria de Gemini agotada');
    expect(out.text).toContain('IA no disponible');
  });

  it('un JSON ilegible de suggest/plan cae al plan local en vez de dejar payload vacío', async () => {
    const gen = makeGen([res('Perdona, no puedo darte JSON ahora mismo.')]);

    const out = await coach.runCoachTask('suggest', {}, { generateFn: gen });

    /* la llamada salió, pero la respuesta no traía propuesta parseable */
    expect(gen).toHaveBeenCalledTimes(1);
    expect(out.origin).toBe('local');
    expect(out.fallback?.kind).toBe('parse');
    expect(out.payload).toBeTruthy();
    expect((out.payload as { source: string }).source).toBe('local');
    expect(out.text).toContain('```json');
  });

  it('P2: una respuesta de la IA queda marcada como `model`, sin `fallback`', async () => {    const gen = makeGen([
      res('{"title":"Propuesta IA","focus":"","rationale":["ok"],"exercises":[{"name":"Plancha"}]}', {
        usage: { prompt: 100, candidates: 50, total: 150 },
      }),
    ]);

    const out = await coach.runCoachTask('suggest', {}, { generateFn: gen });

    expect(out.origin).toBe('model');
    expect(out.fallback).toBeUndefined();
    expect(out.usage).toEqual({ prompt: 100, candidates: 50, total: 150 });
  });

  it('con apiKey y un fallo que no compensa disfrazar → se propaga como antes', async () => {
    const blocked = makeFailing(new GeminiError('blocked', 'respuesta bloqueada'));
    await expect(coach.runCoachTask('suggest', {}, { generateFn: blocked })).rejects.toBeInstanceOf(
      GeminiError,
    );

    const sinRed = makeFailing(new GeminiError('network', 'sin conexión'));
    await expect(
      coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: sinRed }),
    ).rejects.toBeInstanceOf(GeminiError);
  });

  it('consultRounds: 0 → ni una segunda llamada y el bloque sale del texto', async () => {
    seedSessions([SESION]);
    const gen = makeGen([
      res('Miro tu historial.\n```consulta\n{"ejercicio":"Press de Piso con Mancuernas"}\n```'),
    ]);

    const out = await coach.runCoachTask(
      'chat',
      { userText: '¿tal?', consultRounds: 0 },
      { generateFn: gen },
    );

    expect(gen).toHaveBeenCalledTimes(1);
    expect(out.consulted).toEqual([]);
    expect(out.text).toBe('Miro tu historial.');
    expect(out.text).not.toContain('```consulta');
  });

  it('una consulta ilegible se ignora y no rompe la tarea', async () => {
    const gen = makeGen([res('```consulta\nesto no es json\n```\nRespuesta final.')]);

    const out = await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });

    expect(gen).toHaveBeenCalledTimes(1);
    expect(out.consulted).toEqual([]);
    expect(out.text).toContain('Respuesta final.');
    expect(out.text).not.toContain('```consulta');
  });

  it('bloque ```crear``` → out.creations con la propuesta y el bloque sale del texto', async () => {
    const gen = makeGen([
      res(
        'Te propongo uno nuevo.\n\n```crear\n[{"name":"Remo Kroc a una mano",' +
          '"group":"espalda","equip":"mancuernas_fijas","type":"compuesto","sets":3,' +
          '"rest":120,"repMin":8,"repMax":12,"unilateral":true,"desc":"Con apoyo en banco."}]\n```',
      ),
    ]);

    const out = await coach.runCoachTask('chat', { userText: 'inventa' }, { generateFn: gen });

    expect(out.creations).toEqual([
      {
        name: 'Remo Kroc a una mano',
        group: 'espalda',
        equip: 'mancuernas_fijas',
        type: 'compuesto',
        sets: 3,
        rest: 120,
        repMin: 8,
        repMax: 12,
        unilateral: true,
        desc: 'Con apoyo en banco.',
      },
    ]);
    expect(out.text).toContain('Te propongo uno nuevo.');
    expect(out.text).not.toContain('```crear');
    expect(out.payload).toBeUndefined();
  });

  it('sin bloque ```crear``` → creations vacías (y también sin key ni en el local)', async () => {
    const gen = makeGen([res('Aquí no propongo nada nuevo.')]);
    const out = await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });
    expect(out.creations).toEqual([]);

    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: '' } });
    const local = await coach.runCoachTask('suggest', {}, { generateFn: gen });
    expect(local.creations).toEqual([]);
    expect(gen).toHaveBeenCalledTimes(1);
  });
});

describe('applySuggestionAsRoutine', () => {
  it('local → tarjeta → resolver → sesión conserva 10/9/8/9 y snapshot recomendado', () => {
    const libraryExercise = store.exercises.value.find((exercise) => exercise.id === pressId());
    if (!libraryExercise) throw new Error('falta el ejercicio de prueba');
    const localExercise = {
      ...libraryExercise,
      sets: 4,
      repMin: 8,
      repMax: 12,
      equip: '',
    };
    const settings = { ...store.settings.value, goal: 'hipertrofia' as const, units: 'kg' as const };
    const targetReps = [10, 9, 8, 9];
    const local = localPlanner.localSuggest({
      settings,
      exercises: [localExercise],
      equipment: {},
      sessions: [],
      todayIso: today(),
      suggest: () => ({
        weight: 27.5,
        basis: 'salto desde 25 kg',
        weightAvailable: true,
        reps: 10,
        targetReps,
        recommendation: {
          sets: targetReps.map((reps) => ({ weight: 27.5, reps })),
          fromWeight: 25,
          jump: true,
        },
      }),
    });
    const proposed = local.exercises.find(
      (exercise) => (exercise as { exId?: string }).exId === pressId(),
    );
    expect(proposed).toMatchObject({
      targetReps,
      recommendation: { fromWeight: 25, jump: true, sets: targetReps.map((reps) => ({ weight: 27.5, reps })) },
    });

    const untrusted = coach.resolveCoachItems(proposed ? [proposed] : []);
    expect(untrusted.items[0]?.recommendation).toBeUndefined();
    expect(untrusted.items[0]?.targetReps).toBeUndefined();
    const legacy = coach.resolveCoachItems(proposed ? [proposed] : [], { legacyTargets: true });
    expect(legacy.items[0]?.targetReps).toEqual(targetReps);
    expect(legacy.items[0]?.recommendation).toBeUndefined();

    const resolved = coach.resolveCoachItems(proposed ? [proposed] : [], {
      preserveAdaptive: true,
    });
    expect(resolved.unresolved).toEqual([]);
    expect(resolved.items[0]).toMatchObject({ targetReps, recommendation: { fromWeight: 25, jump: true } });

    const started = sessionState.startFromPlan(resolved.items, { name: 'Local exacto' });
    expect(started.entries[0]?.sets.map(({ weight, reps }) => ({ weight, reps }))).toEqual(
      targetReps.map((reps) => ({ weight: 27.5, reps })),
    );
    expect(started.entries[0]?.adaptation?.recommended).toMatchObject({
      fromWeight: 25,
      jump: true,
      sets: targetReps.map((reps) => ({ weight: 27.5, reps })),
    });
    expect(started.plan?.[0]).toMatchObject({ targetReps, recommendation: { fromWeight: 25, jump: true } });

    sessionState.toggleSetAt(0, 0);
    const finished = sessionState.finishSession();
    expect(finished.ok).toBe(true);
    if (finished.ok) {
      expect(finished.session.entries[0]?.adaptation?.recommended).toMatchObject({
        fromWeight: 25,
        jump: true,
        sets: targetReps.map((reps) => ({ weight: 27.5, reps })),
      });
      expect(finished.session.entries[0]?.sets[0]).toMatchObject({ setIndex: 0, weight: 27.5, reps: 10 });
    }
  });

  it('arranca el plan local con las reps alcanzables sin modificar el rango de la rutina', () => {
    const exId = pressId();
    const state = store.readState();
    state.sessions = [
      {
        ...SESION,
        plan: [{ exId, sets: 4, repMin: 8, repMax: 12 }],
        entries: [{
          exId,
          sets: [0, 1].map((setIndex) => ({ done: true, setIndex, weight: 22.5, reps: 7 })),
          adaptation: {
            feedback: 'difficulty',
            recommended: { sets: Array.from({ length: 4 }, () => ({ weight: 22.5, reps: 10 })) },
          },
        }],
      },
    ];
    store.writeState(state);
    store.refresh();
    const out = buildAdaptiveDecision({
      sessions: store.sessions.value, exId, unit: 'kg', prescription: { sets: 4, repMin: 8, repMax: 12 },
    });
    const proposal = { exId, sets: 4, repMin: 8, repMax: 12, ...out };
    const { items } = coach.resolveCoachItems([proposal], { preserveAdaptive: true });
    expect(coach.resolveCoachItems([proposal]).items[0]?.recommendation).toBeUndefined();
    expect(items[0]).toMatchObject({ repMin: 8, repMax: 12, targetReps: [7, 7, 10, 10] });
    const started = sessionState.startFromPlan(items, { name: 'Plan local con dificultad' });
    expect(started.entries[0]?.sets.map(({ weight, reps }) => ({ weight, reps }))).toEqual(
      [7, 7, 10, 10].map((reps) => ({ weight: 22.5, reps })),
    );
  });

  it('resolveCoachItems conserva el origen de peso de la propuesta local', () => {
    const basis = 'Repite 25 kg: cumpliste la serie prevista';
    const resolved = coach.resolveCoachItems([
      { name: NOMBRE, sets: 3, weight: 25, basis },
    ]);

    expect(resolved.items[0]).toMatchObject({ exId: pressId(), weight: 25, basis });
    expect(resolved.unresolved).toEqual([]);
  });

  it('conserva el par de superserie que propone el coach', () => {
    const { routine } = coach.applySuggestionAsRoutine({
      title: 'Par',
      source: 'ia',
      exercises: [
        { name: 'Plancha', sets: 3, weight: 0, superset: 'A' },
        { name: 'Remo con Barra', sets: 3, weight: 18, superset: 'A' },
      ],
    });
    /* el par tiene que sobrevivir al guardado: era lo que se perdía */
    const ids = routine?.items.map((item) => item.superset) ?? [];
    expect(ids[0]).toBeTruthy();
    expect(ids[0]).toBe(ids[1]);
    /* la letra del modelo NO puede ser el id: dos rutinas con «A» se fusionaban */
    expect(ids[0]).not.toBe('A');
  });

  it('mantiene la superserie automática que requiere repartir los discos entre ambos montajes', () => {
    store.patchSettings({
      units: 'lb',
      bars: { ...store.settings.value.bars, iron: true },
    });
    const { routine } = coach.applySuggestionAsRoutine({
      title: 'Dos montajes',
      source: 'ia',
      exercises: [
        { name: 'Remo con Barra', weight: 20, sets: 3, superset: 'A', rest: 20 },
        { name: 'Pull Over', weight: 10, sets: 3, superset: 'A', rest: 90 },
      ],
    });
    expect(routine?.items[0].superset).toMatch(/^coach-/);
    const live = sessionState.startFromRoutine(routine!.id)!;
    expect(live.entries[0].superset).toMatch(/^coach-/);
    expect(live.entries[1].superset).toBe(live.entries[0].superset);
    expect(live.entries.map((e) => e.sets.map((set) => set.weight))).toEqual([
      [20, 20, 20],
      [10, 10, 10],
    ]);
    expect(live.entries[0].restSec).toBe(20);
  });

  it('vuelve a comprobar el material y el descanso al iniciar una rutina guardada de Coach', () => {
    const { routine } = coach.applySuggestionAsRoutine({
      title: 'Par guardado',
      source: 'ia',
      exercises: [
        { name: 'Remo con Barra', weight: 18, superset: 'A', rest: 20 },
        { name: 'Plancha', weight: 0, superset: 'A', rest: 90 },
      ],
    });
    expect(routine?.items[0].superset).toBeTruthy();
    store.setEquipment('barra_olimpica', false);
    const live = sessionState.startFromRoutine(routine!.id)!;
    expect(live.entries).toHaveLength(2);
    expect(live.entries.every((e) => !e.superset)).toBe(true);
    expect(live.entries[0].restSec).toBe(180);
    expect(live.plan?.every((item) => !item.superset)).toBe(true);
    expect(store.findRoutine(routine!.id)?.items[0].superset).toBeTruthy();
  });

  it('crea la rutina con source ia, reporta lo que no resuelve y persiste', () => {
    const out = coach.applySuggestionAsRoutine({
      title: 'Empuje del coach',
      focus: 'Pecho y tríceps',
      source: 'ia',
      notes: 'Sesión de hoy',
      rationale: ['Basado en tu historial', 'Días suficientes de descanso'],
      exercises: [
        {
          name: NOMBRE,
          sets: 4,
          repMin: 6,
          repMax: 8,
          weight: 80,
          rest: 180,
          notes: 'Baja controlado',
        },
        { name: 'Ejercicio inventado por el modelo', sets: 3 },
      ],
    });

    /* LO QUE ANTES DESAPARECÍA SIN DECIR NADA: ahora vuelve con nombre y razón */
    expect(out.unresolved).toHaveLength(1);
    expect(out.unresolved[0]?.name).toBe('Ejercicio inventado por el modelo');
    expect(out.unresolved[0]?.reason).toBe('no está en tu biblioteca');
    expect(out.deferred).toBe(true);
    expect(out.routine).toBeNull();
    expect(store.routines.value).toHaveLength(0);

    /* Tras descartar el no disponible, el reintento crea solo lo restante. */
    const { routine: creada, unresolved } = coach.applySuggestionAsRoutine({
      title: 'Empuje del coach',
      focus: 'Pecho y tríceps',
      source: 'ia',
      notes: 'Sesión de hoy',
      rationale: ['Basado en tu historial', 'Días suficientes de descanso'],
      exercises: [
        {
          name: NOMBRE,
          sets: 4,
          repMin: 6,
          repMax: 8,
          weight: 80,
          rest: 180,
          notes: 'Baja controlado',
        },
      ],
    });
    expect(unresolved).toEqual([]);

    expect(creada).not.toBeNull();
    expect(creada?.name).toBe('Empuje del coach');
    expect(creada?.focus).toBe('Pecho y tríceps');
    expect(creada?.source).toBe('ia');
    expect(creada?.notes).toBe(
      'Sesión de hoy | Basado en tu historial Días suficientes de descanso',
    );
    expect(creada?.items).toHaveLength(1);
    expect(creada?.items[0]).toEqual({
      exId: pressId(),
      sets: 4,
      repMin: 6,
      repMax: 8,
      rest: 180,
      weight: 80,
      notes: 'Baja controlado',
    });

    const ids = store.routines.value.map((r) => r.id);
    expect(ids).toContain(creada?.id);
    expect(persistedRoutines().map((r) => r.id)).toContain(creada?.id);
  });

  it('inválido → sin rutina', () => {
    expect(coach.applySuggestionAsRoutine(null).routine).toBeNull();
    expect(coach.applySuggestionAsRoutine('un texto').routine).toBeNull();
    expect(coach.applySuggestionAsRoutine({ title: 'Sin ejercicios' }).routine).toBeNull();
    expect(coach.applySuggestionAsRoutine({ title: 'Vacía', exercises: [] }).routine).toBeNull();
    expect(
      coach.applySuggestionAsRoutine({
        title: 'Nada resuelto',
        exercises: [{ name: 'Ejercicio inventado por el modelo' }],
      }).routine,
    ).toBeNull();
    expect(store.routines.value).toHaveLength(0);
  });

  it('un conflicto de atributos NO matchea: el motivo viaja en unresolved', () => {
    /* «… con barra inclinado» existe en la biblioteca SIN la inclinación: con el
       umbral viejo (0,6) se reescribía y se perdía «inclinado» (spec §3.1). */
    const { routine, unresolved } = coach.applySuggestionAsRoutine({
      title: 'Inclinado',
      exercises: [{ name: 'Press de Piso con Mancuernas inclinado', sets: 3 }],
    });

    expect(routine).toBeNull();
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]?.name).toBe('Press de Piso con Mancuernas inclinado');
    expect(unresolved[0]?.reason).toContain('no cumple');
    expect(unresolved[0]?.reason).toContain('inclinado');
    expect(unresolved[0]?.candidate?.name).toBe(NOMBRE);
    expect(store.routines.value).toHaveLength(0);
  });

  it('un nombre exacto sí se asocia y no queda nada sin resolver', () => {
    const { routine, unresolved } = coach.applySuggestionAsRoutine({
      title: 'Casi exacto',
      exercises: [{ name: 'Press de Piso con Mancuernas', sets: 3 }],
    });
    expect(unresolved).toEqual([]);
    expect(routine?.items).toHaveLength(1);
    expect(routine?.items[0]?.exId).toBe(pressId());
  });

  it('admite exId directo, mantiene peso cero y reporta ids fuera de biblioteca', () => {
    const { routine, unresolved } = coach.applySuggestionAsRoutine({
      title: 'Por id',
      items: [{ exId: pressId(), weight: 0 }, { exId: 'ejercicio-borrado' }],
    });
    expect(routine?.items[0]).toMatchObject({ exId: pressId(), weight: 0 });
    expect(unresolved).toEqual([{ name: 'ejercicio-borrado', reason: 'ya no está en tu biblioteca' }]);
  });

  it('la preview conserva el exId si hay nombres duplicados y guarda ese item', () => {
    const source = store.exercises.value.find((exercise) => exercise.id === pressId());
    if (!source) throw new Error('falta el ejercicio base del fixture');
    const duplicate = { ...source, id: 'duplicate-press-id' };
    const state = store.readState();
    store.writeState({ ...state, exercises: [...store.exercises.value, duplicate] });
    store.refresh();

    const preview = routinesHelpers.toSuggestion(
      { title: 'Por id', items: [{ exId: duplicate.id, name: source.name }] },
      store.exercises.value,
    );
    expect(preview?.exercises[0]?.exId).toBe(duplicate.id);

    const { routine } = coach.applySuggestionAsRoutine(preview);
    expect(routine?.items[0]?.exId).toBe(duplicate.id);

    /* Un ID viejo puede parecer un nombre válido; preview debe marcarlo como
       id-only para que el guardado no lo convierta en un match por nombre. */
    const staleIdPreview = routinesHelpers.toSuggestion(
      { title: 'ID antiguo', items: [{ exId: source.name }] },
      store.exercises.value,
    );
    expect(staleIdPreview?.exercises[0]?.idOnly).toBe(true);
    const stale = coach.applySuggestionAsRoutine(staleIdPreview);
    expect(stale.routine).toBeNull();
    expect(stale.unresolved).toEqual([{ name: source.name, reason: 'ya no está en tu biblioteca' }]);
  });

  it('un update sin título conserva el nombre existente', () => {
    const initial = coach.applySuggestionAsRoutine({
      title: 'Nombre original',
      exercises: [{ name: NOMBRE }],
    }).routine;
    expect(initial).not.toBeNull();
    const out = coach.applySuggestionAsRoutine({
      action: 'update',
      routineId: initial?.id,
      exercises: [{ name: NOMBRE, sets: 4 }],
    });
    expect(out.updated).toBe(true);
    expect(out.routine?.name).toBe('Nombre original');
  });

  it('un update con un item no resuelto se difiere sin cambiar la rutina', () => {
    const initial = coach.applySuggestionAsRoutine({
      title: 'Nombre original',
      exercises: [{ name: NOMBRE, sets: 3 }],
    }).routine;
    if (!initial) throw new Error('rutina base no creada');
    const before = structuredClone(store.routines.value.find((item) => item.id === initial.id));
    const out = coach.applySuggestionAsRoutine({
      action: 'update',
      routineId: initial.id,
      exercises: [{ name: NOMBRE, sets: 4 }, { name: 'Ejercicio inventado', sets: 3 }],
    });

    expect(out.routine).toBeNull();
    expect(out.deferred).toBe(true);
    expect(out.unresolved[0]?.reason).toBe(coach.CREABLE_REASON);
    expect(store.routines.value.find((item) => item.id === initial.id)).toEqual(before);
  });
});

describe('applyWeek', () => {
  it('convierte una sola vez la carga de Gemini si cambio de libras a kg antes de entrenar', async () => {
    const { todayPlan } = await import('@/ui/hoy-helpers');
    store.patchSettings({ units: 'lb' });
    coach.applyWeek({ source: 'ia', days: [
      { date: INICIO_SEMANA, type: 'entreno', exercises: [
        { name: NOMBRE, sets: 2, repMin: 6, repMax: 8, weight: 50, targetReps: [8, 7] },
      ] },
    ] }, INICIO_SEMANA);
    store.patchSettings({ units: 'kg' });
    const plan = todayPlan(store.schedule.value[INICIO_SEMANA], store.routines.value, [], INICIO_SEMANA);
    const entry = sessionState.startFromPlan(plan.items, { name: 'Gemini' }).entries[0];
    expect(entry?.sets[0]?.weight).toBeCloseTo(22.68, 2);
    expect(entry?.adaptation?.recommended.sets[0]?.weight).toBe(entry?.sets[0]?.weight);
  });


  it('mantiene los objetivos de Gemini desde el calendario hasta la sesión sin inventar pesos', async () => {
    const { todayPlan } = await import('@/ui/hoy-helpers');
    const targetReps = [10, 9, 8];
    const exercise = { name: NOMBRE, sets: 3, repMin: 8, repMax: 12, targetReps, basis: 'Consolidar' };
    coach.applyWeek({ source: 'ia', days: [
      { date: INICIO_SEMANA, type: 'entreno', exercises: [exercise] },
    ] }, INICIO_SEMANA);
    const plan = todayPlan(store.schedule.value[INICIO_SEMANA], store.routines.value, [], INICIO_SEMANA);
    const started = sessionState.startFromPlan(plan.items, { name: 'Gemini' });
    const entry = started.entries[0];
    expect(entry?.sets.map(set => set.target)).toEqual(targetReps);
    expect(entry?.sets.map(set => set.weight)).toEqual(['', '', '']);
    expect(entry?.basis).toContain('Consolidar');
  });

  /* El plan se aplica comparando contra HOY: los días pasados se descartan. Los
     fixtures usan una semana FUTURA fija y se le pasa a `applyWeek` el lunes de
     esa semana como `todayIso`, así el test no depende del reloj. */
  const LUNES = INICIO_SEMANA;

  it('escribe los 7 días, guarda los ejercicios en el plan del día y marca lastPlanAt', () => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const date = addDays(LUNES, i);
      const descanso = i === 6;
      return {
        date,
        type: descanso ? 'descanso' : 'entreno',
        title: descanso ? 'Descanso' : `Empuje ${i + 1}`,
        focus: descanso ? '' : 'Pecho',
        exercises: descanso
          ? []
          : [{ name: NOMBRE, sets: 4, repMin: 6, repMax: 8, weight: 80, rest: 180, notes: '' }],
      };
    });

    const aplicado = coach.applyWeek(
      {
        source: 'ia',
        rationale: 'Reparto con 48 h entre grupos',
        days,
      },
      LUNES,
    );

    expect(aplicado).toEqual({ days: 7, routines: 0, unresolved: [], skipped: 0 });
    expect(Object.keys(store.schedule.value).sort()).toEqual(
      Array.from({ length: 7 }, (_, i) => addDays(LUNES, i)),
    );

    expect(store.schedule.value[LUNES]).toMatchObject({
      status: 'planned',
      type: 'entreno',
      title: 'Empuje 1',
      focus: 'Pecho',
      source: 'ia',
    });
    const descanso = addDays(LUNES, 6);
    expect(store.schedule.value[descanso]).toMatchObject({
      status: 'rest',
      type: 'descanso',
      title: 'Descanso',
    });
    expect(store.schedule.value[descanso]?.routineId).toBeUndefined();

    /* el plan semanal NO ensucia «Mis rutinas»: los ejercicios quedan en el día */
    expect(store.routines.value).toHaveLength(0);
    expect(store.schedule.value[LUNES]?.routineId).toBeUndefined();
    expect(store.schedule.value[LUNES]?.plan).toMatchObject([{ exId: pressId(), sets: 4 }]);
    expect(persistedRoutines()).toHaveLength(0);

    expect(store.meta.value.lastPlanAt).toEqual(expect.any(String));
    expect((store.readState().meta as Record<string, unknown>).lastPlanAt).toEqual(
      expect.any(String),
    );
  });

  it('los días ANTERIORES a hoy se descartan y se cuentan en skipped', () => {
    const aplicado = coach.applyWeek(
      {
        source: 'ia',
        days: [
          { date: addDays(LUNES, -2), type: 'entreno', title: 'Pasado', exercises: [] },
          { date: addDays(LUNES, -1), type: 'descanso', title: 'Pasado', exercises: [] },
          { date: LUNES, type: 'descanso', title: 'Hoy', exercises: [] },
          { date: addDays(LUNES, 1), type: 'descanso', title: 'Futuro', exercises: [] },
        ],
      },
      LUNES,
    );

    expect(aplicado).toEqual({ days: 2, routines: 0, unresolved: [], skipped: 2 });
    expect(store.schedule.value[addDays(LUNES, -2)]).toBeUndefined();
    expect(store.schedule.value[addDays(LUNES, -1)]).toBeUndefined();
    expect(store.schedule.value[LUNES]?.title).toBe('Hoy');
    expect(store.schedule.value[addDays(LUNES, 1)]?.title).toBe('Futuro');
  });

  it('no pisa el plan previo si todos los ejercicios del día están vetados', () => {
    store.setDay(LUNES, {
      status: 'planned',
      type: 'entreno',
      title: 'Plan guardado',
      plan: [{ exId: pressId(), sets: 3 }],
    });
    store.setExerciseAllowed(pressId(), false);
    const out = coach.applyWeek(
      {
        days: [{ date: LUNES, type: 'entreno', title: 'Propuesta imposible', exercises: [{ name: NOMBRE }] }],
      },
      LUNES,
    );

    expect(out.days).toBe(0);
    expect(out.omittedDates).toEqual([LUNES]);
    expect(out.unresolved[0]?.reason).toBe('Ejercicio vetado en Ajustes');
    expect(store.schedule.value[LUNES]).toMatchObject({
      title: 'Plan guardado',
      plan: [{ exId: pressId(), sets: 3 }],
    });
  });

  it('no aplica fechas fuera de la semana solicitada', () => {
    const otherWeek = addDays(LUNES, 14);
    const out = coach.applyWeek(
      { days: [{ date: otherWeek, type: 'descanso', title: 'Otra semana', exercises: [] }] },
      LUNES,
      LUNES,
    );

    expect(out.days).toBe(0);
    expect(out.skipped).toBe(1);
    expect(store.schedule.value[otherWeek]).toBeUndefined();
  });

  it('lo que no resuelve se acumula en unresolved y no crea rutina vacía', () => {
    const aplicado = coach.applyWeek(
      {
        source: 'ia',
        days: [
          {
            date: LUNES,
            type: 'entreno',
            title: 'Empuje',
            focus: 'Pecho',
            exercises: [
              { name: NOMBRE, sets: 4, repMin: 6, repMax: 8, weight: 80, rest: 180, notes: '' },
              { name: 'Press de Piso con Mancuernas inclinado', sets: 3 },
            ],
          },
          {
            date: addDays(LUNES, 1),
            type: 'entreno',
            title: 'Tirón',
            focus: 'Espalda',
            exercises: [{ name: 'Kroc Row unilateral con mancuerna', sets: 3 }],
          },
        ],
      },
      LUNES,
    );

    expect(aplicado.days).toBe(1);
    expect(aplicado.skipped).toBe(0);
    expect(aplicado.omittedDates).toEqual([addDays(LUNES, 1)]);
    /* el segundo día, con solo un nombre desconocido, se deja intacto */
    expect(aplicado.routines).toBe(0);
    expect(store.schedule.value[LUNES]?.plan).toBeDefined();
    expect(aplicado.unresolved.map((u) => u.name)).toEqual([
      'Press de Piso con Mancuernas inclinado',
      'Kroc Row unilateral con mancuerna',
    ]);
    expect(aplicado.unresolved[0]?.reason).toContain('inclinado');
    expect(aplicado.unresolved[1]?.reason).toBe('no está en tu biblioteca');
    expect(store.schedule.value[addDays(LUNES, 1)]).toBeUndefined();
  });

  it('sanea los números raros del modelo antes de guardarlos', () => {
    coach.applyWeek(
      {
        days: [
          {
            date: LUNES,
            type: 'entreno',
            title: 'Empuje',
            exercises: [
              {
                name: NOMBRE,
                sets: 40,
                repMin: 9,
                repMax: 5,
                rest: 50000,
                weight: 9999,
              },
            ],
          },
        ],
      },
      LUNES,
    );

    const plan = store.schedule.value[LUNES]?.plan as Record<string, unknown>[] | undefined;
    expect(plan?.[0]).toMatchObject({ sets: 12, repMin: 9, repMax: 9, rest: 600, weight: 500 });
  });

  it('un plan sin days no toca ni el calendario ni meta', () => {
    expect(coach.applyWeek(null)).toEqual({ days: 0, routines: 0, unresolved: [], skipped: 0 });
    expect(coach.applyWeek({ rationale: 'nada' })).toEqual({
      days: 0,
      routines: 0,
      unresolved: [],
      skipped: 0,
    });
    expect(store.schedule.value).toEqual({});
    expect(store.meta.value.lastPlanAt).toBeNull();
  });
});

describe('partitionUnresolved', () => {
  const PAYLOAD = {
    title: 'Empuje con uno nuevo',
    exercises: [
      { name: NOMBRE, sets: 4 },
      {
        name: 'Kroc Row unilateral con mancuerna',
        isNew: true,
        group: 'espalda',
        equip: 'mancuernas_ajustables',
        type: 'compuesto',
        sets: 3,
        rest: 150,
      },
      { name: 'Press de Piso con Mancuernas inclinado', sets: 3 },
    ],
  };

  it('separa lo creable («no está en tu biblioteca») de lo vetado (conflicto)', () => {
    const unresolved: UnresolvedName[] = [
      { name: 'Kroc Row unilateral con mancuerna', reason: coach.CREABLE_REASON },
      {
        name: 'Press de Piso con Mancuernas inclinado',
        reason: '«Press de Piso con Mancuernas» no cumple: inclinado',
        candidate: { id: 'press-de-piso-con-mancuernas', name: NOMBRE },
      },
      { name: 'Remo que nadie conoce', reason: coach.CREABLE_REASON },
    ];

    const { creatable, warnings } = coach.partitionUnresolved(unresolved, PAYLOAD);

    expect(creatable.map((item) => item.name)).toEqual([
      'Kroc Row unilateral con mancuerna',
      'Remo que nadie conoce',
    ]);
    expect(warnings).toEqual([
      {
        name: 'Press de Piso con Mancuernas inclinado',
        reason: '«Press de Piso con Mancuernas» no cumple: inclinado',
        candidate: { id: 'press-de-piso-con-mancuernas', name: NOMBRE },
      },
    ]);

    /* los atributos salen del MISMO payload, no se inventan */
    expect(creatable[0]).toEqual({
      name: 'Kroc Row unilateral con mancuerna',
      group: 'espalda',
      equip: 'mancuernas_ajustables',
      type: 'compuesto',
      sets: 3,
      rest: 150,
    });
    /* y un nombre sin atributos en el payload sigue siendo creable (solo el
       nombre: `proposalToDraft` infiere el resto) */
    expect(creatable[1]).toEqual({ name: 'Remo que nadie conoce' });
  });

  it('sin payload o sin unresolved devuelve lo mínimo', () => {
    expect(coach.partitionUnresolved([], PAYLOAD)).toEqual({ creatable: [], warnings: [] });
    expect(coach.partitionUnresolved([{ name: 'X', reason: coach.CREABLE_REASON }], null)).toEqual({
      creatable: [{ name: 'X' }],
      warnings: [],
    });
  });

  it('un mismo nombre repetido (dos días) es UNA sola tarjeta', () => {
    const { creatable, warnings } = coach.partitionUnresolved(
      [
        { name: 'Remo que nadie conoce', reason: coach.CREABLE_REASON },
        { name: 'remo que nadie conoce', reason: coach.CREABLE_REASON },
      ],
      null,
    );
    expect(creatable).toEqual([{ name: 'Remo que nadie conoce' }]);
    expect(warnings).toEqual([]);
  });

  it('e2e: aplicar → crear → volver a aplicar ya resuelve el exId nuevo', () => {
    const payload = { title: 'Nuevo', exercises: [{ name: 'Kroc Row unilateral con mancuerna' }] };

    /* 1 · aplicar ANTES de crear: el nombre no resuelve (es lo que hoy era
       solo un aviso «sin usar») */
    const primero = coach.applySuggestionAsRoutine(payload);
    expect(primero.routine).toBeNull();
    expect(primero.unresolved).toHaveLength(1);
    expect(primero.unresolved[0]?.reason).toBe('no está en tu biblioteca');

    /* 2 · la partición lo ofrece como creable, nunca como veto */
    const { creatable, warnings } = coach.partitionUnresolved(primero.unresolved, payload);
    expect(warnings).toEqual([]);
    expect(creatable).toHaveLength(1);

    /* 3 · crearlo (el clic de la tarjeta) y volver a aplicar */
    const result = create.createExerciseFromAI({
      ...creatable[0],
      group: 'espalda',
      equip: 'mancuernas_ajustables',
      type: 'compuesto',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const segundo = coach.applySuggestionAsRoutine(payload);
    expect(segundo.unresolved).toEqual([]);
    expect(segundo.routine?.items).toHaveLength(1);
    expect(segundo.routine?.items[0]?.exId).toBe(result.exercise.id);
  });
});

describe('hasApiKey', () => {
  it('lee settings.ai.apiKey y recorta los espacios', () => {
    expect(coach.hasApiKey()).toBe(true);
    store.patchSettings({ ai: { ...store.settings.value.ai, apiKey: '  ' } });
    expect(coach.hasApiKey()).toBe(false);
  });
});

/* ---------- ajustes: lo que el auto-test  hacía con `A.setSettingPath` ----------
   Están aquí (y no en `store.test.ts`, que lleva otro agente) porque son aserciones
   sueltas sobre exports ya existentes del store y este fichero ya manipula
   `settings` fuera de su ámbito de coach. */

describe('ajustes anidados ', () => {
  it('escribe rutas anidadas sin pisar el resto del objeto y lo persiste', () => {
    const model = store.settings.value.ai.model;

    store.setSettingsPath('bars.olimpica', 20);
    store.setSettingsPath('ai.maxTokens', 2048);

    expect(store.settings.value.bars.olimpica).toBe(20);
    expect(store.settings.value.bars.ez).toBe(0);
    expect(store.settings.value.ai.maxTokens).toBe(2048);
    expect(store.settings.value.ai.model).toBe(model);
    expect(store.settings.value.ai.apiKey).toBe('test-key');

    /* escrito de verdad en `pulso.state` (lectura-modificación-escritura) */
    store.refresh();
    expect(store.settings.value.bars.olimpica).toBe(20);
    expect(store.settings.value.ai.maxTokens).toBe(2048);
    expect(store.settings.value.ai.model).toBe(model);
  });

  it('una ruta vacía no rompe ni borra nada', () => {
    const maxTokens = store.settings.value.ai.maxTokens;
    store.setSettingsPath('', 1);
    store.setSettingsPath('.maxTokens', 1);
    expect(store.settings.value.ai.maxTokens).toBe(maxTokens);
  });
});

describe('discos: el modo se recuerda por ejercicio ', () => {
  it('guarda el modo elegido para ESE ejercicio y lo deja tras refresh()', () => {
    store.rememberPlateMode('press-de-piso-con-mancuernas', 'db2');

    expect(store.settings.value.plateModes['press-de-piso-con-mancuernas']).toBe('db2');
    expect(store.settings.value.plateModes['remo-con-mancuerna-a-una-mano']).toBeUndefined();

    store.refresh();
    expect(store.settings.value.plateModes['press-de-piso-con-mancuernas']).toBe('db2');
  });
});

describe('material («equipo: detecta material faltante» / «disponible al activarlo»)', () => {
  it('apagar y encender el material cambia la disponibilidad y se persiste', () => {
    const press = store.exercises.value.find(
      (e) => e.id === 'press-de-piso-con-mancuernas',
    ) as Exercise;
    expect(press).toBeDefined();

    store.setEquipment('mancuernas_ajustables', false);
    store.setEquipment('mancuernas_fijas', false);
    expect(isAvailable(press, store.equipment.value)).toBe(false);

    store.setEquipment('mancuernas_ajustables', true);
    expect(isAvailable(press, store.equipment.value)).toBe(true);

    store.refresh();
    expect(store.equipment.value.mancuernas_ajustables).toBe(true);
    expect(store.equipment.value.mancuernas_fijas).toBe(false);
  });
});

describe('D4: bucle de consultas acotado', () => {
  it('consultRounds se limita y el historial nunca supera el tope de la tarea', async () => {
    seedSessions([SESION]);
    const gen = makeGen([
      res(`Miro tu historial.\n\`\`\`consulta\n{"ejercicio":"${NOMBRE}"}\n\`\`\``),
    ]);

    const out = await coach.runCoachTask(
      'analyze',
      { userText: '¿cómo voy?', consultRounds: 99 },
      { generateFn: gen },
    );

    expect(gen).toHaveBeenCalledTimes(coach.MAX_CONSULT_ROUNDS + 1);
    expect(out.consulted).toHaveLength(coach.MAX_CONSULT_ROUNDS);
    for (const call of gen.mock.calls) {
      expect(call[0].history?.length ?? 0).toBeLessThanOrEqual(PROMPT_HISTORY_LIMIT);
    }
  });

  it('propaga el AbortSignal de las opciones y el de las dependencias', async () => {
    const fromOpts = new AbortController().signal;
    const optsGen = makeGen([res('ok')]);
    await coach.runCoachTask('chat', { userText: 'hola', signal: fromOpts }, { generateFn: optsGen });
    expect(optsGen.mock.calls[0]?.[0].signal).toBe(fromOpts);

    const fromDeps = new AbortController().signal;
    const depsGen = makeGen([res('ok')]);
    await coach.runCoachTask(
      'chat',
      { userText: 'hola' },
      { generateFn: depsGen, signal: fromDeps },
    );
    expect(depsGen.mock.calls[0]?.[0].signal).toBe(fromDeps);
  });
});

describe('bloque ```rutina``` del chat', () => {
  it('extrae la rutina, quita el bloque del texto y respeta la memoria al final', async () => {
    const gen = makeGen([
      res(
        'Listo.\n' +
          '```rutina\n' +
          `{"action":"create","title":"Mi rutina","exercises":[{"name":"${NOMBRE}",` +
          '"sets":3,"repMin":8,"repMax":12,"rest":90}]}\n' +
          '```\n' +
          '```memoria\n- dato nuevo\n```',
      ),
    ]);

    const out = await coach.runCoachTask(
      'chat',
      { userText: 'crea esta rutina' },
      { generateFn: gen },
    );

    expect(out.routinePayload).toMatchObject({ action: 'create', title: 'Mi rutina' });
    expect(out.text).toBe('Listo.');
    expect(out.text).not.toContain('```rutina');
    expect(out.memoryProposed).toEqual(['- dato nuevo']);
  });

  it('sin bloque rutina el texto queda idéntico a como estaba', async () => {
    const gen = makeGen([res('Solo conversamos.')]);
    const out = await coach.runCoachTask('chat', { userText: 'hola' }, { generateFn: gen });

    expect(out.text).toBe('Solo conversamos.');
    expect(out.routinePayload).toBeUndefined();
  });

  it('action update actualiza la rutina existente por nombre sin duplicarla', () => {
    const existing = store.addRoutine({
      name: 'Empuje original',
      source: 'manual',
      items: [{ exId: pressId(), sets: 2, repMin: 8, repMax: 10 }],
    });

    const out = coach.applySuggestionAsRoutine({
      action: 'update',
      target: 'empuje original',
      title: 'Empuje actualizado',
      focus: 'Pecho',
      exercises: [{ name: NOMBRE, sets: 3, repMin: 8, repMax: 12 }],
    });

    expect(out.updated).toBe(true);
    expect(out.routine?.id).toBe(existing.id);
    expect(out.routine?.name).toBe('Empuje actualizado');
    expect(store.routines.value).toHaveLength(1);
  });

  it('action update sin coincidencia crea una rutina nueva', () => {
    const out = coach.applySuggestionAsRoutine({
      action: 'update',
      target: 'No existe',
      title: 'Nueva',
      exercises: [{ name: NOMBRE, sets: 3 }],
    });

    expect(out.updated).toBe(false);
    expect(out.routine?.name).toBe('Nueva');
  });
});

describe('importar entrenos pasados del chat', () => {
  it('extrae el bloque ```entrenos``` del texto de una respuesta de chat', async () => {
    const gen = makeGen([
      res(
        'Aquí están.\n' +
          '```entrenos\n' +
          '{"sessions":[{"date":"2026-09-01","name":"Empuje","exercises":[' +
          `{"name":"${NOMBRE}","sets":[{"weight":18,"reps":10}]}]}]}\n` +
          '```',
      ),
    ]);

    const out = await coach.runCoachTask('chat', { userText: 'importa' }, { generateFn: gen });

    expect(out.sessionsPayload).toMatchObject({
      sessions: [{ date: '2026-09-01', name: 'Empuje' }],
    });
    expect(out.text).toBe('Aquí están.');
    expect(out.text).not.toContain('```entrenos');
  });

  it('importa sets detallados y el formato compacto, saneando pesos y RPE', () => {
    const out = coach.applyImportedSessions({
      sessions: [
        {
          date: '2026-09-01',
          name: 'Empuje',
          rpe: 8,
          exercises: [
            {
              name: NOMBRE,
              sets: [
                { weight: 18, reps: 10 },
                { weight: -5, reps: 200, rpe: 11 },
              ],
            },
          ],
        },
        {
          date: '2026-09-03',
          name: 'Pierna',
          exercises: [{ name: NOMBRE, sets: 3, reps: 8, weight: 20 }],
        },
      ],
    });

    expect(out.sessions).toHaveLength(2);
    expect(store.sessions.value).toHaveLength(2);
    expect(out.sessions[0]).toMatchObject({
      name: 'Empuje',
      date: '2026-09-01',
      startedAt: '2026-09-01T10:00:00.000Z',
      source: 'import',
      rpe: 8,
    });
    expect(out.sessions[0]?.entries[0]?.sets).toEqual([
      { weight: 18, reps: 10, rpe: null, done: true },
      { weight: null, reps: 99, rpe: 10, done: true },
    ]);
    expect(out.sessions[1]?.entries[0]?.sets).toHaveLength(3);
    expect(out.sessions[1]?.entries[0]?.sets[0]).toMatchObject({
      weight: 20,
      reps: 8,
      done: true,
    });
  });

  it('no escribe nada en el historial mientras haya ejercicios nuevos por crear', () => {
    const out = coach.applyImportedSessions({
      sessions: [
        {
          date: '2026-09-01',
          name: 'Mixta',
          exercises: [
            { name: NOMBRE, sets: 2, reps: 8 },
            {
              name: 'Ejercicio Inventado',
              isNew: true,
              group: 'pecho',
              equip: 'mancuerna',
              type: 'fuerza',
              sets: 2,
              reps: 8,
            },
          ],
        },
      ],
    });

    expect(out.sessions).toEqual([]);
    expect(store.sessions.value).toHaveLength(0);
    expect(out.creatable.map((item) => item.name)).toContain('Ejercicio Inventado');
  });

  it('un ejercicio descartado no se vuelve a importar', () => {
    const out = coach.applyImportedSessions(
      {
        sessions: [
          {
            date: '2026-09-02',
            name: 'Suelto',
            exercises: [{ name: 'Ejercicio Inventado', sets: 2, reps: 8 }],
          },
        ],
      },
      { skipNames: ['ejercicio inventado'] },
    );

    expect(out.sessions).toEqual([]);
    expect(out.creatable).toEqual([]);
    expect(store.sessions.value).toHaveLength(0);
  });
});

it('importa Plancha por segundos sin confundir los formatos de sesión', () => {
  const out = coach.applyImportedSessions({ sessions: [{ date: '2026-10-01', exercises: [
    { name: 'Plancha', sets: [{ weight: 5, reps: 125 }] },
    { name: 'Plancha', sets: 2, seconds: 135 },
  ] }] });
  expect(out.sessions[0].entries).toMatchObject([
    { timed: true, sets: [{ weight: 5, reps: 125 }] },
    { timed: true, sets: [{ reps: 135 }, { reps: 135 }] },
  ]);
});

it('reconstruye cada carga y objetivo al aplicar una propuesta excesiva de Gemini tras una pausa', async () => {
  const exId = pressId();
  store.rememberPlateMode(exId, 'none');
  seedSessions([
    {
      ...SESION,
      date: addDays(today(), -14),
      entries: [
        { exId, sets: [20, 25, 30].map((weight, i) => ({ weight, reps: 10 - i, done: true })) },
      ],
    },
  ]);
  const request = {
    name: NOMBRE,
    exId,
    sets: 3,
    weight: 30,
    repMin: 8,
    repMax: 12,
    targetReps: [12, 9, 12],
  };
  const gen = makeGen([res(JSON.stringify({ title: 'Empuje', exercises: [request] }))]);
  const response = await coach.runCoachTask('suggest', {}, { generateFn: gen });
  const payload = response.payload as { exercises: Record<string, unknown>[] };
  expect(payload.exercises[0].weight).toBeUndefined();
  const { items } = coach.resolveCoachItems(payload.exercises, { gemini: true });
  const entry = sessionState.startFromPlan(items, { name: 'Empuje' }).entries[0];
  expect(entry.sets.map((s) => s.weight)).toEqual([20, 25, 30]);
  expect(entry.sets.map((s) => s.reps)).toEqual([10, 9, 8]);
  expect(entry.sets.map((s) => s.target)).toEqual([10, 9, 8]);
  expect(entry.adaptation?.recommended.sets).toEqual([
    { weight: 20, reps: 10 },
    { weight: 25, reps: 9 },
    { weight: 30, reps: 8 },
  ]);
  expect(entry.basis).toContain('pausa');
});

it.each(['ia', 'local'] as const)(
  'mantiene las cargas por serie del calendario de %s al cambiar de unidad',
  async (source) => {
    const { todayPlan } = await import('@/ui/hoy-helpers');
    const exId = pressId();
    store.patchSettings({ units: 'lb' });
    store.rememberPlateMode(exId, 'none');
    const loads = [20, 25, 30];
    const targetReps = [10, 9, 8];
    seedSessions([
      {
        ...SESION,
        unit: 'lb',
        date: addDays(INICIO_SEMANA, -14),
        entries: [
          { exId, sets: loads.map((weight, i) => ({ weight, reps: targetReps[i], done: true })) },
        ],
      },
    ]);
    const exercise = {
      exId,
      name: NOMBRE,
      sets: 3,
      repMin: 8,
      repMax: 12,
      targetReps,
      weight: source === 'ia' ? 30 : 20,
      recommendation: {
        sets: loads.map((weight, i) => ({
          weight: source === 'ia' ? 499 : weight,
          reps: targetReps[i],
        })),
      },
    };
    coach.applyWeek(
      {
        source,
        days: [{ date: INICIO_SEMANA, type: 'entreno', exercises: [exercise] }],
      },
      INICIO_SEMANA,
    );
    store.patchSettings({ units: 'kg' });
    const plan = todayPlan(
      store.schedule.value[INICIO_SEMANA],
      store.routines.value,
      [],
      INICIO_SEMANA,
    );
    const entry = sessionState.startFromPlan(plan.items, { name: 'Plan' }).entries[0];
    expect(entry.sets.map((set) => set.weight)).toEqual([9.07, 11.34, 13.61]);
    expect(entry.sets.map((set) => set.target)).toEqual(targetReps);
    expect(entry.adaptation?.recommended.sets.map((set) => set.weight)).toEqual([
      9.07, 11.34, 13.61,
    ]);
  },
);

it('guardar una rutina local con cargas variables evita fijar el mínimo', () => {
  const exId = pressId();
  store.rememberPlateMode(exId, 'none');
  const sets = [20, 25, 30].map((weight) => ({ weight, reps: 9, done: true }));
  seedSessions([{ ...SESION, date: today(), entries: [{ exId, sets }] }]);
  const { routine } = coach.applySuggestionAsRoutine({
    source: 'local',
    title: 'Empuje',
    exercises: [
      {
        exId,
        name: NOMBRE,
        sets: 3,
        repMin: 8,
        repMax: 12,
        weight: 20,
        targetReps: [9, 9, 9],
        recommendation: { sets },
      },
    ],
  });
  expect(routine?.items[0].weight).toBeNull();
  const entry = sessionState.startFromRoutine(routine!.id)!.entries[0];
  expect(entry.sets.map((set) => set.weight)).toEqual([20, 25, 30]);
});
