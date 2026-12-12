import { useLayoutEffect, useState } from 'preact/hooks';
import {
  liveOpportunity,
  parseLiveAdvice,
  type LiveAdvice,
  type LiveOpportunity,
} from '@/features/coach/live';
import { hasApiKey, runCoachTask } from '@/state/coach';
import { activeProfileId } from '@/state/profiles';
import { active, applyLiveAdvice, canExtendLiveRest } from '@/state/session';
import { equipment, exercises, settings } from '@/state/store';
import { useCoachWait, WaitMeta } from './coach-wait';
import { Icon } from './Icon';
import { toast } from './toast';
import '../styles/live-coach.css';

// La misma serie puede aparecer en foco y en la rutina. No repetir la llamada
// al cambiar de vista o editar el objetivo. No guardamos respuestas en disco.
const used = new Set<string>();

function remember(moment: string) {
  used.add(moment);
  if (used.size > 80) {
    const oldest = used.values().next().value;
    if (oldest) used.delete(oldest);
  }
}

function material() {
  return { settings: settings.value, equipment: equipment.value, exercises: exercises.value };
}

function available() {
  return settings.value.ai.shareTrainingHistory !== false && hasApiKey();
}

export function LiveCoach({ index }: { index: number }) {
  const session = active.value;
  const entry = session?.entries[index];
  if (
    !entry ||
    !session ||
    !available() ||
    exercises.value.find((ex) => ex.id === entry.exId)?.tags?.includes('isometrico')
  )
    return null;
  const opportunity = liveOpportunity(session, index, material());
  if (!opportunity) return null;
  const profile = activeProfileId.value;
  const moment = JSON.stringify([
    profile,
    session.id,
    index,
    entry.exId,
    opportunity.setIndex,
    entry.sets[opportunity.setIndex - 1]?.ts,
  ]);
  return <Proposal key={moment + opportunity.key} {...{ moment, opportunity, profile }} />;
}

function Proposal({
  moment,
  opportunity,
  profile,
}: {
  moment: string;
  opportunity: LiveOpportunity;
  profile: string;
}) {
  const wait = useCoachWait();
  const [hidden, hide] = useState(() => used.has(moment));
  const [advice, setAdvice] = useState<LiveAdvice | null>(null);
  const [error, setError] = useState('');
  const [editing, edit] = useState(false);
  useLayoutEffect(() => () => wait.cancel(), [wait.cancel]);
  if (hidden) return null;

  function current() {
    const session = active.peek();
    if (
      session &&
      profile === activeProfileId.value &&
      available() &&
      liveOpportunity(session, opportunity.entryIndex, material())?.key === opportunity.key
    )
      return session;
  }

  function validate(text: string) {
    const session = current();
    return session && parseLiveAdvice(text, session, opportunity, material());
  }

  function dismiss() {
    remember(moment);
    wait.cancel();
    hide(true);
  }

  async function ask() {
    if (used.has(moment) || !current()) return;
    remember(moment);
    setError('');
    const signal = wait.start();
    try {
      const result = await runCoachTask('chat', {
        userText: canExtendLiveRest(opportunity)
          ? opportunity.prompt
          : opportunity.prompt + '\nNo hay descanso activo para esta serie. Usa extraRest=0.',
        consultRounds: 0,
        history: [],
        signal,
        onSlow: wait.markSlow,
      });
      if (signal.aborted || !current()) return;
      const next = result.origin === 'model' && validate(result.text);
      if (next) setAdvice(next);
      else setError('Gemini no propuso un ajuste válido. Se mantiene tu serie.');
    } catch {
      if (!signal.aborted && current()) {
        used.delete(moment);
        setError('No se pudo consultar a Gemini. Se mantiene tu serie.');
      }
    } finally {
      wait.end();
      if (signal.aborted) hide(true);
    }
  }

  function accept(next: LiveAdvice) {
    const checked = validate(JSON.stringify(next));
    if (!checked || !applyLiveAdvice(opportunity, checked, profile)) {
      setError('Revisa los valores y el descanso actual. No se aplicó ningún cambio.');
      return;
    }
    dismiss();
    toast('Ajuste aplicado a la siguiente serie', { kind: 'ok' });
  }

  const unit = active.value?.unit;
  const restAvailable = advice && canExtendLiveRest(opportunity);
  const pending = active.value?.entries[opportunity.entryIndex]?.sets[opportunity.setIndex];
  const onlyRest =
    advice && pending?.weight === (advice.weight ?? '') && pending.reps === advice.reps;
  return (
    <section class="live-coach" aria-label="Coach en directo">
      <div class="live-title">
        <Icon name="sparkles" /> Coach · Serie {opportunity.setIndex + 1}
      </div>
      <div>{opportunity.trigger}</div>
      {error && (
        <div role="alert" class="warn">
          {error}
        </div>
      )}
      {advice && (
        <div role="status">
          <strong>
            Gemini ·{' '}
            {advice.weight === null
              ? 'Sin carga indicada'
              : advice.weight === 0
                ? 'Peso corporal'
                : advice.weight + ' ' + unit}{' '}
            × {advice.reps} reps
            {advice.extraRest && restAvailable ? ' · +' + advice.extraRest + ' s de descanso' : ''}
          </strong>
          <div>{advice.reason}</div>
          {advice.extraRest && !restAvailable ? (
            <div>Sin descanso activo de esta serie. No se añadirán segundos.</div>
          ) : null}
        </div>
      )}
      {editing && advice ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const values = new FormData(event.currentTarget);
            accept({
              ...advice,
              weight: advice.weight === null ? null : Number(values.get('weight')),
              reps: Number(values.get('reps')),
              extraRest: Number(values.get('rest')),
            });
          }}
        >
          <div class="live-fields">
            {advice.weight !== null && (
              <label>
                Peso ({unit})
                <select class="input" name="weight">
                  {opportunity.weights.map((weight) => (
                    <option
                      key={String(weight)}
                      value={weight ?? ''}
                      selected={weight === advice.weight}
                    >
                      {weight}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Reps (1–{opportunity.maxReps})
              <input
                class="input"
                required
                type="number"
                inputmode="numeric"
                name="reps"
                min="1"
                max={opportunity.maxReps}
                defaultValue={advice.reps}
              />
            </label>
            {restAvailable && (
              <label>
                Extra (s)
                <input
                  class="input"
                  required
                  type="number"
                  inputmode="numeric"
                  name="rest"
                  min="0"
                  max={opportunity.maxRest}
                  defaultValue={advice.extraRest}
                />
              </label>
            )}
          </div>
          <div class="live-actions">
            <button class="btn sm primary" type="submit">
              Aplicar cambios
            </button>
            <button
              class="btn sm quiet"
              type="button"
              onClick={() => {
                edit(false);
                setError('');
              }}
            >
              Volver
            </button>
          </div>
        </form>
      ) : (
        <div class="live-actions">
          {wait.running ? (
            <span role="status">
              Consultando a Gemini… <WaitMeta wait={wait} />
            </span>
          ) : advice ? (
            <>
              <button
                class="btn sm primary"
                type="button"
                disabled={!!onlyRest && !restAvailable}
                onClick={() => accept(advice)}
              >
                Aceptar
              </button>
              <button class="btn sm" type="button" onClick={() => edit(true)}>
                Modificar
              </button>
            </>
          ) : (
            !used.has(moment) && (
              <button type="button" class="btn sm" onClick={() => void ask()}>
                {error ? 'Reintentar' : 'Consultar a Gemini'}
              </button>
            )
          )}
          {!(wait.running && wait.slow) && (
            <button type="button" class="btn sm quiet" onClick={dismiss}>
              {wait.running ? 'Cancelar' : error && !advice ? 'Cerrar' : 'Mantener'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
