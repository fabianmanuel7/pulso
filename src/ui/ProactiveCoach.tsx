import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

import { go } from '@/app/router';
import { GeminiError } from '@/features/coach/client';
import { proactiveSignals, type ProactiveSignal } from '@/features/coach/proactive';
import { hasApiKey, runCoachTask } from '@/state/coach';
import { activeProfileId } from '@/state/profiles';
import { exercises, meta, sessions, setMeta, settings } from '@/state/store';
import { useCoachWait, WaitMeta } from './coach-wait';
import { Icon } from './Icon';

import '../styles/proactive-coach.css';

export function ProactiveCoach({ todayIso }: { todayIso: string }) {
  const hidden = meta.value.coachHiddenOn === todayIso;
  const history = sessions.value;
  const catalog = exercises.value;
  const { units, ai } = settings.value;
  const item = useMemo(
    () =>
      hidden || !history.length
        ? null
        : proactiveSignals({
            sessions: history,
            exercises: catalog,
            settings: { units },
            todayIso,
          })[0],
    [hidden, history, catalog, units, todayIso],
  );
  if (!item) return null;
  const profile = activeProfileId.value;
  return (
    <section class="card tight proactive-coach" aria-label="Consejo del día">
      <div class="row tiny hy-kicker">
        <Icon name="sparkles" /> Coach · En tu dispositivo
      </div>
      <div class="h3">{item.title}</div>
      <div class="sub">{item.evidence}</div>
      <div class="proactive-actions">
        {ai.shareTrainingHistory === false || !hasApiKey() ? (
          <button type="button" class="btn sm quiet" onClick={() => go('ajustes', 'coach')}>
            {ai.shareTrainingHistory === false
              ? 'Historial privado · Ajustes'
              : 'Configurar Gemini'}
          </button>
        ) : (
          <Advice
            key={JSON.stringify([
              profile,
              todayIso,
              ai.shareMemory,
              item.id,
              item.title,
              item.evidence,
            ])}
            item={item}
            profile={profile}
          />
        )}
        <button
          type="button"
          class="btn sm ghost"
          onClick={() => {
            if (profile === activeProfileId.value) setMeta({ coachHiddenOn: todayIso });
          }}
        >
          Ocultar hoy
        </button>
      </div>
    </section>
  );
}

function Advice({ item, profile }: { item: ProactiveSignal; profile: string }) {
  const wait = useCoachWait();
  const pending = useRef(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  useLayoutEffect(() => () => wait.cancel(), [wait.cancel]);

  async function ask() {
    if (
      pending.current ||
      answer ||
      profile !== activeProfileId.value ||
      settings.value.ai.shareTrainingHistory === false ||
      !hasApiKey()
    )
      return;
    pending.current = true;
    setError('');
    const signal = wait.start();
    try {
      const result = await runCoachTask('chat', {
        userText: [
          item.question,
          JSON.stringify({ observación: item.title, datos: item.evidence }),
          'Responde en español, en texto plano y en tres frases como máximo. Propón una acción concreta con estos datos sin suponer causas ni crear rutinas.',
        ].join('\n'),
        consultRounds: 0,
        signal,
        onSlow: wait.markSlow,
      });
      if (signal.aborted || profile !== activeProfileId.value) return;
      if (result.origin === 'model' && result.text.trim()) setAnswer(result.text.trim());
      else setError('Gemini no devolvió un consejo. Puedes volver a intentarlo.');
    } catch (err) {
      if (signal.aborted || profile !== activeProfileId.value) return;
      if (err instanceof GeminiError && err.kind === 'auth')
        setError('Gemini rechazó la clave. Revísala en Ajustes del coach.');
      else if (err instanceof GeminiError && err.kind === 'quota')
        setError('Se alcanzó el límite de consultas a Gemini. Inténtalo más tarde.');
      else setError('No se pudo consultar a Gemini. Vuelve a intentarlo en unos minutos.');
    } finally {
      pending.current = false;
      wait.end();
    }
  }

  return (
    <>
      {error && (
        <div class="tiny warn" role="alert">
          {error}
        </div>
      )}
      {answer ? (
        <div class="proactive-answer" role="status">
          <strong>Gemini</strong>
          <div>{answer}</div>
        </div>
      ) : wait.running ? (
        <>
          <span class="tiny muted">
            Consultando a Gemini… <WaitMeta wait={wait} />
          </span>
          {!wait.slow && (
            <button type="button" class="btn sm quiet" onClick={wait.cancel}>
              Cancelar
            </button>
          )}
        </>
      ) : (
        <button type="button" class="btn sm quiet" onClick={() => void ask()}>
          {error ? 'Reintentar con Gemini' : 'Pedir consejo a Gemini'}
        </button>
      )}
    </>
  );
}
