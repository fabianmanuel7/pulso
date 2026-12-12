import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { today } from '@/domain/dates';
import { estimatedMinutes } from '@/domain/duration';
import type { PlanItem } from '@/domain/types';
import { parseJSON } from '@/features/coach/parse';
import { hasApiKey, resolveCoachItems, runCoachTask } from '@/state/coach';
import { activeProfileId } from '@/state/profiles';
import { active, rest, startFromPlan } from '@/state/session';
import {
  equipment,
  exercises,
  readState,
  routines,
  schedule,
  sessions,
  settings,
} from '@/state/store';
import { todayPlan } from './hoy-helpers';
import { lightItems, lightModes, lightOptions, type LightMode } from './light-workout';
import { useCoachWait, WaitMeta } from './coach-wait';
import { Modal } from './Modal';
import { Icon } from './Icon';
import '../styles/light-workout.css';

export function LightWorkout() {
  const date = today();
  const plan = todayPlan(schedule.value[date], routines.value, sessions.value, date);
  if (active.value || rest.value.running || plan.status === 'rest' || plan.status === 'done')
    return null;
  const profile = activeProfileId.value;
  const ai = settings.value.ai;
  return (
    <LightChoice
      key={JSON.stringify([
        profile,
        date,
        plan.items,
        ai.shareTrainingHistory,
        ai.shareMemory,
        hasApiKey(),
      ])}
      profile={profile}
      date={date}
      plan={plan.items}
    />
  );
}

function LightChoice({
  profile,
  date,
  plan,
}: {
  profile: string;
  date: string;
  plan: readonly PlanItem[];
}) {
  const [open, setOpen] = useState(false);
  const [mode, choose] = useState<LightMode | null>(null);
  const [model, setModel] = useState<PlanItem[] | null>(null);
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const wait = useCoachWait();
  useLayoutEffect(() => () => wait.cancel(), [wait.cancel]);

  function reset(next: LightMode | null) {
    wait.cancel();
    choose(next);
    setModel(null);
    setNotice('');
  }
  function close() {
    reset(null);
    setOpen(false);
  }
  function current() {
    return (
      profile === activeProfileId.peek() &&
      today() === date &&
      !active.peek() &&
      !rest.peek().running &&
      !readState().active
    );
  }
  const options = lightOptions(exercises.value, equipment.value, plan);
  const local = mode ? lightItems(mode, options, plan) : [];
  const validModel = model?.every((item) => options.some((ex) => ex.id === item.exId))
    ? model
    : null;
  const items = validModel ?? local;
  const preferGemini = hasApiKey() && !validModel && !notice;

  async function ask(selected: LightMode) {
    if (pending.current || !current() || !hasApiKey()) return;
    pending.current = true;
    const limits = lightModes[selected];
    const signal = wait.start();
    setNotice('');
    try {
      const result = await runCoachTask('suggest', {
        signal,
        onSlow: wait.markSlow,
        consultRounds: 0,
        history: [],
        reuse: false,
        userText: [
          limits.label +
            '. Propón una sesión breve y muy suave. Si conoces el plan de hoy, redúcelo.',
          'Usa solo ejercicios permitidos con material disponible, sin superseries, sin cargas ni progresiones. Evita esfuerzos máximos y ejercicios avanzados. Prioriza movilidad o ejercicios de aislamiento sencillos.',
          'Como máximo ' +
            limits.count +
            ' ejercicios, ' +
            limits.sets +
            ' series por ejercicio, ' +
            limits.reps +
            ' repeticiones o 10 segundos de isometría. Descanso de ' +
            limits.rest +
            ' segundos.',
        ].join('\n'),
      });
      if (signal.aborted || !current()) return;
      if (result.origin === 'model') {
        const raw = result.payload ?? parseJSON<unknown>(result.text);
        if (raw && typeof raw === 'object') {
          const source = raw as Record<string, unknown>;
          const resolved = resolveCoachItems(source.exercises ?? source.items, { gemini: true });
          const next = lightItems(
            selected,
            lightOptions(exercises.peek(), equipment.peek(), plan),
            plan,
            resolved.items,
          );
          if (next.length) {
            setModel(next);
            return;
          }
        }
      }
    } catch {
      // Si no hay una respuesta utilizable se mantiene la alternativa local.
    } finally {
      pending.current = false;
      wait.end();
    }
    if (!signal.aborted && current()) {
      setModel(null);
      setNotice('Gemini no devolvió una sesión válida. Puedes usar la opción local o descansar.');
    }
  }

  function accept() {
    const allowed = lightOptions(exercises.peek(), equipment.peek(), plan);
    if (
      !current() ||
      pending.current ||
      !items.length ||
      !items.every((item) => allowed.some((ex) => ex.id === item.exId))
    ) {
      setNotice('La sesión o el material han cambiado. Vuelve a revisar la propuesta.');
      return;
    }
    startFromPlan(items, { name: 'Sesión breve', dayIso: date });
  }

  return (
    <>
      <button
        type="button"
        class="btn quiet light-open"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Hoy tengo poca energía <Icon name="chev-r" />
      </button>
      {open && (
        <Modal
          title="Hoy tengo poca energía"
          onClose={close}
          foot={
            <div class="light-footer">
              {items.length > 0 && (
                <button
                  type="button"
                  class={preferGemini ? 'btn' : 'btn primary'}
                  disabled={wait.running}
                  onClick={accept}
                >
                  {preferGemini ? 'Empezar propuesta local' : 'Empezar sesión breve'}
                </button>
              )}
              <button class="btn quiet" type="button" onClick={close}>
                Prefiero descansar
              </button>
            </div>
          }
        >
          <div class="light-workout">
            <div class="sub">
              Tu plan se conserva. También puedes descansar sin cambiar el calendario.
            </div>
            <div class="light-modes">
              {(Object.keys(lightModes) as LightMode[]).map((key) => (
                <button
                  key={key}
                  class="btn sm"
                  type="button"
                  aria-pressed={mode === key}
                  onClick={() => reset(key)}
                >
                  {lightModes[key].label}
                </button>
              ))}
            </div>
            {mode &&
              (items.length ? (
                <>
                  {hasApiKey() &&
                    (wait.running ? (
                      <div class="row wrap" role="status">
                        Consultando a Gemini… <WaitMeta wait={wait} />
                        {!wait.slow && (
                          <button class="btn sm" type="button" onClick={wait.cancel}>
                            Cancelar
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        <button
                          class={preferGemini ? 'btn primary' : 'btn'}
                          type="button"
                          onClick={() => void ask(mode)}
                        >
                          <Icon name="sparkles" />
                          {validModel ? 'Regenerar con Gemini' : 'Consultar a Gemini'}
                        </button>
                        <div class="tiny muted">
                          Solo al consultar se comparte tu elección con Gemini
                          {settings.value.ai.shareTrainingHistory === false
                            ? ', sin historial'
                            : ''}
                          .
                        </div>
                      </>
                    ))}
                  <div class="light-preview" role="status">
                    <strong>
                      {validModel ? 'Gemini · Ajustada por Pulso' : 'Propuesta local'} · ≈{' '}
                      {estimatedMinutes(items, exercises.value, 60)} min
                    </strong>
                    {items.map((item) => {
                      const ex = options.find((ex) => ex.id === item.exId);
                      return (
                        <div key={item.exId}>
                          {ex?.name}
                          <div class="sub">
                            {item.sets} × {item.repMin}{' '}
                            {ex?.tags.includes('isometrico') ? 's' : 'reps'} · {item.rest} s de
                            descanso
                          </div>
                        </div>
                      );
                    })}
                    <div class="sub">
                      Sin carga prescrita. Mantén un esfuerzo cómodo y para cuando quieras.
                    </div>
                  </div>
                  {notice && (
                    <div role="status" class="sub">
                      {notice}
                    </div>
                  )}
                </>
              ) : (
                <div role="status">
                  No hay ejercicios suaves disponibles con tu material. Puedes descansar o revisar
                  la biblioteca.
                </div>
              ))}
          </div>
        </Modal>
      )}
    </>
  );
}
