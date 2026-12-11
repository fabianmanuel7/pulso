import { go } from '@/app/router';
import { useState } from 'preact/hooks';

import { GOALS, equipPreset, equipPresetList } from '@/domain/data';
import { exercises } from '@/state/store';
import {
  applyOnboarding,
  canScheduleFirstRoutine,
  type OnboardingValues,
} from '@/state/onboarding';
import { firstRoutineForOnboarding } from '@/domain/onboarding-helpers';
import { Modal } from '@/ui/Modal';
import { SegToggle, TextRow } from '@/ui/kit';
import { toast } from '@/ui/toast';

import '../styles/onboarding.css';

const EQUIP_OPTIONS = equipPresetList().map((preset) => ({
  key: preset.key,
  label: preset.fullLabel,
}));
const DAYS = ['2', '3', '4', '5', '6'];

export function Onboarding() {
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('hipertrofia');
  const [days, setDays] = useState('4');
  const [units, setUnits] = useState('kg');
  const [equip, setEquip] = useState('basico');
  const [step, setStep] = useState(0);
  const scheduleToday = canScheduleFirstRoutine();
  const preview = firstRoutineForOnboarding(exercises.value, equipPreset(equip), goal);

  const finish = (values: OnboardingValues | null): void => {
    applyOnboarding(values);
    if (!values) return;
    go(scheduleToday ? 'hoy' : 'rutinas');
    if (!scheduleToday) toast('Rutina guardada. Conservamos tu plan de hoy.', { kind: 'ok' });
  };

  return (
    <Modal
      title="Bienvenido a Pulso"
      dismissable={false}
      onClose={() => finish(null)}
      foot={
        <>
          <button
            type="button"
            class="btn ghost"
            onClick={() => (step > 0 ? setStep(step - 1) : finish(null))}
          >
            {step > 0 ? 'Atrás' : 'Configurar después'}
          </button>
          {step < 2 ? (
            <button type="button" class="btn primary" onClick={() => setStep(step + 1)}>
              Siguiente
            </button>
          ) : (
            <button
              type="button"
              class="btn primary"
              disabled={!preview.items.length}
              onClick={() => finish({ name, goal, days: Number(days), units, equip })}
            >
              {scheduleToday ? 'Ver en Hoy' : 'Ver en Rutinas'}
            </button>
          )}
        </>
      }
    >
      <div class="tiny muted mb-s">Tu entrenamiento, sin ruido</div>
      <p class="sub">Paso {step + 1} de 3 · Podrás cambiarlo todo desde Ajustes.</p>
      {step === 0 ? (
        <div class="col mt" style="gap: 11px">
          <TextRow
            label="¿Cómo te llamas?"
            value={name}
            placeholder="Tu nombre"
            onChange={setName}
          />
          <label class="field">
            <span class="label">Objetivo principal</span>
            <select class="select" value={goal} onChange={(e) => setGoal(e.currentTarget.value)}>
              {GOALS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {step === 1 ? (
        <div class="col mt" style="gap: 11px">
          <div class="grid c2">
            <label class="field">
              <span class="label">Días/semana</span>
              <select class="select" value={days} onChange={(e) => setDays(e.currentTarget.value)}>
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <div class="field">
              <span class="label">Unidades</span>
              <SegToggle
                label="Unidades"
                value={units}
                options={[
                  { value: 'kg', label: 'kg' },
                  { value: 'lb', label: 'lb' },
                ]}
                onChange={setUnits}
              />
            </div>
          </div>
          <div class="field">
            <span class="label">¿Con qué material cuentas?</span>
            <div class="ob-pills">
              {EQUIP_OPTIONS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  class={`toggle-pill${equip === option.key ? ' on' : ''}`}
                  aria-pressed={equip === option.key}
                  onClick={() => setEquip(option.key)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
      {step === 2 ? (
        <div class="card tight mt">
          <div class="label">Tu primera rutina · {preview.name}</div>
          <div class="tiny muted mt-s">
            Compatible con {EQUIP_OPTIONS.find((option) => option.key === equip)?.label ?? equip} ·
            {scheduleToday
              ? 'lista para iniciar desde Hoy.'
              : 'se guardará en Rutinas sin cambiar tu día.'}
          </div>
          <ul class="ob-preview">
            {preview.items.map((item) => {
              const exercise = exercises.value.find((candidate) => candidate.id === item.exId);
              return (
                <li key={item.exId}>
                  {exercise?.name ?? item.exId} · {item.sets} series × {item.repMin}–{item.repMax}{' '}
                  {exercise?.tags?.includes('isometrico') ? 's' : 'reps'}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {step < 2 ? (
        <div class="card tight mt">
          <div class="tiny muted">
            Todo se guarda en tu dispositivo. El coach AI es opcional: puedes activarlo después con
            tu propia API key de Gemini. Encuentra la guía de la app en Ajustes → Ayuda.
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
