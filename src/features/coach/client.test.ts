/**
 * Cliente Gemini del coach: la API se prueba con `fetch` mockeado, así que aquí
 * queda fijado el contrato que necesita la UI (la key en la cabecera y nunca en
 * la URL, los `kind` de error, el thinkingConfig y el texto parcial de
 * MAX_TOKENS) sin tocar la red ni el SDK de Google.
 */
import { describe, expect, it, vi } from 'vitest';

import type { GenOpts } from './client';
import {
  buildBody,
  DEFAULT_MODEL,
  GeminiError,
  generate,
  REQUEST_TIMEOUT_MS,
  testConnection,
  thinkingTimeoutMs,
  TRANSIENT_RETRIES,
} from './client';
import type { ResponseSchema } from './types';

/** Lo que `buildBody` manda a la API, tal y como se serializa. */
interface SentBody {
  contents: { role: string; parts: { text: string }[] }[];
  systemInstruction: { parts: { text: string }[] };
  generationConfig: {
    temperature?: number;
    maxOutputTokens?: number;
    responseMimeType?: string;
    responseSchema?: ResponseSchema;
    thinkingConfig?: Record<string, unknown>;
  };
}

function opts(over: Partial<GenOpts> = {}): GenOpts {
  return {
    apiKey: 'clave-secreta-123',
    model: 'gemini-3.5-flash-lite',
    system: 'Eres Pulso Coach.',
    prompt: '¿Qué hago hoy?',
    ...over,
  };
}

function reply(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    candidates: [{ content: { parts: [{ text: 'respuesta ' }] }, finishReason: 'STOP' }],
    usageMetadata: {
      promptTokenCount: 10,
      candidatesTokenCount: 20,
      thoughtsTokenCount: 0,
      totalTokenCount: 30,
    },
    ...over,
  };
}

function makeFetch(data: unknown, status = 200) {
  const body = JSON.stringify(data);
  const respuesta = {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(body),
  } as Response;
  return vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(respuesta));
}

/**
 * `fetch` que va soltando CADA respuesta de la lista, en orden (cuando se acaba
 * repite la última) y guarda el body serializado de cada petición: es lo que
 * permite comprobar QUÉ se mandó en cada reintento.
 */
function makeFetchSeq(responses: { data: unknown; status?: number }[]) {
  const bodies: string[] = [];
  const f = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    const index = Math.min(bodies.length, responses.length - 1);
    bodies.push(typeof init?.body === 'string' ? init.body : '');
    const { data, status = 200 } = responses[index];
    const body = JSON.stringify(data);
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      text: () => Promise.resolve(body),
    } as Response);
  });
  return Object.assign(f, { bodies, parsed: () => bodies.map((b) => JSON.parse(b) as SentBody) });
}

/** Candidato con SOLO pensamiento y finish MALFORMED (el fallo real de edge.test.ts). */
const MALFORMED_ONLY_THOUGHTS = reply({
  candidates: [
    {
      content: { parts: [{ text: 'pensando en voz alta', thought: true }] },
      finishReason: 'MALFORMED_RESPONSE',
    },
  ],
  usageMetadata: {
    promptTokenCount: 10,
    candidatesTokenCount: 0,
    thoughtsTokenCount: 393,
    totalTokenCount: 403,
  },
});

/** URL a la que se llamó (el fetch solo recibe cadenas en esta app). */
function sentUrl(f: ReturnType<typeof makeFetch>): string {
  const url = f.mock.calls[0][0];
  return typeof url === 'string' ? url : '';
}

/** Body serializado de la petición, tal y como se mandó. */
function sentRaw(f: ReturnType<typeof makeFetch>): string {
  const body = f.mock.calls[0][1]?.body;
  return typeof body === 'string' ? body : '';
}

function sentBody(f: ReturnType<typeof makeFetch>): SentBody {
  const parsed: unknown = JSON.parse(sentRaw(f));
  return parsed as SentBody;
}

function thinkingOf(o: GenOpts): Record<string, unknown> | undefined {
  return (buildBody(o) as SentBody).generationConfig.thinkingConfig;
}

describe('buildBody', () => {
  it('monta historial, prompt al final como user e instruction de sistema', () => {
    const body = buildBody(
      opts({
        history: [
          { role: 'user', text: 'una' },
          { role: 'model', text: 'dos' },
        ],
      }),
    ) as SentBody;
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'una' }] },
      { role: 'model', parts: [{ text: 'dos' }] },
      { role: 'user', parts: [{ text: '¿Qué hago hoy?' }] },
    ]);
    expect(body.systemInstruction).toEqual({ parts: [{ text: 'Eres Pulso Coach.' }] });
  });

  it('solo mete responseMimeType cuando se pide JSON', () => {
    expect('responseMimeType' in (buildBody(opts()) as SentBody).generationConfig).toBe(false);
    expect((buildBody(opts({ json: true })) as SentBody).generationConfig.responseMimeType).toBe(
      'application/json',
    );
  });

  it('manda responseSchema SOLO junto a responseMimeType (el schema sin JSON da 400)', () => {
    const schema: ResponseSchema = { type: 'OBJECT', required: ['title'], properties: {} };
    const conJson = buildBody(opts({ json: true, responseSchema: schema })) as SentBody;
    expect(conJson.generationConfig.responseMimeType).toBe('application/json');
    expect(conJson.generationConfig.responseSchema).toBe(schema);

    /* un caller que se olvide `json: true` no manda un schema suelto */
    const sinJson = buildBody(opts({ responseSchema: schema })) as SentBody;
    expect('responseSchema' in sinJson.generationConfig).toBe(false);
    expect('responseMimeType' in sinJson.generationConfig).toBe(false);
  });

  it('thinkingConfig: manda el level y nunca el budget', () => {
    expect(thinkingOf(opts({ thinkingLevel: 'medium' }))).toEqual({ thinkingLevel: 'medium' });
    expect(thinkingOf(opts({ thinkingLevel: 'high' }))).toEqual({ thinkingLevel: 'high' });
    expect(thinkingOf(opts({ thinkingLevel: 'xhigh' }))).toEqual({ thinkingLevel: 'xhigh' });
    /* 'auto' cuenta como "sin level": con includeThoughts no se manda tampoco */
    expect(thinkingOf(opts({ thinkingLevel: 'auto' }))).toBeUndefined();
    /* la app ya no tiene el ajuste: un budget suelto no puede colarse */
    expect('thinkingBudget' in (buildBody(opts()) as SentBody).generationConfig).toBe(false);
  });

  it('Hydrogen convierte minimal en low: con minimal la API devuelve HTTP 400', () => {
    expect(
      thinkingOf(opts({ model: 'gemini-4-hydrogen', thinkingLevel: 'minimal' })),
    ).toEqual({ thinkingLevel: 'low' });
    /* Helium admite minimal sin adaptación. */
    expect(thinkingOf(opts({ model: undefined, thinkingLevel: 'minimal' }))).toEqual({
      thinkingLevel: 'minimal',
    });
    /* los modelos de respaldo sí aceptan minimal */
    expect(thinkingOf(opts({ model: 'gemini-3.8-flash', thinkingLevel: 'minimal' }))).toEqual({
      thinkingLevel: 'minimal',
    });
  });

  it('thinkingConfig: includeThoughts solo, y la clave no aparece si no se pide nada', () => {
    expect(thinkingOf(opts({ includeThoughts: true }))).toEqual({ includeThoughts: true });
    expect(thinkingOf(opts())).toBeUndefined();
    expect('thinkingConfig' in (buildBody(opts()) as SentBody).generationConfig).toBe(false);
  });

  it('manda maxOutputTokens y NUNCA temperature (Gemini 3 la ignora)', () => {
    expect((buildBody(opts()) as SentBody).generationConfig).toMatchObject({
      maxOutputTokens: 4096,
    });
    expect((buildBody(opts({ maxOutputTokens: 128 })) as SentBody).generationConfig).toMatchObject({
      maxOutputTokens: 128,
    });
    expect('temperature' in (buildBody(opts()) as SentBody).generationConfig).toBe(false);
  });

  it('la API key no viaja dentro del body', () => {
    expect(JSON.stringify(buildBody(opts()))).not.toContain('clave-secreta-123');
  });
});

describe('generate · éxito', () => {
  it('devuelve texto, finish, modelo y usage, y el body pide JSON', async () => {
    const f = makeFetch(reply());
    const out = await generate(opts({ json: true, maxOutputTokens: 512 }), f);
    expect(out).toMatchObject({
      text: 'respuesta',
      finish: 'STOP',
      model: 'gemini-3.5-flash-lite',
      usage: { prompt: 10, candidates: 20, thoughts: 0, total: 30 },
    });
    expect(out.ms).toBeGreaterThanOrEqual(0);
    expect(sentBody(f).generationConfig).toMatchObject({
      responseMimeType: 'application/json',
      maxOutputTokens: 512,
    });
  });

  it('en texto plano separa los pensamientos del texto', async () => {
    const f = makeFetch(
      reply({
        candidates: [
          {
            content: {
              parts: [{ text: 'Hola' }, { text: 'pensando', thought: true }, { text: ' mundo' }],
            },
            finishReason: 'STOP',
          },
        ],
      }),
    );
    const out = await generate(opts(), f);
    expect(out).toMatchObject({ text: 'Hola mundo', thoughts: 'pensando', finish: 'STOP' });
  });

  it('el historial llega con role "model" (Gemini no entiende "assistant")', async () => {
    const f = makeFetch(reply());
    await generate(
      opts({
        history: [
          { role: 'user', text: 'hola' },
          { role: 'model', text: 'antes' },
        ],
      }),
      f,
    );
    expect(sentBody(f).contents.map((c) => c.role)).toEqual(['user', 'model', 'user']);
  });

  it('recorta el historial para que contents empiece en user, alterne y acabe en user', () => {
    const body = buildBody(
      opts({
        history: [
          { role: 'model', text: 'arranqué yo (no válido)' },
          { role: 'user', text: 'una' },
          { role: 'user', text: 'dos' },
          { role: 'model', text: 'tres' },
          { role: 'model', text: '' },
        ],
      }),
    ) as SentBody;
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'una\n\ndos' }] },
      { role: 'model', parts: [{ text: 'tres' }] },
      { role: 'user', parts: [{ text: '¿Qué hago hoy?' }] },
    ]);
  });

  it('sin historial o con solo turnos de model queda UN turno user con el prompt', () => {
    const vacio = buildBody(opts({ history: [] })) as SentBody;
    expect(vacio.contents).toEqual([{ role: 'user', parts: [{ text: '¿Qué hago hoy?' }] }]);
    const soloModel = buildBody(opts({ history: [{ role: 'model', text: 'solo' }] })) as SentBody;
    expect(soloModel.contents).toEqual([{ role: 'user', parts: [{ text: '¿Qué hago hoy?' }] }]);
  });

  it('no manda nunca partes vacías: los turnos en blanco se ignoran', () => {
    const body = buildBody(
      opts({
        history: [
          { role: 'user', text: '  ' },
          { role: 'model', text: 'ok' },
          { role: 'user', text: '' },
        ],
        prompt: '¿Qué hago hoy?',
      }),
    ) as SentBody;
    /* el único turno con texto del historial era el de model, que además
       arranca la conversación: se descarta y queda solo el turno actual */
    expect(body.contents).toEqual([{ role: 'user', parts: [{ text: '¿Qué hago hoy?' }] }]);
    expect(body.contents.every((c) => c.parts.every((p) => p.text.trim() !== ''))).toBe(true);
  });

  it.each(['minimal', 'low', 'medium', 'high', 'xhigh'] as const)(
    'enruta Helium con nivel %s, JSON y sin exponer la clave',
    async (thinkingLevel) => {
      const f = makeFetch(reply());
      await generate(opts({ model: 'gemini-helium', thinkingLevel, json: true }), f);
      expect(sentUrl(f)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent');
      expect(sentBody(f).generationConfig).toMatchObject({
        thinkingConfig: { thinkingLevel },
        responseMimeType: 'application/json',
      });
    },
  );

  it('sin modelo usa el por defecto de la app', async () => {
    const f = makeFetch(reply());
    await generate(opts({ model: undefined }), f);
    expect(sentUrl(f)).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_MODEL}:generateContent`,
    );
  });

  it('la key va en la cabecera x-goog-api-key y jamás en la URL', async () => {
    const f = makeFetch(reply());
    await generate(opts(), f);
    const init = f.mock.calls[0][1];
    expect(sentUrl(f)).toContain(':generateContent');
    expect(sentUrl(f)).not.toContain('key=');
    expect(init?.headers as Record<string, string>).toMatchObject({
      'x-goog-api-key': 'clave-secreta-123',
      'Content-Type': 'application/json',
    });
    expect(sentRaw(f)).not.toContain('clave-secreta-123');
  });

  it('MAX_TOKENS no lanza: devuelve el texto parcial para que la UI avise', async () => {
    const f = makeFetch(
      reply({
        candidates: [{ content: { parts: [{ text: '{"dias":[' }] }, finishReason: 'MAX_TOKENS' }],
      }),
    );
    const out = await generate(opts({ json: true }), f);
    expect(out).toMatchObject({ text: '{"dias":[', finish: 'MAX_TOKENS' });
  });
});

describe('generate · política de reintentos', () => {
  it('MALFORMED → sin candidatos → éxito: 3 llamadas y a partir de la 2ª SIN thinkingConfig', async () => {
    const f = makeFetchSeq([
      { data: MALFORMED_ONLY_THOUGHTS },
      { data: reply({ candidates: [] }) },
      {
        data: reply({
          candidates: [{ content: { parts: [{ text: '¡listo!' }] }, finishReason: 'STOP' }],
        }),
      },
    ]);
    const out = await generate(opts({ json: true, thinkingLevel: 'low' }), f);

    expect(out).toMatchObject({ text: '¡listo!', finish: 'STOP' });
    expect(f).toHaveBeenCalledTimes(3);

    const bodies = f.parsed();
    /* la 1ª petición SÍ llevaba thinking; a partir del primer reintento por (i) se quita */
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect('thinkingConfig' in bodies[1].generationConfig).toBe(false);
    expect('thinkingConfig' in bodies[2].generationConfig).toBe(false);
    /* el resto de la petición no se toca: sigue pidiendo JSON */
    expect(bodies[1].generationConfig.responseMimeType).toBe('application/json');
    expect(bodies[1].contents).toEqual(bodies[0].contents);
  });

  it('éxito a la primera: UNA sola llamada, sin reintento', async () => {
    const f = makeFetch(reply());
    const out = await generate(opts({ thinkingLevel: 'low' }), f);
    expect(out.text).toBe('respuesta');
    expect(f).toHaveBeenCalledTimes(1);
    expect(sentBody(f).generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
  });

  it('500 → reintento con el MISMO body (un fallo del servidor no cambia la petición)', async () => {
    const f = makeFetchSeq([
      { data: { error: { code: 500, message: 'boom' } }, status: 500 },
      { data: reply() },
    ]);
    const out = await generate(opts({ thinkingLevel: 'low' }), f);
    expect(out.text).toBe('respuesta');
    expect(f).toHaveBeenCalledTimes(2);
    const bodies = f.parsed();
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1].generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
  });

  it('429 → reintento; si sigue fallando acaba en quota', async () => {
    const ok = makeFetchSeq([
      { data: { error: { code: 429, message: 'Cuota' } }, status: 429 },
      { data: reply() },
    ]);
    expect((await generate(opts(), ok)).text).toBe('respuesta');
    expect(ok).toHaveBeenCalledTimes(2);

    const siempre429 = makeFetch({ error: { code: 429, message: 'Cuota agotada' } }, 429);
    await expect(generate(opts(), siempre429)).rejects.toMatchObject({
      kind: 'quota',
      status: 429,
    });
    expect(siempre429).toHaveBeenCalledTimes(TRANSIENT_RETRIES + 1); /* inicial + reintentos */
  });

  it('429 diario (QuotaFailure de Google) → daily, SIN reintentos y mensaje en castellano', async () => {
    const f = makeFetch(
      {
        error: {
          code: 429,
          message:
            "Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel' with limit '50 requests per day'",
          status: 'RESOURCE_EXHAUSTED',
          details: [
            {
              '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
              violations: [
                {
                  quotaId: 'GenerateRequestsPerDayPerProjectPerModel',
                  quotaValue: '50',
                  description: 'Requests can be made per day',
                },
              ],
            },
            { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '86400s' },
          ],
        },
      },
      429,
    );
    const err = await generate(opts(), f).then(
      () => null,
      (e: GeminiError) => e,
    );
    expect(err).toMatchObject({ kind: 'quota', status: 429, daily: true });
    expect(err?.message).toContain('Cuota diaria de Gemini agotada');
    expect(f).toHaveBeenCalledTimes(1); /* esperar un día no arregla nada */
  });

  it('RetryInfo largo cuenta como diario; el de 41 s sigue siendo un 429 reintentable', async () => {
    const soloRetryLargo = makeFetch(
      {
        error: {
          code: 429,
          message: 'RESOURCE_EXHAUSTED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '600s' }],
        },
      },
      429,
    );
    await expect(generate(opts(), soloRetryLargo)).rejects.toMatchObject({ daily: true });
    expect(soloRetryLargo).toHaveBeenCalledTimes(1);

    const porMinuto = makeFetch(
      {
        error: {
          code: 429,
          message: 'RESOURCE_EXHAUSTED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' }],
        },
      },
      429,
    );
    const err = await generate(opts(), porMinuto).then(
      () => null,
      (e: GeminiError) => e,
    );
    expect(err).toMatchObject({ kind: 'quota', status: 429 });
    expect(err?.daily).toBeFalsy(); /* es el 429 de siempre: se reintenta */
    expect(porMinuto).toHaveBeenCalledTimes(TRANSIENT_RETRIES + 1); /* inicial + reintentos */
  });

  it('403 → auth: NUNCA se reintenta', async () => {
    const f = makeFetch(
      { error: { code: 403, message: 'API key no válida', status: 'PERMISSION_DENIED' } },
      403,
    );
    await expect(generate(opts({ thinkingLevel: 'low' }), f)).rejects.toMatchObject({
      kind: 'auth',
      status: 403,
    });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('red caída → reintenta y, agotados los reintentos, lanza network', async () => {
    const f = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      Promise.reject(new TypeError('fetch failed')),
    );
    await expect(generate(opts(), f)).rejects.toMatchObject({ kind: 'network' });
    expect(f).toHaveBeenCalledTimes(TRANSIENT_RETRIES + 1);
  });

  it('la MISMA política con fetch inyectado: sin espera pero con los mismos reintentos', async () => {
    /* Antes, con `fetchFn` mockeado la política caía a 3 intentos: la ruta de
       producción no la cubría ningún test. Ahora el número de intentos es el
       mismo y lo único distinto es que no se espera entre ellos. */
    const f = makeFetch({ error: { code: 503, message: 'high demand' } }, 503);
    const t0 = Date.now();
    await expect(generate(opts(), f)).rejects.toMatchObject({ kind: 'http', status: 503 });
    expect(f).toHaveBeenCalledTimes(TRANSIENT_RETRIES + 1);
    expect(Date.now() - t0).toBeLessThan(1_000); /* sin backoff real en tests */
  });

  it('sin candidatos se agota en 2 reintentos y lanza empty (3 llamadas)', async () => {
    const f = makeFetchSeq([{ data: reply({ candidates: [] }) }]);
    await expect(generate(opts({ thinkingLevel: 'low' }), f)).rejects.toMatchObject({
      kind: 'empty',
      message: 'La API no devolvió candidatos',
    });
    expect(f).toHaveBeenCalledTimes(3);
    const bodies = f.parsed();
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(bodies.slice(1).every((b) => !('thinkingConfig' in b.generationConfig))).toBe(true);
  });

  it('MAX_TOKENS con texto vacío NO reintenta: hay que enseñar el corte a la UI', async () => {
    const f = makeFetch(
      reply({ candidates: [{ content: { parts: [] }, finishReason: 'MAX_TOKENS' }] }),
    );
    const out = await generate(opts({ maxOutputTokens: 15 }), f);
    expect(out).toMatchObject({ text: '', finish: 'MAX_TOKENS' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('generate · errores', () => {
  it('sin API key → kind auth y ni se llama a la red', async () => {
    const f = makeFetch(reply());
    await expect(generate(opts({ apiKey: '   ' }), f)).rejects.toMatchObject({ kind: 'auth' });
    expect(f).not.toHaveBeenCalled();
  });

  it('403 → kind auth, con status y el mensaje de la API', async () => {
    const f = makeFetch(
      { error: { code: 403, message: 'API key no válida', status: 'PERMISSION_DENIED' } },
      403,
    );
    await expect(generate(opts(), f)).rejects.toMatchObject({
      kind: 'auth',
      status: 403,
      message: 'API key no válida',
    });
  });

  it('429 → kind quota', async () => {
    const f = makeFetch({ error: { code: 429, message: 'Cuota agotada' } }, 429);
    await expect(generate(opts(), f)).rejects.toMatchObject({
      kind: 'quota',
      status: 429,
      message: 'Cuota agotada',
    });
  });

  it('503 con texto en inglés → kind http y mensaje traducido (B5)', async () => {
    // Un 5xx de Google viene en inglés («This model is currently experiencing
    // high demand…»). La UI es en castellano: no se enseña el texto crudo.
    const f = makeFetch(
      { error: { code: 503, message: 'This model is currently experiencing high demand.' } },
      503,
    );
    const err = await generate(opts(), f).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GeminiError);
    expect(err).toMatchObject({ kind: 'http', status: 503 });
    expect((err as GeminiError).message).toContain('saturado o no disponible');
    expect((err as GeminiError).message).not.toContain('high demand');
  });

  it('4xx http (400) conserva el detalle pero con prefijo traducido (B5)', async () => {
    const f = makeFetch({ error: { code: 400, message: 'Invalid JSON payload received.' } }, 400);
    const err = await generate(opts(), f).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: 'http', status: 400 });
    expect((err as GeminiError).message).toContain('rechazó la petición (HTTP 400)');
    expect((err as GeminiError).message).toContain('Invalid JSON payload received.');
  });

  it('promptFeedback.blockReason → kind blocked, nombrando el motivo', async () => {
    const f = makeFetch(reply({ candidates: [], promptFeedback: { blockReason: 'SAFETY' } }));
    await expect(generate(opts(), f)).rejects.toBeInstanceOf(GeminiError);
    await expect(generate(opts(), f)).rejects.toMatchObject({ kind: 'blocked' });
    await expect(generate(opts(), f)).rejects.toThrowError('SAFETY');
  });

  it('sin candidates y sin blockReason → kind empty', async () => {
    const f = makeFetch(reply({ candidates: [] }));
    await expect(generate(opts(), f)).rejects.toMatchObject({ kind: 'empty' });
  });

  it('red caída → kind network', async () => {
    const f = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      Promise.reject(new TypeError('fetch failed')),
    );
    await expect(generate(opts(), f)).rejects.toMatchObject({ kind: 'network' });
    await expect(generate(opts(), f)).rejects.toThrowError('No se pudo conectar con Gemini');
    await expect(generate(opts(), f)).rejects.toThrowError('fetch failed');
  });
});

describe('testConnection', () => {
  it('pregunta por el "OK" sin thinking y lo da por bueno si aparece', async () => {
    const f = makeFetch(
      reply({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }),
    );
    const out = await testConnection('clave-secreta-123', 'gemini-3.5-flash-lite', f);
    expect(out.ok).toBe(true);
    expect(out.detail).toContain('OK');
    expect(out.ms).toBeGreaterThanOrEqual(0);
    const body = sentBody(f);
    expect(body.contents[body.contents.length - 1].parts[0].text).toBe(
      'Responde exactamente con: OK',
    );
    expect('thinkingConfig' in body.generationConfig).toBe(false);
  });

  it('en error no lanza: devuelve ok:false con el mensaje', async () => {
    const f = makeFetch({ error: { code: 401, message: 'API key no válida' } }, 401);
    const out = await testConnection('mala', 'gemini-3.5-flash-lite', f);
    expect(out.ok).toBe(false);
    expect(out.detail).toContain('API key no válida');
    expect(out.ms).toBeGreaterThanOrEqual(0);
  });
});

describe('testConnection · kind para la UI', () => {
  it('con la key mala devuelve kind auth (se abre el aviso de errAuth)', async () => {
    const f = makeFetch(
      { error: { code: 403, message: 'API key no válida', status: 'PERMISSION_DENIED' } },
      403,
    );
    const out = await testConnection('mala', 'gemini-3.8-flash', f);
    expect(out).toMatchObject({ ok: false, kind: 'auth' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('red caída → kind network, sin lanzar', async () => {
    const f = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      Promise.reject(new TypeError('fetch failed')),
    );
    const out = await testConnection('clave', 'gemini-3.8-flash', f);
    expect(out).toMatchObject({ ok: false, kind: 'network' });
    expect(out.detail).toContain('fetch failed');
  });

  it('si responde "OK" no hay kind: la UI pinta el toast de éxito', async () => {
    const f = makeFetch(
      reply({ candidates: [{ content: { parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] }),
    );
    const out = await testConnection('clave', 'gemini-3.8-flash', f);
    expect(out).toMatchObject({ ok: true });
    expect('kind' in out).toBe(false);
  });
});

/* ---------- timeout, aborto y prompt vacío ---------- */

/** `fetch` que nunca resuelve pero rechaza cuando su señal se aborta. */
function hangingFetch() {
  return vi.fn(
    (_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<unknown>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  );
}

describe('generate — timeout y cancelación', () => {
  it('un timeout se traduce a network, sin reintentos', async () => {
    const f = hangingFetch();
    const err = await generate(opts({ timeoutMs: 5 }), f as unknown as typeof fetch).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(GeminiError);
    expect(err).toMatchObject({ kind: 'network' });
    expect((err as GeminiError).message).toContain('no respondió a tiempo');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('avisa de lentitud UNA vez y sigue esperando hasta el tope', async () => {
    const f = hangingFetch();
    let slow = 0;
    const onSlow = (): void => {
      slow += 1;
    };
    await expect(
      generate(opts({ timeoutMs: 80, slowMs: 10, onSlow }), f as unknown as typeof fetch),
    ).rejects.toMatchObject({ kind: 'network' });
    expect(slow).toBe(1);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('no avisa de lentitud si el tope no da margen (slowMs >= timeoutMs)', async () => {
    const f = hangingFetch();
    let slow = 0;
    await expect(
      generate(
        opts({
          timeoutMs: 20,
          slowMs: 50,
          onSlow: () => {
            slow += 1;
          },
        }),
        f as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ kind: 'network' });
    expect(slow).toBe(0);
  });

  it('el aborto de la UI llega a fetch y se devuelve como network', async () => {
    const controller = new AbortController();
    const f = hangingFetch();
    const pending = generate(opts({ signal: controller.signal }), f as unknown as typeof fetch);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'network', status: undefined });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('un prompt vacío lanza parse y NUNCA manda una parte vacía', async () => {
    const f = makeFetch(reply());
    await expect(generate(opts({ prompt: '   ' }), f)).rejects.toMatchObject({ kind: 'parse' });
    expect(f).not.toHaveBeenCalled();
    expect(() => buildBody(opts({ prompt: '\n\t ' }))).toThrowError('prompt está vacío');
  });
});

describe('thinkingTimeoutMs', () => {
  it('más pensamiento = más espera; auto/sin nivel → el tope por defecto', () => {
    expect(thinkingTimeoutMs('minimal')).toBe(60_000);
    expect(thinkingTimeoutMs('low')).toBe(60_000);
    expect(thinkingTimeoutMs('medium')).toBe(120_000);
    expect(thinkingTimeoutMs('high')).toBe(240_000);
    expect(thinkingTimeoutMs(' HIGH ')).toBe(240_000);
    expect(thinkingTimeoutMs('auto')).toBe(REQUEST_TIMEOUT_MS);
    expect(thinkingTimeoutMs(undefined)).toBe(REQUEST_TIMEOUT_MS);
  });
});

describe('fallbackMessage — no filtra el crudo de la API', () => {
  it('un HTML de proxy se queda en console.warn y el usuario ve un mensaje fijo', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const f = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
        Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve('<html><body>proxy roto</body></html>'),
        } as Response),
      );
      const err = await generate(opts(), f as unknown as typeof fetch).catch(
        (e: unknown) => e,
      );
      expect(err).toMatchObject({ kind: 'parse' });
      expect((err as GeminiError).message).not.toContain('<html>');
      expect((err as GeminiError).message).not.toContain('proxy roto');
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Respuesta no-JSON'),
        expect.stringContaining('<html>'),
      );
    } finally {
      warn.mockRestore();
    }
  });
});

it('declara la consulta nativa y conserva la firma del modelo en la respuesta', async () => {
  const parts = [{functionCall:{name:'consultar_historial',args:{ejercicio:'Plancha'},id:'a'}, thoughtSignature:'opaque'}];
  const f = makeFetch(reply({candidates:[{content:{parts},finishReason:'STOP'}]}));
  const result = await generate(opts({historyTool:true}), f);
  expect(result.toolParts).toEqual(parts);
  const answers = [{functionResponse:{name:'consultar_historial',id:'a',response:{result:'3 series'}}}];
  const body = buildBody(opts({historyTool:true,historyExchange:{modelParts:result.toolParts!,answers}}));
  expect(body).toMatchObject({
    contents:[{role:'user'}, {role:'model',parts}, {role:'user',parts:answers}],
    toolConfig:{functionCallingConfig:{mode:'NONE'}},
  });
  expect(buildBody(opts({json:true,historyTool:true}))).not.toHaveProperty('tools');
});
