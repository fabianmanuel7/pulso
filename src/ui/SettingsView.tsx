/**
 * Ajustes: port de.
 *
 * antes tenía 8 subsecciones repintadas con `innerHTML` y guardaba escuchando el
 * `change` de cada campo con `data-key` (leyendo el valor del DOM al guardar).
 * Aquí el valor sale del propio componente y las subsecciones leen los signals,
 * así que cambiar un ajuste repinta solo lo que depende de él.
 *
 * Nota: los ajustes SIN `onInput` se guardan al perder el foco (su `onChange` de
 * Preact es el evento `change` del navegador), igual que hacía antes.
 */
import { HOLD_SECONDS_MAX } from '@/domain/prescription';
import { useEffect, useLayoutEffect, useMemo, useState } from 'preact/hooks';

import { EQUIPMENT } from '@/domain/catalog';
import { daysSince, exerciseSummary, type ExerciseSummary } from '@/domain/analytics';
import {
  ACCENTS,
  AI_MODELS,
  EXERCISE_TYPES,
  GOALS,
  GOAL_REPS,
  GOAL_REST,
  GOAL_SETS,
  GROUPS,
  LEVELS,
  THEMES,
  THINKING_LEVELS,
  equipPreset,
  equipPresetList,
  goalLabel,
  groupLabel,
  isAvailable,
  missingEquipment,
} from '@/domain/data';
import { timeAgo, today } from '@/domain/dates';
import { draftFrom, toExercise } from '@/domain/exercise-draft';
import type { ExerciseDraft } from '@/domain/exercise-draft';
import { fmtN, inputNum } from '@/domain/format';
import { maxLoadable, endCapacity } from '@/domain/plates';
import type { Exercise, ModelOption, PlateStock, Theme, Unit } from '@/domain/types';
import { fromKg } from '@/domain/units';
import { go } from '@/app/router';
import { testConnection } from '@/features/coach/client';
import { DEFAULT_SYSTEM } from '@/features/coach/prompts';
import { copyText } from '@/platform/clipboard';
import { downloadJSON, pickTextFile } from '@/platform/files';
import { hasSW, install, installable, installed } from '@/platform/install';
import { requestNotifyPermission } from '@/platform/notify';
import { applyTheme } from '@/platform/theme';
import { hasApiKey } from '@/state/coach';
import { pendingEditId, takePendingEdit } from '@/state/exercise-create';
import {
  addPlate,
  applyEquipment,
  bulkSetAllowed,
  bulkSetExerciseFlag,
  changeProfile,
  createAndSwitchProfile,
  deleteProfile,
  equipment,
  exercises,
  exportAllProfiles,
  exportState,
  importProfilesBackup,
  importState,
  isProfilesBackup,
  patchSettings,
  profileSessionCount,
  removeExercise,
  removePlate,
  renameProfile,
  resetAll,
  saveExercise,
  sessions,
  setEquipment,
  setSettingsPath,
  settings,
  storageAvailable,
  storageBytes,
  updatePlate,
} from '@/state/store';
import { MAX_PROFILES, activeProfile, activeProfileId, profileInitial, profiles } from '@/state/profiles';
import { TEST_NOTICE_SEC, testRestNotice, active as activeSession } from '@/state/session';
import { ExerciseGenModal } from '@/ui/ExerciseGenModal';
import { SyncCard } from '@/ui/SyncCard';
import { Icon } from '@/ui/Icon';
import { HelpBtn } from '@/ui/HelpModal';
import { Modal } from '@/ui/Modal';
import {
  InfoCard,
  Kpi,
  ListButton,
  NumRow,
  SegToggle,
  SelectRow,
  SwitchRow,
  TextRow,
} from '@/ui/kit';
import { backupPreviewText, individualBackupPreview, profilesBackupPreview } from './backup-preview';
import { toast } from '@/ui/toast';

import { materialGroups, plateDraft } from './material-helpers';
import '@/styles/settings.css';

const categories = [
  { key: 'entreno', label: 'Entrenamiento', hint: 'Meta semanal, nivel y descansos', icon: 'dumbbell', view: SecEntreno },
  { key: 'equipo', label: 'Material y equipamiento', hint: 'Discos, equipo y ejercicios', icon: 'plate', view: SecEquipo },
  { key: 'coach', label: 'Coach e inteligencia artificial', hint: 'Gemini, memoria y permisos', icon: 'sparkles', view: SecCoach },
  { key: 'apariencia', label: 'Apariencia y notificaciones', hint: 'Tema, sonidos y avisos', icon: 'moon', view: SecApariencia },
  { key: 'datos', label: 'Datos y sincronización', hint: 'Dispositivos, copias y exportación', icon: 'database', view: SecDatos },
];
const material = [
  { key: 'discos', label: 'Discos', hint: 'Inventario y pesos de las barras', icon: 'plate', view: SecDiscos },
  { key: 'ejercicios', label: 'Ejercicios', hint: 'Biblioteca y ejercicios personalizados', icon: 'dumbbell', view: SecEjercicios },
];
const sections = [{ key: 'perfil', label: 'Mi perfil', view: SecPerfil }, ...categories, ...material];

/**
 * Versión para «Acerca de»: la `version` de `package.json`, inyectada por
 * `define` en `vite.config.ts` (nada de `resolveJsonModule`, que está apagado).
 * El `typeof` es el fallback de entornos sin `define` (tests en node, spec
 * onboarding.md hueco 5).
 */
const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '2.0';

/* ---------- perfil ---------- */

function SecPerfil() {
  const st = settings.value;
  const [newProfile, setNewProfile] = useState('');
  const [profileMsg, setProfileMsg] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const confirmSwitch = () => !activeSession.value || window.confirm(
    'Tienes una sesión en curso. Pulso intentará guardarla antes de cambiar de perfil. ¿Continuar?',
  );

  const selectProfile = (id: string): void => {
    if (id === activeProfileId.value || !confirmSwitch()) return;
    const result = changeProfile(id);
    if (!result.ok) {
      setProfileMsg(result.message);
      return;
    }
    location.reload();
  };

  const addProfile = (): void => {
    if (!confirmSwitch()) return;
    const result = createAndSwitchProfile(newProfile);
    if (!result.ok) {
      setProfileMsg(result.message);
      return;
    }
    location.reload();
  };

  const startRename = (id: string, name: string): void => {
    setRenaming(id);
    setRenameValue(name);
    setProfileMsg('');
  };

  const saveRename = (id: string): void => {
    if (!renameProfile(id, renameValue)) {
      setProfileMsg('El nombre no puede estar vacío.');
      return;
    }
    setRenaming(null);
    setProfileMsg('Perfil renombrado.');
  };

  const remove = (id: string, name: string): void => {
    if (!window.confirm(`¿Borrar el perfil «${name}»? Se borrarán todos sus datos.`)) return;
    const result = deleteProfile(id);
    if (!result.ok) {
      setProfileMsg('No se puede borrar el único perfil.');
      return;
    }
    if (result.wasActive) {
      location.reload();
      return;
    }
    setProfileMsg('Perfil borrado.');
  };

  return (
    <>
      <div class="card">
        <div class="between mb-s">
          <div class="h3">Perfiles</div>
          <span class="badge">
            {profiles.value.length}/{MAX_PROFILES}
          </span>
        </div>
        <div class="tiny muted mb-s">
          Cada perfil guarda sus sesiones, rutinas, calendario y ajustes. La API key del coach se
          comparte.
        </div>
        <div class="list">
          {profiles.value.map((profile) => {
            const isActive = profile.id === activeProfileId.value;
            const editing = renaming === profile.id;
            return (
              <div class="pf-manage-row" key={profile.id}>
                <span class="pf-avatar" style={`background:${profile.color}`} aria-hidden="true">
                  {profileInitial(profile.name)}
                </span>
                <div class="grow" style="min-width:0">
                  {editing ? (
                    <input
                      class="input sm"
                      value={renameValue}
                      aria-label={`Nuevo nombre para ${profile.name}`}
                      maxLength={40}
                      onInput={(event) => setRenameValue(event.currentTarget.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') saveRename(profile.id);
                        if (event.key === 'Escape') setRenaming(null);
                      }}
                    />
                  ) : (
                    <>
                      <div class="li-title">
                        {profile.name} {isActive ? <span class="badge a">activo</span> : null}
                      </div>
                      <div class="li-sub">
                        {profileSessionCount(profile.id)} sesiones ·{' '}
                        {isActive ? 'en uso' : `última vez ${timeAgo(profile.lastUsedAt)}`}
                      </div>
                    </>
                  )}
                </div>
                <div class="pf-manage-actions">
                  {editing ? (
                    <>
                      <button
                        type="button"
                        class="btn sm primary"
                        onClick={() => saveRename(profile.id)}
                      >
                        Guardar
                      </button>
                      <button type="button" class="btn sm ghost" onClick={() => setRenaming(null)}>
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      {!isActive ? (
                        <button
                          type="button"
                          class="btn sm"
                          onClick={() => selectProfile(profile.id)}
                        >
                          Usar
                        </button>
                      ) : null}
                      <button
                        type="button"
                        class="btn sm ghost"
                        onClick={() => startRename(profile.id, profile.name)}
                      >
                        Renombrar
                      </button>
                      <button
                        type="button"
                        class="btn sm danger"
                        disabled={profiles.value.length <= 1}
                        onClick={() => remove(profile.id, profile.name)}
                      >
                        Borrar
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div class="pf-create mt">
          <input
            class="input"
            value={newProfile}
            placeholder="Nombre del perfil nuevo"
            aria-label="Nombre del perfil nuevo"
            maxLength={40}
            onInput={(event) => {
              setNewProfile(event.currentTarget.value);
              setProfileMsg('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') addProfile();
            }}
          />
          <button
            type="button"
            class="btn primary"
            disabled={profiles.value.length >= MAX_PROFILES}
            onClick={addProfile}
          >
            <Icon name="plus" />
            Crear
          </button>
        </div>
        {profileMsg ? (
          <div class="tiny muted mt-s" role="status">
            {profileMsg}
          </div>
        ) : null}
      </div>

      <div class="card">
        <TextRow
          label="Nombre"
          hint="Se usa para saludarte, en el perfil y en los prompts del coach"
          value={st.name}
          placeholder="Tu nombre"
          onChange={(name) => setSettingsPath('name', name)}
        />
        <div class="divider" />
        <SelectRow
          label="Unidades"
          hint="Cambia la visualización de pesos"
          help="opt.units"
          value={st.units}
          options={[
            { value: 'kg', label: 'Kilogramos (kg)' },
            { value: 'lb', label: 'Libras (lb)' },
          ]}
          onChange={(u) => {
            if (u === st.units) return;
            setSettingsPath('units', u);
            /* igual que antes (app.js:199): cambiar la unidad no convierte nada,
               los discos del inventario pasan a leerse en la nueva */
            toast('Los discos del inventario se interpretan en la unidad elegida', {
              kind: 'warn',
              ms: 5000,
            });
          }}
        />
      </div>
      <TrainingGoals />
    </>
  );
}

function TrainingGoals() {
  const st = settings.value;
  const goal = st.goal;
  return (
    <>
      <div class="card">
        <SelectRow
          label="Nivel"
          hint="Ajusta volumen y complejidad de las sugerencias"
          help="opt.level"
          value={st.level}
          options={LEVELS.map((l) => ({ value: l, label: l }))}
          onChange={(level) => setSettingsPath('level', level)}
        />
        <SelectRow
          label="Objetivo principal"
          hint="Define repeticiones, series y descansos por defecto"
          help="opt.goal"
          value={goal}
          options={GOALS.map((g) => ({ value: g.key, label: g.label }))}
          onChange={(g) => setSettingsPath('goal', g)}
        />
        <SelectRow
          label="Días de entreno por semana"
          hint="Se usa para el plan semanal"
          help="opt.days"
          value={String(st.daysPerWeek)}
          options={['2', '3', '4', '5', '6'].map((d) => ({ value: d, label: d }))}
          onChange={(d) => setSettingsPath('daysPerWeek', Number(d))}
        />
      </div>
      <InfoCard>
        Con objetivo <b>{goalLabel(goal)}</b> el coach propone {GOAL_REPS[goal]?.join('-')}{' '}
        repeticiones, {GOAL_SETS[goal]} series y descansos de ~{GOAL_REST[goal]} s.
      </InfoCard>
    </>
  );
}

/* ---------- apariencia ---------- */

function SecApariencia() {
  const st = settings.value;
  return (
    <>
      <div class="card">
        <div class="label mb-s">Tema</div>
        <div class="grid c3">
          {THEMES.map((t) => (
            <button
              key={t.key}
              type="button"
              class="card tight"
              style={`border-color:${st.theme === t.key ? 'var(--accent)' : 'var(--border)'}`}
              onClick={() => {
                patchSettings({ theme: t.key as Theme });
                applyTheme(t.key as Theme, settings.value.accent);
              }}
            >
              <div class="h3">{t.label}</div>
              <div class="tiny muted">{t.hint}</div>
            </button>
          ))}
        </div>
        <div class="divider" />
        <div class="label mb-s">Color de acento</div>
        <div class="row wrap" style="gap:8px">
          {ACCENTS.map((a) => (
            <button
              key={a}
              type="button"
              aria-label={`acento ${a}`}
              style={`width:36px;height:36px;border-radius:50%;background:${a};border:2px solid ${
                st.accent.toLowerCase() === a.toLowerCase() ? 'var(--text)' : 'transparent'
              }`}
              onClick={() => {
                patchSettings({ accent: a });
                applyTheme(settings.value.theme, a);
              }}
            />
          ))}
        </div>
      </div>
      <div class="card flush mt">
        <SwitchRow
          label="Sonido"
          hint="Pitidos al acabar el descanso y al completar series"
          value={st.sound}
          onChange={(v) => setSettingsPath('sound', v)}
        />
        <NumRow
          label="Volumen"
          hint="0 a 1"
          value={st.volume}
          step={0.1}
          min={0}
          max={1}
          onChange={(v) => setSettingsPath('volume', v)}
        />
        <SwitchRow
          label="Aviso de los últimos 3 s"
          hint="Tres ticks suaves antes de que termine el descanso"
          help="opt.lastTicks"
          value={st.countdownTick}
          onChange={(v) => setSettingsPath('countdownTick', v)}
        />
        <SwitchRow
          label="Vibración"
          hint="En móviles compatibles"
          value={st.vibrate}
          onChange={(v) => setSettingsPath('vibrate', v)}
        />
        <SwitchRow
          label="Notificaciones del sistema"
          hint="Recibe un aviso cuando termine el descanso"
          help="opt.notify"
          value={st.notify}
          onChange={(v) => {
            setSettingsPath('notify', v);
            /* solo al ACTIVAR (antes callaba al desactivar); tiene que ser dentro
               del propio click: Safari iOS no deja pedirlo fuera de un gesto */
            if (!v) return;
            const state = requestNotifyPermission();
            if (state === 'denied') {
              toast('Permiso de notificaciones bloqueado en el navegador', {
                kind: 'warn',
                ms: 5000,
              });
            }
          }}
        />
        <LockedPhoneTest />
        <SwitchRow
          label="Mantener la sesión despierta"
          hint="Pantalla encendida durante el entreno"
          help="opt.keepAwake"
          value={st.keepAwake}
          onChange={(v) => setSettingsPath('keepAwake', v)}
        />
      </div>
    </>
  );
}

/* ---------- entreno ---------- */

function SecEntreno() {
  const st = settings.value;
  return (
    <>
      <TrainingGoals />
      <div class="card flush">
        <SwitchRow
          label="Descanso automático al marcar serie"
          hint="Usa el tiempo sugerido de cada ejercicio o el que proponga el coach"
          help="opt.autoRest"
          value={st.autoRest}
          onChange={(v) => setSettingsPath('autoRest', v)}
        />
        <SwitchRow
          label="Superseries"
          hint="El Coach empareja ejercicios que puedas dejar preparados. Descansa al cerrar cada ronda."
          value={st.supersets}
          onChange={(v) => setSettingsPath('supersets', v)}
        />
        <NumRow
          label="Incremento de progresión"
          hint="Cuánto subir cuando puedes con el rango alto"
          help="opt.increment"
          value={st.increment}
          step={0.5}
          min={0.5}
          max={20}
          suffix={st.units}
          onChange={(v) => setSettingsPath('increment', v)}
        />
        <SwitchRow
          label="Mostrar RPE"
          hint="Registrar esfuerzo percibido (1-10) por serie"
          help="opt.showRpe"
          value={st.showRpe}
          onChange={(v) => setSettingsPath('showRpe', v)}
        />
        <SwitchRow
          label="Consejo del ejercicio"
          hint="Muestra el consejo directamente; apagado, puedes abrirlo desde la tarjeta. La nota personal se edita aparte desde ⋯"
          value={st.showExerciseCue}
          onChange={(v) => setSettingsPath('showExerciseCue', v)}
        />
        <SwitchRow
          label="Descanso por ejercicio"
          hint="Muestra u oculta el descanso del ejercicio; se edita desde ⋯"
          value={st.showExerciseRest}
          onChange={(v) => setSettingsPath('showExerciseRest', v)}
        />
        <SwitchRow
          label="Modo súper simple"
          hint="Una serie a la vez y un botón grande para registrarla. «Ver rutina» abre todos los ejercicios y controles."
          value={st.simpleWorkoutMode}
          onChange={(v) => setSettingsPath('simpleWorkoutMode', v)}
        />
      </div>
      <InfoCard>
        Cada ejercicio trae un descanso sugerido; puedes ajustarlo a mano en la sesión, en el editor
        de rutinas o en tus ejercicios.
      </InfoCard>
    </>
  );
}

function LockedPhoneTest() {
  return (
    <ListButton
      icon="timer"
      title="Probar aviso con el móvil bloqueado"
      sub={`Programa un aviso de prueba en ${TEST_NOTICE_SEC} segundos para comprobar que te llega`}
      onClick={() => {
        const result = testRestNotice(TEST_NOTICE_SEC);
        if (result === 'rest-running') {
          toast('Hay un descanso en curso: primero termínalo o sáltalo', {
            kind: 'warn',
            ms: 5000,
          });
          return;
        }
        if (result === 'notify-off') {
          toast('Activa «Notificaciones del sistema» para probar el aviso', {
            kind: 'warn',
            ms: 5000,
          });
          return;
        }
        if (result === 'no-sw') {
          toast(
            'El aviso con el móvil bloqueado necesita la app instalada (o servida en producción)',
            {
              kind: 'warn',
              ms: 6000,
            },
          );
          return;
        }
        toast(`Bloquea el móvil: el aviso llega en ${TEST_NOTICE_SEC} s`, {
          kind: 'ok',
          ms: 4000,
        });
      }}
    />
  );
}

/* ---------- equipo ---------- */

function SecEquipo() {
  const eq = equipment.value;
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const active = EQUIPMENT.filter((item) => eq[item.key]);
  const groups = materialGroups(query, eq);
  const searching = !!query.trim();
  return (
    <div class="mat-view">
      <div class="mat-summary">
        <section class="card">
          <div class="mat-head">
            <h3>
              Tu material <span>{active.length}</span>
            </h3>
            <HelpBtn id="opt.material" title="Tu material" />
          </div>
          <div class="mat-tags">
            {(expanded ? active : active.slice(0, 6)).map((item) => (
              <button
                key={item.key}
                type="button"
                aria-label={'Desactivar ' + item.label}
                onClick={() => setEquipment(item.key, false)}
              >
                {item.label.split(' / ')[0]}
                <Icon name="x" />
              </button>
            ))}
            {active.length > 6 && (
              <button
                type="button"
                class="mat-more"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? 'Ver menos' : `Ver ${active.length - 6} más`}
              </button>
            )}
            {!active.length && <span class="sub">Solo peso corporal</span>}
          </div>
          <details class="mat-presets">
            <summary>
              Conjuntos rápidos <Icon name="chev-d" />
            </summary>
            <p class="sub">Elige uno para sustituir tu selección actual.</p>
            <div class="mat-presets-list">
              {equipPresetList().map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  title={preset.fullLabel}
                  onClick={() => applyEquipment(equipPreset(preset.key))}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </details>
        </section>
        <SettingsLinks items={material} />
      </div>
      <div class="mat-catalog">
        <label class="mat-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Buscar material"
            placeholder="Buscar material"
            value={query}
            onInput={(e) => setQuery(e.currentTarget.value)}
          />
        </label>
        <div class="card mat-categories">
          {groups.length ? (
            groups.map(({ cat, matches, active: count, count: total }) => (
              <details key={cat + String(searching)} open={searching}>
                <summary>
                  <b>{cat}</b>
                  <span class={count ? 'accent' : 'muted'}>
                    {count} de {total}
                  </span>
                  <Icon name="chev-d" />
                </summary>
                {matches.map((item) => (
                  <button
                    type="button"
                    key={item.key}
                    aria-label={item.label}
                    class="mat-item"
                    aria-pressed={!!eq[item.key]}
                    onClick={() => setEquipment(item.key, !eq[item.key])}
                  >
                    <span>
                      {item.label}
                      {item.hint && <small>{item.hint}</small>}
                    </span>
                    <Icon name={eq[item.key] ? 'check-circle' : 'plus'} />
                  </button>
                ))}
              </details>
            ))
          ) : (
            <div class="empty" role="status">
              No hay coincidencias. Prueba con otro nombre.
            </div>
          )}
        </div>
        <p class="sub">El Coach y las plantillas usan el material que tienes activo.</p>
      </div>
    </div>
  );
}

/* ---------- discos ---------- */

function PlateEditor({
  plate,
  index,
  onClose,
}: {
  plate?: PlateStock;
  index: number;
  onClose: () => void;
}) {
  const [weight, setWeight] = useState(inputNum(plate?.w));
  const [quantity, setQuantity] = useState(inputNum(plate?.discs ?? 2));
  const [unit, setUnit] = useState<Unit>(plate?.unit ?? 'kg');
  const [on, setOn] = useState(plate?.on !== false);
  const [deleting, setDeleting] = useState(false);
  const draft = plateDraft(weight, quantity, unit, on);
  const save = () => {
    if (!draft) return;
    if (plate) updatePlate(index, draft);
    else addPlate(draft);
    onClose();
  };
  if (deleting && plate)
    return (
      <Modal
        title="¿Quitar esta medida?"
        onClose={onClose}
        foot={
          <>
            <button type="button" class="btn ghost" onClick={() => setDeleting(false)}>
              Cancelar
            </button>
            <button
              type="button"
              class="btn danger"
              onClick={() => {
                removePlate(index);
                onClose();
              }}
            >
              Quitar
            </button>
          </>
        }
      >
        Se quitarán del inventario los discos de {fmtN(plate.w, 3)} {plate.unit} de esta fila. El
        historial se conserva.
      </Modal>
    );
  return (
    <Modal
      title={plate ? 'Editar medida' : 'Añadir medida'}
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" class="btn primary" disabled={!draft} onClick={save}>
            {plate ? 'Guardar' : 'Añadir'}
          </button>
        </>
      }
    >
      <div class="stock-editor">
        <label>
          Peso por disco
          <input
            class="input"
            type="number"
            inputmode="decimal"
            step="any"
            min="0"
            value={weight}
            onInput={(e) => setWeight(e.currentTarget.value)}
          />
        </label>
        <SegToggle
          label="Unidad del disco"
          value={unit}
          options={[
            { value: 'kg', label: 'kg' },
            { value: 'lb', label: 'lb' },
          ]}
          onChange={(v) => setUnit(v as Unit)}
        />
        <label>
          Cantidad de discos
          <input
            class="input"
            type="number"
            inputmode="numeric"
            step={1}
            min={0}
            value={quantity}
            onInput={(e) => setQuantity(e.currentTarget.value)}
          />
        </label>
        {!draft && (
          <p class="sub">Introduce un peso positivo y una cantidad entera de cero o más.</p>
        )}
        <SwitchRow
          label="Disponible para montar"
          hint="Incluye esta medida en la calculadora y el Coach"
          value={on}
          onChange={setOn}
        />
        {plate && (
          <button type="button" class="btn quiet danger" onClick={() => setDeleting(true)}>
            <Icon name="trash" />
            Quitar medida
          </button>
        )}
      </div>
    </Modal>
  );
}

function PlateRow({ plate, index, edit }: { plate: PlateStock; index: number; edit: () => void }) {
  const label = fmtN(plate.w, 3) + ' ' + plate.unit;
  return (
    <div class="stock-row">
      <button type="button" class="stock-edit" aria-label={'Editar ' + label} onClick={edit}>
        <span class="stock-disc">
          <Icon name="plate" />
        </span>
        <span>
          {label}
          {!plate.on && <small>Desactivado</small>}
        </span>
        <Icon name="chev-r" />
      </button>
      <div class="stock-count">
        <button
          type="button"
          aria-label={'Restar un disco de ' + label}
          disabled={!plate.discs}
          onClick={() => updatePlate(index, { discs: plate.discs - 1 })}
        >
          −
        </button>
        <output aria-label={'Cantidad de ' + label}>{plate.discs}</output>
        <button
          type="button"
          aria-label={'Sumar un disco de ' + label}
          onClick={() => updatePlate(index, { discs: plate.discs + 1 })}
        >
          +
        </button>
      </div>
    </div>
  );
}

function SecDiscos() {
  const st = settings.value;
  const [editing, setEditing] = useState<number | null>(null);
  const plates = st.plates ?? [];
  const bars = st.bars;
  const eq = equipment.value;
  const total = plates.reduce((n, p) => n + (p.on ? p.discs : 0), 0);
  const capacity = (mode: 'db2' | 'bar') =>
    fmtN(fromKg(maxLoadable({ plates, bars, mode }).totalKg, st.units), 2);
  return (
    <div class="stock-view">
      <div class="card stock-limits">
        <div>
          <small>Máximo por mano</small>
          <strong>
            {capacity('db2')} <span>{st.units}</span>
          </strong>
        </div>
        <div>
          <small>Máximo en barra</small>
          <strong>
            {capacity('bar')} <span>{st.units}</span>
          </strong>
        </div>
      </div>
      <section class="card stock-list">
        <div class="mat-head">
          <h3>
            Inventario{' '}
            <span>
              {total} {total === 1 ? 'disco' : 'discos'}
            </span>
          </h3>
          <HelpBtn id="opt.plates" title="Discos disponibles" />
        </div>
        {plates.length ? (
          plates.map((plate, index) => (
            <PlateRow key={index} plate={plate} index={index} edit={() => setEditing(index)} />
          ))
        ) : (
          <p class="sub">Añade las medidas de tus discos para calcular las cargas.</p>
        )}
        <button class="btn block stock-add" type="button" onClick={() => setEditing(-1)}>
          <Icon name="plus" />
          Añadir medida
        </button>
      </section>
      {editing !== null && (
        <PlateEditor index={editing} plate={plates[editing]} onClose={() => setEditing(null)} />
      )}
      {eq.barra_olimpica || eq.barra_ez || eq.mancuernas_ajustables ? (
        <details class="card stock-mount">
          <summary>
            <span>
              Montajes<small>Pesos sin discos y límite por extremo</small>
            </span>
            <Icon name="chev-d" />
          </summary>
          <div class="list">
            {eq.barra_olimpica ? (
              <NumRow
                label="Barra olímpica (kg)"
                help="opt.bars"
                value={bars.olimpica}
                step={0.5}
                min={0}
                max={100}
                onChange={(v) => setSettingsPath('bars.olimpica', v)}
              />
            ) : null}
            {eq.barra_ez ? (
              <NumRow
                label="Barra EZ (kg)"
                /* el ⓘ de las barras va en la primera fila visible */
                help={eq.barra_olimpica ? undefined : 'opt.bars'}
                value={bars.ez}
                step={0.5}
                min={0}
                max={100}
                onChange={(v) => setSettingsPath('bars.ez', v)}
              />
            ) : null}
            <NumRow
              label="Mango del kit (kg)"
              hint="Cuenta 0 kg si el mango es de plástico"
              help={!eq.barra_olimpica && !eq.barra_ez ? 'opt.bars' : undefined}
              value={bars.mancuerna}
              step={0.5}
              min={0}
              max={50}
              onChange={(v) => setSettingsPath('bars.mancuerna', v)}
            />
            {eq.mancuernas_ajustables && (
              <SwitchRow
                label="Mango de hierro extra para superseries"
                hint="Permite preparar una mancuerna junto a la barra o al par del kit. Comparte los mismos discos."
                value={bars.spareIron === true}
                onChange={(v) => setSettingsPath('bars.spareIron', v)}
              />
            )}
            <NumRow
              label="Mango de hierro (kg)"
              hint="Solo para una mancuerna"
              value={bars.hierro ?? 0}
              step={0.25}
              min={0}
              max={50}
              onChange={(v) => setSettingsPath('bars.hierro', v)}
            />
            <NumRow
              label="Conector del kit (kg)"
              hint="Se suma al peso de los dos mangos"
              value={bars.conector ?? 0}
              step={0.25}
              min={0}
              max={50}
              onChange={(v) => setSettingsPath('bars.conector', v)}
            />
            <NumRow
              label="Discos por extremo"
              hint="Límite para cada extremo de mancuerna y cada zona de la barra conectada"
              value={endCapacity(bars)}
              step={1}
              min={1}
              max={20}
              onChange={(v) => setSettingsPath('bars.capacity', Math.trunc(v))}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}

/* ---------- ejercicios ---------- */

/** Los tres segmentos de la lista: todos los visibles, ★ y ocultos. */
const EX_SEGMENTS = [
  { key: 'todos', label: 'Todos' },
  { key: 'fav', label: '★ Favoritos' },
  { key: 'ocultos', label: 'Ocultos' },
] as const;

type ExSegment = (typeof EX_SEGMENTS)[number]['key'];

/* Orden de catálogo precalculado. El comparador de `filtered` se ejecuta
   O(n log n) veces por render y aquí llamaba `GROUPS.findIndex` DOS veces por
   comparación; con el Map es una consulta. El resultado es el mismo: el render
   vuelve a agrupar con `GROUPS.map` (y un grupo fuera del catálogo ni siquiera
   se pinta), así que solo cambia el coste, no el orden en pantalla. */
const GROUP_INDEX = new Map(GROUPS.map((g, i) => [g.key, i] as const));

function SecEjercicios() {
  const [q, setQ] = useState('');
  /* Segmento inicial: todos los visibles. Es una decisión de ESTA apertura
     (no se persiste). */
  const [segment, setSegment] = useState<ExSegment>('todos');
  /* Grupos desplegados. Van controlados (no como `<details open>` suelto) para
     que un repintado —marcar una serie, tocar un filtro— no los vuelva a abrir. */
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(
    () => new Set<string>(GROUPS.map((g) => g.key)),
  );
  /* `null` = editor cerrado · `'new'` = creando · `Exercise` = editando ese */
  const [editor, setEditor] = useState<Exercise | 'new' | null>(null);
  /* Modal del generador IA (spec `generador-ejercicios.md`): abrirlo NO hace
     ninguna petición, eso lo decide su botón «Generar» dentro del modal. Guarda
     el texto con el que arranca el campo libre, o `null` si está cerrado. */
  const [gen, setGen] = useState<string | null>(null);
  /* «Crear y editar» (coach y generador, Fase 0): la petición vive en
     `state/exercise-create.ts` y aquí se consume UNA vez. Leer la señal en el
     cuerpo del componente es lo que suscribe esta sección a `requestEdit`, que
     puede llegar desde OTRA pestaña (el chat) o con el modal ya montado. */
  const pendingEdit = pendingEditId.value;
  useEffect(() => {
    if (!pendingEdit) return;
    const id = takePendingEdit();
    if (!id) return;
    const found = exercises.value.find((e) => e.id === id) ?? null;
    if (found) setEditor(found);
  }, [editor, pendingEdit]);
  const list = exercises.value;
  const eq = equipment.value;
  const blocked = list.filter((e) => !e.allowed).length;
  const usable = list.filter((e) => e.allowed && isAvailable(e, eq));
  const favCount = list.filter((e) => e.fav === true).length;
  const hiddenCount = list.filter((e) => e.hidden === true).length;

  /* Métricas de la fila en UNA pasada por el historial, memorizada por render:
     con 139 filas, que cada una recorra las sesiones sería O(filas × sesiones). */
  const summary = useMemo(() => exerciseSummary(sessions.value), [sessions.value]);

  /* Los de la biblioteca no se borran: `removeExercise` devuelve `false` y aquí
     se avisa ( lo hacía el toast del store). */
  const confirmDelete = (ex: Exercise): void => {
    if (!window.confirm(`¿Eliminar «${ex.name}» de tu biblioteca personal?`)) return;
    if (removeExercise(ex.id)) {
      toast('Ejercicio eliminado', { kind: 'ok' });
      return;
    }
    toast('Solo puedes eliminar ejercicios propios; los de la biblioteca puedes desactivarlos', {
      kind: 'warn',
      ms: 5000,
    });
  };

  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  const needle = norm(q.trim());
  /* La lista solo se filtra por segmento y búsqueda: el grupo dejó de ser un
     select y pasó a ser la ESTRUCTURA (ver `byGroup` abajo), y el estado se lee
     en la propia fila (el pill permitido/prohibido). */
  const filtered = list
    .filter((e) => {
      const hidden = e.hidden === true;
      if (segment === 'ocultos' ? !hidden : hidden) return false;
      if (segment === 'fav' && e.fav !== true) return false;
      if (needle && !norm(e.name).includes(needle)) return false;
      return true;
    })
    .sort((a, b) => {
      const ga = GROUP_INDEX.get(a.group) ?? Number.MAX_SAFE_INTEGER;
      const gb = GROUP_INDEX.get(b.group) ?? Number.MAX_SAFE_INTEGER;
      if (ga !== gb) return ga - gb;
      const fa = a.fav === true ? 0 : 1;
      const fb = b.fav === true ? 0 : 1;
      if (fa !== fb) return fa - fb;
      return a.name.localeCompare(b.name, 'es');
    });
  const shown = filtered.filter((e) => e.allowed).length;

  /* Agrupado por músculo, en el orden del catálogo: así se recorre la biblioteca
     como en Rutinas y no hay que cruzar dos selects para encontrar algo. */
  const byGroup = new Map<string, Exercise[]>();
  for (const e of filtered) {
    const bucket = byGroup.get(e.group);
    if (bucket) bucket.push(e);
    else byGroup.set(e.group, [e]);
  }

  const toggleGroup = (key: string, open: boolean): void => {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  return (
    <>
      <div class="grid c3">
        <Kpi
          label="Biblioteca"
          value={list.length}
          delta={`${list.length - blocked} permitidos`}
          help="opt.exercises"
        />
        <Kpi label="★ Favoritos" value={favCount} delta={`${hiddenCount} ocultos`} />
        <Kpi label="Con tu equipo" value={usable.length} delta="listos para sugerir" />
      </div>
      {/* Pegado bajo la barra superior: el buscador y los segmentos son lo que
          más se toca. Ya no hay select de grupo —el grupo es la estructura— ni
          de estado: cada fila dice el suyo en su pill. */}
      <div class="card tight mt ex-toolbar">
        <div class="search">
          <Icon name="search" />
          <input
            class="input"
            placeholder="Buscar ejercicio…"
            aria-label="Buscar ejercicio"
            value={q}
            onInput={(e) => setQ(e.currentTarget.value)}
          />
        </div>
        <div class="seg mt-s">
          {EX_SEGMENTS.map((s) => (
            <button
              key={s.key}
              type="button"
              class={segment === s.key ? 'on' : ''}
              aria-pressed={segment === s.key}
              onClick={() => setSegment(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div class="row wrap mt-s" style="gap:8px;align-items:center">
          <button type="button" class="btn sm" onClick={() => setEditor('new')}>
            <Icon name="plus" />
            Añadir propio
          </button>
          {/* Generador IA: el modal se abre aquí (cero peticiones); sin key el
              aviso lleva directo a Ajustes → Coach AI (patrón `CoachView`) */}
          <button
            type="button"
            class="btn sm"
            title="Inventa ejercicios nuevos con la IA y los creas solo si los confirmas"
            onClick={() => setGen('')}
          >
            <Icon name="sparkles" />
            Generar con IA
          </button>
          {hasApiKey() ? null : (
            <button
              type="button"
              class="btn sm ghost"
              title="El generador necesita la API key del coach"
              onClick={() => go('ajustes', 'coach')}
            >
              <Icon name="key" />
              Falta API key
            </button>
          )}
          <span class="tiny muted grow">
            {filtered.length} ejercicios · {shown} permitidos
          </span>
        </div>
      </div>
      {filtered.length ? (
        GROUPS.map((g) => {
          const items = byGroup.get(g.key);
          if (!items || !items.length) return null;
          const open = openGroups.has(g.key);
          return (
            <div class="ex-group mt-s" key={g.key}>
              <button
                type="button"
                class="ex-group-head"
                aria-expanded={open}
                onClick={() => toggleGroup(g.key, !open)}
              >
                <Icon name="chev-r" class={`ex-group-caret${open ? ' on' : ''}`} />
                <span class="grow">{g.label}</span>
                <span class="ex-group-count">{items.length}</span>
              </button>
              {open ? (
                <div class="card flush">
                  {items.map((e) => (
                    <ExerciseRow
                      key={e.id}
                      ex={e}
                      stats={summary.get(e.id)}
                      showHidden={segment === 'ocultos' || e.hidden === true}
                      onEdit={() => setEditor(e)}
                      onDelete={() => confirmDelete(e)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })
      ) : (
        <div class="card mt-s">
          <div class="empty">Sin resultados con estos filtros</div>
        </div>
      )}
      <InfoCard>
        <b>★ Favorito</b> es prioridad, no exclusión: los marcados salen primeros en los buscadores,
        en los generadores y en los consejos del coach. <b>Oculto</b> es solo presentación (lo saca
        de esta lista y del selector, pero el coach sigue pudiendo nombrarlo). <b>Prohibido</b> es
        el único que lo aparta de las propuestas. Los ejercicios del catálogo solo se permiten o se
        prohíben; <b>crear, editar y borrar</b> vale para los <b>propios</b>.
      </InfoCard>
      {editor === null ? null : (
        <ExerciseEditor
          current={editor === 'new' ? null : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {gen === null ? null : <ExerciseGenModal initialPrompt={gen} onClose={() => setGen(null)} />}
    </>
  );
}

/**
 * Modal de «Nuevo ejercicio» / «Editar ejercicio»: form con estado propio
 * (`useState`), sin bloque de modales compartido, y con la validación en
 * `domain/exercise-draft.ts` — aquí solo se pinta y se llamó a `saveExercise`.
 *
 * Ojo: los materiales se exponen como CLAVE SIMPLE (como ): escribir un
 * `equip` compuesto perdería la parte `a&b|c` del ejercicio editado. Por eso el
 * editor solo se abre para ejercicios propios.
 */
function ExerciseEditor({ current, onClose }: { current: Exercise | null; onClose: () => void }) {
  const [draft, setDraft] = useState<ExerciseDraft>(() => draftFrom(current));
  const [error, setError] = useState('');
  const [tips, setTips] = useState(current?.tips ?? '');

  function set<K extends keyof ExerciseDraft>(key: K, value: ExerciseDraft[K]): void {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function setNum(key: 'sets' | 'rest' | 'repMin' | 'repMax', raw: string): void {
    const value = Number(raw);
    setDraft((prev) => {
      const next = { ...prev, [key]: Number.isFinite(value) ? value : prev[key] };
      /* antes igualaba repMax al subir repMin (escuchaba el change de repMin) */
      if (key === 'repMin' && next.repMax < next.repMin) next.repMax = next.repMin;
      return next;
    });
  }

  const save = (): void => {
    const built = toExercise(draft, {
      taken: exercises.value.map((e) => e.id),
      ...(current ? { currentId: current.id } : {}),
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    saveExercise({
      ...built.value,
      tags: current?.tags ?? built.value.tags,
      tips: tips.trim(),
      ...(current?.fav !== undefined ? { fav: current.fav } : {}),
      ...(current?.hidden !== undefined ? { hidden: current.hidden } : {}),
    });
    toast(current ? 'Ejercicio actualizado' : 'Ejercicio añadido', { kind: 'ok' });
    onClose();
  };

  const numRow = (
    label: string,
    key: 'sets' | 'rest' | 'repMin' | 'repMax',
    opts: { min: number; max: number; step?: number },
  ) => (
    <label class="field">
      <span class="label">{label}</span>
      <input
        class="input num"
        type="number"
        min={opts.min}
        max={opts.max}
        step={opts.step ?? 1}
        value={inputNum(draft[key])}
        onChange={(e) => setNum(key, e.currentTarget.value)}
      />
    </label>
  );

  return (
    <Modal
      title={current ? 'Editar ejercicio' : 'Nuevo ejercicio'}
      sub={current ? current.name : 'Se guardará como propio'}
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" class="btn primary" onClick={save}>
            Guardar
          </button>
        </>
      }
    >
      <div class="col" style="gap:11px">
        <label class="field">
          <span class="label">Nombre</span>
          <input
            class="input"
            placeholder="Ej. Remo en polea alta"
            value={draft.name}
            onChange={(e) => set('name', e.currentTarget.value)}
          />
        </label>
        <div class="grid c2">
          <label class="field">
            <span class="label">Grupo muscular</span>
            <select
              class="select"
              value={draft.group}
              onChange={(e) => set('group', e.currentTarget.value)}
            >
              {GROUPS.map((g) => (
                <option key={g.key} value={g.key}>
                  {g.label}
                </option>
              ))}
            </select>
          </label>
          <label class="field">
            <span class="label">Tipo</span>
            <select
              class="select"
              value={draft.type}
              onChange={(e) => set('type', e.currentTarget.value as Exercise['type'])}
            >
              {EXERCISE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label class="field">
          <span class="label">Material necesario</span>
          <select
            class="select"
            value={draft.equip}
            onChange={(e) => set('equip', e.currentTarget.value)}
          >
            <option value="">Ninguno (peso corporal)</option>
            {EQUIPMENT.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
          <span class="sub">
            Si el ejercicio requiere material, quedará excluido cuando no lo tengas activo.
          </span>
        </label>
        {!current && (
          <label class="field">
            <span class="label">Medir cada serie en</span>
            <select
              class="select"
              value={draft.timed ? 'seconds' : 'reps'}
              onChange={(e) => {
                const timed = e.currentTarget.value === 'seconds';
                setDraft(prev => ({ ...prev, timed, repMin: timed ? 30 : 8, repMax: timed ? 60 : 12 }));
              }}
            >
              <option value="reps">Repeticiones</option>
              <option value="seconds">Segundos (isométrico)</option>
            </select>
          </label>
        )}
        <div class="grid c2">
          {numRow('Series', 'sets', { min: 1, max: 12 })}
          {numRow('Descanso (s)', 'rest', { min: 0, max: 600, step: 15 })}
          {numRow(draft.timed ? 'Segundos mín.' : 'Rep min', 'repMin', { min: 1, max: draft.timed ? HOLD_SECONDS_MAX : 100 })}
          {numRow(draft.timed ? 'Segundos máx.' : 'Rep max', 'repMax', { min: 1, max: draft.timed ? HOLD_SECONDS_MAX : 100 })}
        </div>
        <label class="field">
          <span class="label">Notas técnicas / ejecución</span>
          <textarea
            class="input"
            rows={2}
            placeholder="Claves de ejecución, postura, tempo…"
            value={tips}
            onChange={(e) => setTips(e.currentTarget.value)}
          />
        </label>
        <label class="switch" style="justify-content:space-between">
          <span>Permitido en sugerencias</span>
          <input
            type="checkbox"
            checked={draft.allowed}
            onChange={(e) => set('allowed', e.currentTarget.checked)}
          />
          <span class="track">
            <span class="thumb" />
          </span>
        </label>
        {error ? <div class="tiny danger">{error}</div> : null}
        <div class="tiny muted">
          {current
            ? 'El id no cambia aunque renombres: rutinas y sesiones lo referencian.'
            : 'Los ejercicios propios se pueden editar y borrar cuando quieras.'}
        </div>
      </div>
    </Modal>
  );
}

function ExerciseRow({
  ex,
  stats,
  showHidden,
  onEdit,
  onDelete,
}: {
  ex: Exercise;
  /** métricas del historial (`exerciseSummary`); vacías = sin datos todavía */
  stats?: ExerciseSummary;
  /** el pill de ocultar/mostrar solo se muestra en «Ocultos» o si ya está oculto */
  showHidden: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const missing = missingEquipment(ex, equipment.value);
  /* `hace Nd · PR · ×n`: lo que haya; sin series hechas la línea no sale */
  const bits: string[] = [];
  if (stats) {
    if (stats.n > 0 && stats.lastIso) bits.push(`hace ${daysSince(stats.lastIso, today())}d`);
    if (stats.e1rm > 0) bits.push(`PR ${fmtN(stats.e1rm)} kg`);
    if (stats.n > 0) bits.push(`×${fmtN(stats.n)}`);
  }
  const fav = ex.fav === true;
  const hidden = ex.hidden === true;
  return (
    <div class="ex-pick" style={ex.allowed ? '' : 'opacity:.55'}>
      <button
        type="button"
        class={`ex-fav${fav ? ' on' : ''}`}
        title={fav ? 'Quitar de favoritos' : 'Marcar como favorito'}
        aria-pressed={fav}
        aria-label={fav ? 'Quitar de favoritos' : 'Marcar como favorito'}
        onClick={() => bulkSetExerciseFlag([ex.id], { fav: !fav })}
      >
        ★
      </button>
      <div class="grow" style="min-width:0">
        <div class="row" style="gap:6px">
          <span class="li-title ellipsis">{ex.name}</span>
          {ex.custom ? <span class="badge">propio</span> : null}
          {ex.bw ? <span class="badge">PC</span> : null}
        </div>
        <div class="li-sub">
          {groupLabel(ex.group)} · {ex.type} · {ex.sets}×{ex.repMin}-{ex.repMax}{ex.tags?.includes('isometrico') ? ' s' : ''} · {ex.rest}s
          {missing.length ? (
            <>
              {' · '}
              <span class="warn">falta: {missing.join(', ')}</span>
            </>
          ) : null}
        </div>
        {bits.length ? <div class="li-sub ex-metrics num">{bits.join(' · ')}</div> : null}
      </div>
      {showHidden ? (
        <button
          type="button"
          class="toggle-pill"
          title={hidden ? 'Volver a mostrar' : 'Sacar de la vista'}
          aria-pressed={hidden}
          onClick={() => bulkSetExerciseFlag([ex.id], { hidden: !hidden })}
        >
          <Icon name={hidden ? 'eye' : 'eye-off'} />
          {hidden ? 'mostrar' : 'ocultar'}
        </button>
      ) : null}
      <button
        type="button"
        class={`toggle-pill ${ex.allowed ? 'on' : 'off'}`}
        title="Permitir o prohibir"
        onClick={() => bulkSetAllowed([ex.id], !ex.allowed)}
      >
        {ex.allowed ? 'permitido' : 'prohibido'}
      </button>
      {ex.custom ? (
        <>
          <button
            type="button"
            class="icon-btn"
            title="Editar"
            onClick={onEdit}
          >
            <Icon name="pencil" />
          </button>
          <button
            type="button"
            class="icon-btn"
            title="Eliminar"
            onClick={onDelete}
          >
            <Icon name="trash" />
          </button>
        </>
      ) : null}
    </div>
  );
}

/* ---------- coach ---------- */

function SecCoach() {
  const ai = settings.value.ai;
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<'' | 'test'>('');
  const [connErr, setConnErr] = useState<{ auth: boolean; detail: string } | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const key = ai.apiKey ?? '';
  const masked = key ? `${key.slice(0, 6)}…${key.slice(-4)}` : '';

  /* Catálogo local disponible también sin conexión ni clave. */
  const models: ModelOption[] = [...AI_MODELS];

  /* «Probar conexión»: spinner mientras va y, si falla, el modal con las
     pistas  — con la key mala el título es el de `kind === 'auth'`. */
  const runTest = async (): Promise<void> => {
    if (busy) return;
    if (!key) {
      toast('Añade primero la API key', { kind: 'warn' });
      return;
    }
    setBusy('test');
    const spin = toast(`Probando ${ai.model}…`, { loading: true, sticky: true });
    const res = await testConnection(key, ai.model);
    spin.close();
    setBusy('');
    if (res.ok) {
      toast(`Conexión correcta (${(res.ms / 1000).toFixed(1)}s) · ${ai.model}`, {
        kind: 'ok',
        ms: 4000,
      });
      return;
    }
    setConnErr({ auth: res.kind === 'auth', detail: res.detail });
  };

  /* «Cargar modelos» ya no existe: la app solo soporta los modelos de
     `AI_MODELS`, así que no hay nada remoto que cargar. */

  /* Lo que se manda de verdad: el guardado o, vacío, el de fábrica. */
  const activePrompt = (): string => (ai.systemPrompt ?? '').trim() || DEFAULT_SYSTEM;

  const copyPrompt = async (): Promise<void> => {
    const ok = await copyText(activePrompt());
    toast(ok ? 'Prompt copiado al portapapeles' : 'No se pudo copiar el prompt', {
      kind: ok ? 'ok' : 'err',
      ms: ok ? 3000 : 6000,
    });
  };

  const restorePrompt = (): void => {
    if ((ai.systemPrompt ?? '') === '') {
      toast('Ya estaba el prompt por defecto de Pulso', { kind: 'warn' });
      return;
    }
    setSettingsPath('ai.systemPrompt', '');
    toast('Prompt por defecto de Pulso restaurado', { kind: 'ok' });
  };

  return (
    <>
      <div class="card">
        <div class="between mb-s">
          <div class="h3 help-h3">
            <Icon name="key" /> API key de Gemini
            <HelpBtn id="coach.apiKey" title="API key de Gemini" />
          </div>
          <span class={`badge ${key ? 'ok' : 'warn'}`}>{key ? 'configurada' : 'falta'}</span>
        </div>
        <div class="row" style="gap:8px">
          <input
            class="input"
            type={showKey ? 'text' : 'password'}
            value={key}
            placeholder={key ? masked : 'AIza…'}
            aria-label="API key de Gemini"
            autocomplete="off"
            spellcheck={false}
            onChange={(e) => setSettingsPath('ai.apiKey', e.currentTarget.value)}
          />
          <button
            type="button"
            class="icon-btn"
            title="Mostrar u ocultar"
            onClick={() => setShowKey(!showKey)}
          >
            <Icon name={showKey ? 'eye-off' : 'eye'} />
          </button>
        </div>
        <div class="row mt-s" style="gap:8px;flex-wrap:wrap">
          <button
            type="button"
            class="btn sm"
            disabled={busy !== ''}
            onClick={() => void runTest()}
          >
            <Icon name="zap" />
            {busy === 'test' ? 'Probando…' : 'Probar conexión'}
          </button>
          <a
            class="btn sm quiet"
            href="https://aistudio.google.com/apikey"
            target="_blank"
            rel="noopener"
          >
            Obtener key
          </a>
        </div>
        <p class="sub mt-s" role="status">
          {key
            ? 'Estado: API key guardada; prueba la conexión para confirmarla.'
            : 'Estado: sin API key. Las sugerencias locales y el plan semanal siguen disponibles.'}
        </p>
        <p class="sub mt-s">
          La key se guarda solo en el almacenamiento local de este navegador y se envía directamente
          a Google (<i>generativelanguage.googleapis.com</i>).
        </p>
      </div>
      <section class="card mt">
        <h3 class="h3">Datos que compartes con Gemini</h3>
        <p class="sub">Solo al pedirle ayuda. Se envían tu mensaje, objetivo, biblioteca, material y rutinas. Los controles se guardan por perfil.</p>
        <SwitchRow label="Historial deportivo y conversación" hint="Sesiones, calendario, tendencias y mensajes anteriores. Siempre se envía lo que escribas o elijas para la consulta actual." value={ai.shareTrainingHistory !== false} onChange={(v) => setSettingsPath('ai.shareTrainingHistory', v)} />
        <SwitchRow label="Memoria del Coach" hint="Preferencias y aprendizajes que has guardado." value={ai.shareMemory !== false} onChange={(v) => setSettingsPath('ai.shareMemory', v)} />
      </section>
      <details class="card mt settings-advanced">
        <summary>Avanzado</summary>
        <p class="sub">Modelo, razonamiento, límites de respuesta e instrucciones personalizadas.</p>
        <div class="card flush mt">
          <SelectRow
            inline
            label="Modelo"
            help="opt.model"
            value={ai.model}
            options={models.map((m) => ({
              value: m.id,
              label: m.label,
            }))}
            onChange={(v) => setSettingsPath('ai.model', v)}
          />
          <SelectRow
            inline
            label="Nivel de pensamiento (thinkingLevel)"
            help="opt.thinkingLevel"
            value={ai.thinkingLevel}
            options={THINKING_LEVELS.map((t) => ({
              value: t.key,
              label: `${t.label} — ${t.hint ?? ''}`,
            }))}
            onChange={(v) => setSettingsPath('ai.thinkingLevel', v)}
          />
          <SwitchRow
            label="Mostrar razonamiento del modelo"
            hint="includeThoughts: muestra el resumen interno de Gemini"
            help="opt.includeThoughts"
            value={ai.includeThoughts}
            onChange={(v) => setSettingsPath('ai.includeThoughts', v)}
          />
          <NumRow
            label="Máximo de tokens de salida"
            hint="Súbelo si las rutinas se cortan"
            help="opt.maxTokens"
            value={ai.maxTokens}
            step={512}
            min={512}
            max={65536}
            onChange={(v) => setSettingsPath('ai.maxTokens', v)}
          />
          <NumRow
            label="Espera máxima de respuesta"
            hint="0 = automática según el nivel de pensamiento (60/120/240/300 s)"
            help="opt.timeoutSec"
            value={Number(ai.timeoutSec) || 0}
            step={30}
            min={0}
            max={600}
            suffix="s"
            onChange={(v) => setSettingsPath('ai.timeoutSec', v)}
          />
        </div>
        <div class="card mt">
          <div class="help-field">
            <label class="field">
              <span class="label">Instrucciones del sistema (systemInstruction)</span>
              <textarea
                class="input"
                style="min-height:150px"
                placeholder="Vacío = usa el prompt por defecto de Pulso"
                aria-label="Instrucciones del sistema"
                value={ai.systemPrompt ?? ''}
                onChange={(e) => setSettingsPath('ai.systemPrompt', e.currentTarget.value)}
              />
            </label>
            <HelpBtn id="opt.systemPrompt" title="Instrucciones del sistema" />
          </div>
          <div class="row mt-s" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="btn sm" onClick={() => setShowPrompt(true)}>
              <Icon name="eye" />
              Ver prompt activo
            </button>
            <button type="button" class="btn sm ghost" onClick={() => void copyPrompt()}>
              <Icon name="copy" />
              Copiar prompt
            </button>
            <button type="button" class="btn sm ghost" onClick={restorePrompt}>
              <Icon name="refresh" />
              Restaurar por defecto
            </button>
          </div>
          <p class="sub mt-s">
            Se guarda al perder el foco. Vacío = se usa el de fábrica, y ahí no se escribe nunca desde
            Ajustes: lo resuelve el cliente al generar la petición.
          </p>
        </div>
        <InfoCard>
          El coach recibe tu perfil, equipamiento, inventario, ejercicios permitidos e historial
          reciente en cada petición. Aquí solo se configuran los ajustes:{' '}
          <b>el cliente de Gemini llega con el bloque del Coach</b> (pestaña Coach, plan semanal y
          análisis).
        </InfoCard>
      </details>
      {connErr ? (
        <ConnErrModal
          auth={connErr.auth}
          detail={connErr.detail}
          onClose={() => setConnErr(null)}
        />
      ) : null}
      {showPrompt ? (
        <PromptModal value={ai.systemPrompt ?? ''} onClose={() => setShowPrompt(false)} />
      ) : null}
    </>
  );
}

/**
 * Modal de fallo de «Probar conexión»: con la key mala usa el título
 * (`errAuth`) y siempre muestra el detalle crudo de `fetch`.
 */
function ConnErrModal({
  auth,
  detail,
  onClose,
}: {
  auth: boolean;
  detail: string;
  onClose: () => void;
}) {
  return (
    <Modal
      title={auth ? 'API key no válida' : 'No se pudo probar la conexión'}
      sub="El modelo no ha respondido"
      onClose={onClose}
      foot={
        <button type="button" class="btn primary" onClick={onClose}>
          Entendido
        </button>
      }
    >
      <div class="card tight" style="border-color:var(--danger)">
        <div class="tiny danger" style="white-space:pre-wrap">
          {detail}
        </div>
      </div>
      <div class="tiny muted mt-s">
        Comprueba que la key es válida y del proyecto correcto, que el modelo existe para tu cuenta
        y que hay conexión a internet. La API de Gemini no necesita CORS especial: puedes usarla
        abriendo el archivo en local.
      </div>
    </Modal>
  );
}

/**
 * Modal «Ver prompt activo»: abre con lo que se manda de verdad
 * (`systemPrompt.trim() || DEFAULT_SYSTEM`) y es editable; al perder el foco ya
 * ha quedado guardado, igual que el textarea de la tarjeta.
 */
function PromptModal({ value, onClose }: { value: string; onClose: () => void }) {
  const [text, setText] = useState(() => value.trim() || DEFAULT_SYSTEM);

  const apply = (next: string): void => {
    setText(next);
    setSettingsPath('ai.systemPrompt', next);
  };

  const copy = async (): Promise<void> => {
    const ok = await copyText(text);
    toast(ok ? 'Prompt copiado al portapapeles' : 'No se pudo copiar el prompt', {
      kind: ok ? 'ok' : 'err',
      ms: ok ? 3000 : 6000,
    });
  };

  return (
    <Modal
      title="Instrucciones del sistema"
      sub="systemInstruction que recibe Gemini"
      onClose={onClose}
      foot={
        <>
          <button type="button" class="btn ghost" onClick={onClose}>
            Cerrar
          </button>
          <button type="button" class="btn primary" onClick={() => void copy()}>
            <Icon name="copy" />
            Copiar
          </button>
        </>
      }
    >
      <textarea
        class="input"
        style="min-height:240px"
        aria-label="Instrucciones del sistema"
        value={text}
        onChange={(e) => apply(e.currentTarget.value)}
      />
      <div class="tiny muted mt-s">
        Dejarlo vacío = vuelve al prompt por defecto de Pulso en la siguiente petición.
      </div>
    </Modal>
  );
}

/* ---------- datos ---------- */

/** Cuánto trae un array importado (`routines` es `unknown` en el estado). */
function countOf(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

function SecDatos() {
  const [msg, setMsg] = useState('');
  const [howto, setHowto] = useState(false);
  const [includeKey, setIncludeKey] = useState(false);
  /* lee el signal: si el navegador emite `beforeinstallprompt` con Ajustes ya
     abierto, la fila se actualiza sola (espec. hueco 3) */
  const disponible = installable.value;
  const instalada = installed();
  const sess = sessions.value.length;
  const kb = Math.round(storageBytes() / 1024);
  return (
    <>
      <div class="grid c2">
        <Kpi
          label="Sesiones"
          value={sess}
          delta="guardadas"
        />
        <Kpi
          label="Almacenamiento"
          value={fmtN(kb)}
          unit="KB"
          delta={`localStorage · ${storageAvailable ? 'disponible' : 'solo memoria'}`}
        />
      </div>
      {storageAvailable ? null : (
        <div class="card tight mt" style="border-color:var(--warn)">
          <div class="tiny warn">
            Tu navegador está bloqueando localStorage. Los datos no persisten al cerrar: sirve la
            carpeta con <b>npm run dev</b> para guardarlos.
          </div>
        </div>
      )}
      {msg ? (
        <div class="card tight mt">
          <div class="tiny">{msg}</div>
        </div>
      ) : null}
      <div class="card flush mt">
        <SyncCard />
        <ListButton
          icon="download"
          title={instalada ? 'Instalada como aplicación' : 'Instalar como aplicación'}
          sub={
            instalada
              ? 'Funciona sin conexión y avisa con el móvil bloqueado'
              : disponible
                ? 'PWA: a pantalla completa, sin conexión y con notificaciones'
                : 'PWA · sin instalación automática, te enseñamos cómo añadirla'
          }
          onClick={() => {
            /* ya instalada ⇒ aviso y nada más (antes no volvía a preguntar) */
            if (installed()) {
              toast('Ya la estás usando como app instalada', { kind: 'ok' });
              return;
            }
            /* sin `beforeinstallprompt` (Firefox/Safari, o en dev) `install()`
               devuelve false y se enseñan las instrucciones manuales */
            void install().then((accepted) => {
              if (!accepted) setHowto(true);
            });
          }}
        />
        <ListButton
          icon="download"
          title="Exportar copia de seguridad"
          sub="JSON con ajustes, equipo, rutinas, sesiones y calendario"
          help="opt.export"
          onClick={() => {
            /* mismo prefijo que antes (`pulso-backup-<fecha>.json`) */
            downloadJSON(exportState({ includeApiKey: includeKey }), 'pulso-backup');
            setMsg(
              includeKey
                ? 'Copia descargada, incluida la API key del coach.'
                : 'Copia descargada (sin la API key del coach).',
            );
          }}
        />
        <SwitchRow
          label="Incluir la API key en la copia"
          hint="Solo si la copia va a quedar en un sitio seguro: el archivo llevará tu clave de Gemini."
          value={includeKey}
          onChange={setIncludeKey}
        />
        {profiles.value.length > 1 ? (
          <ListButton
            icon="download"
            title="Exportar todos los perfiles"
            sub={`Un archivo con los ${profiles.value.length} perfiles y sus datos`}
            onClick={() => {
              downloadJSON(exportAllProfiles({ includeApiKey: includeKey }), 'pulso-perfiles');
              setMsg(
                includeKey
                  ? 'Copia de todos los perfiles descargada, incluida la API key.'
                  : 'Copia de todos los perfiles descargada (sin la API key).',
              );
            }}
          />
        ) : null}
        <ListButton
          icon="upload"
          title="Importar copia"
          sub="Reemplaza el perfil actual (o todos si el archivo es de perfiles)"
          onClick={() => {
            void pickTextFile().then((text) => {
              if (text === null) return;
              let raw: unknown;
              try {
                raw = JSON.parse(text);
              } catch {
                setMsg('No se pudo leer el archivo (¿JSON válido?).');
                return;
              }
              if (isProfilesBackup(raw)) {
                const preview = profilesBackupPreview(raw.profiles);
                if (!preview) {
                  setMsg('La copia incluye perfiles inválidos. No se ha importado nada.');
                  return;
                }
                const count = raw.profiles.length;
                if (!window.confirm(
                  `Se reemplazarán los perfiles actuales por los ${count} del archivo.\n\n${backupPreviewText(preview)}`,
                )) return;
                try {
                  const imported = importProfilesBackup(raw);
                  setMsg(`Importados ${imported} perfiles. Recargando…`);
                  setTimeout(() => location.reload(), 600);
                } catch (err) {
                  setMsg(err instanceof Error ? err.message : 'No se pudieron importar los perfiles.');
                }
                return;
              }
              const preview = individualBackupPreview(raw);
              if (!preview) {
                setMsg('Ese archivo no parece una copia de Pulso.');
                return;
              }
              if (!window.confirm(
                `Se reemplazarán todos los datos del perfil actual por los del archivo.\n\n${backupPreviewText(preview)}`,
              )) return;
              try {
                const next = importState(raw);
                setMsg(
                  `Importadas ${countOf(next.sessions)} sesiones y ${countOf(next.routines)} rutinas.`,
                );
              } catch (err) {
                setMsg(err instanceof Error ? err.message : 'No se pudo guardar la copia en este dispositivo.');
              }
            });
          }}
        />
        <ListButton
          icon="alert"
          title="Borrar todo"
          danger
          sub="Borra los datos de este perfil"
          help="opt.wipe"
          onClick={() => {
            if (
              !window.confirm(
                'Se van a borrar los datos del perfil actual (los demás perfiles se conservan). ¿Seguro? Exporta una copia antes si quieres conservarlos.',
              )
            ) {
              return;
            }
            resetAll();
            setMsg('Datos borrados.');
          }}
        />
      </div>
      <InfoCard>
        <b>Acerca de</b> · Pulso, app de entrenamiento sin dependencias externas: datos 100 %
        locales, sin cuentas ni servidores propios · Coach AI opcional con tu propia API key de
        Gemini. Todos los perfiles comparten el mismo formato de datos. Versión {APP_VERSION}.
      </InfoCard>

      {/* Instrucciones manuales: cuando `install()` no ha podido (navegador sin
          `beforeinstallprompt`, o abierto con doble clic). Texto de instalación
          (`app.js:327-333`), con el matiz del service worker según `hasSW()`. */}
      {howto ? (
        <Modal
          title="Instalar Pulso"
          sub="Añádela a la pantalla de inicio"
          onClose={() => setHowto(false)}
          foot={
            <button type="button" class="btn ghost" onClick={() => setHowto(false)}>
              Cerrar
            </button>
          }
        >
          <div class="col" style="gap:10px">
            <div class="card tight">
              <div class="h3">iPhone / iPad (Safari)</div>
              <div class="tiny muted">
                Compartir → «Añadir a pantalla de inicio». En iOS es obligatorio para recibir las
                notificaciones del timer (16.4+).
              </div>
            </div>
            <div class="card tight">
              <div class="h3">Android (Chrome)</div>
              <div class="tiny muted">
                Menú → «Instalar aplicación» o «Añadir a pantalla de inicio».
              </div>
            </div>
            <div class="card tight">
              <div class="h3">Escritorio</div>
              <div class="tiny muted">
                El icono de instalar de la barra de direcciones (Chrome/Edge).
              </div>
            </div>
            <div class="tiny muted">
              {hasSW()
                ? 'Con la app instalada funciona sin conexión y el timer avisa con el móvil bloqueado.'
                : 'Sirviendo la carpeta por http:// funciona sin conexión; abriendo el archivo con doble clic no hay service worker ni notificaciones.'}
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/* ========================================================================== */

function SettingsLinks({ items }: { items: typeof categories }) {
  return (
    <div class="settings-links">
      {items.map(({ key, label, hint, icon }) => (
        <button key={key} type="button" onClick={() => go('ajustes', key)}>
          <span class="settings-symbol"><Icon name={icon} /></span>
          <span>{label}<small>{hint}</small></span>
          <Icon name="chev-r" />
        </button>
      ))}
    </div>
  );
}

function SettingsIndex() {
  const name = activeProfile.value?.name || settings.value.name || 'Mi perfil';
  const count = sessions.value.length;
  return (
    <>
      <div class="settings-links">
        <button class="settings-profile" type="button" onClick={() => go('ajustes', 'perfil')}>
          <span class="settings-symbol" aria-hidden="true">{profileInitial(name)}</span>
          <span>{name}<small>Mi perfil · {count} {count === 1 ? 'sesión' : 'sesiones'}</small></span>
          <Icon name="chev-r" />
        </button>
      </div>
      <SettingsLinks items={categories} />
    </>
  );
}

export function SettingsView({ sub }: { sub: string | null }) {
  const section = sections.find((item) => item.key === sub);
  const View = section?.view ?? SettingsIndex;
  const nested = material.some((item) => item.key === sub);
  useLayoutEffect(() => window.scrollTo(0, 0), [sub]);
  return (
    <>
      {section && (
        <button class="settings-back" type="button" onClick={() => go('ajustes', nested ? 'equipo' : null)}>
          <Icon name="chev-l" /> {nested ? 'Material y equipamiento' : 'Ajustes'}
        </button>
      )}
      <div class="settings-heading">
        <h2>{section?.label ?? 'Ajustes'}</h2>
        <HelpBtn id="tab.ajustes" title="Ajustes" />
      </div>
      <View />
    </>
  );
}
