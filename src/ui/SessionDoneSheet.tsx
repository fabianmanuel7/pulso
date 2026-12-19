/**
 * Hoja de fin de sesión: lo que se ve JUSTO después de pulsar «Finalizar».
 *
 * Por qué existe: antes el único acuse era una línea `tiny` dentro de
 * `SessionCard`, y esa tarjeta se desmonta al terminar cuando cierras desde Hoy
 * (`App.tsx` → `sessionDockMode`), así que la confirmación desaparecía con ella.
 * Peor aún: el texto solo decía el volumen, no DEMOSTRABA nada. Aquí se enseña
 * lo guardado y lo que ha mejorado, que es lo que el usuario quiere comprobar.
 *
 * Reglas que no conviene romper:
 *
 * - **No la cierra el tiempo**: permanece hasta que el usuario elige una acción.
 * - **Todo sale del resumen ya calculado** (`sessionDoneSummary`): aquí solo se
 *   formatea. Si no hay sesión anterior o no hay récords, esas filas NO se
 *   pintan; nada de «+0 kg» ni de huecos vacíos.
 * - Vive en la pila de modales (`ui/Modal.tsx`), no en un diálogo propio.
 */
import { isTimedEntry } from '@/domain/analytics';
import { useState } from 'preact/hooks';

import { fmtDur, fmtN, fmtVol } from '@/domain/format';
import { label as dateLabel, nowTs } from '@/domain/dates';
import { fromKg, unitLabel } from '@/domain/units';
import { resolveExercise } from '@/domain/data';
import type { Session } from '@/domain/types';
import { exercises, patchSettings, settings } from '@/state/store';
import { setSavedAdaptiveFeedback } from '@/state/session';
import { activeProfileId } from '@/state/profiles';
import { addChat, promptHistory } from '@/state/chat';
import { hasApiKey, runCoachTask } from '@/state/coach';
import { applyMemoryEntries } from '@/features/coach/memory';
import { go } from '@/app/router';
import { toast } from '@/ui/toast';

import { Icon } from './Icon';
import { Kpi } from './kit';
import { Modal } from './Modal';
import type { SessionDoneSummary } from './session-done-helpers';

import '../styles/progreso.css';
import '../styles/achievements.css';

/** Texto del delta: «+1,2k kg vs. el 22 sep». Sin anterior no se pinta. */
function deltaText(summary: SessionDoneSummary): string | null {
  if (summary.delta === null || summary.previousDate === null) return null;
  const sign = summary.delta > 0 ? '+' : summary.delta < 0 ? '−' : '';
  const abs = Math.abs(summary.delta);
  return `${sign}${fmtVol(fromKg(abs, settings.value.units))} ${unitLabel(settings.value.units)} vs. el ${dateLabel(summary.previousDate, 'short')}`;
}

export interface SessionDoneSheetProps {
  summary: SessionDoneSummary;
  onClose: () => void;
  /** «Ver en Progreso» */
  onProgress: () => void;
  /** «Ver el día» en el calendario */
  onCalendar: () => void;
  /** «Repetir esta sesión» (opcional: solo si la vista puede) */
  onRepeat?: (session: Session) => boolean;
}

export function SessionDoneSheet({
  summary,
  onClose,
  onProgress,
  onCalendar,
  onRepeat,
}: SessionDoneSheetProps) {
  const { session, records } = summary;
  const [ownerProfileId] = useState(() => activeProfileId.value);
  const delta = deltaText(summary);
  const { week, weekCompleted: weekComplete, unlocked } = summary;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [feedbacks, setFeedbacks] = useState<Record<number, 'time' | 'difficulty' | null>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisSaved, setAnalysisSaved] = useState(false);
  const [memoryProposal, setMemoryProposal] = useState<{ profileId: string; entries: string[] } | null>(null);
  const incomplete = session.entries
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry }) =>
        entry.adaptation?.recommended.sets.length &&
        entry.sets.length > 0 &&
        entry.sets.length < entry.adaptation.recommended.sets.length,
    );

  async function analyzeFinishedSession(): Promise<void> {
    if (analyzing) return;
    if (settings.value.ai.shareTrainingHistory === false) {
      onClose();
      go('ajustes', 'coach');
      return;
    }
    if (activeProfileId.value !== ownerProfileId) {
      toast('Cambió el perfil. Vuelve a abrir esta sesión desde su perfil para analizarla.', { kind: 'warn' });
      return;
    }
    if (!hasApiKey()) {
      onClose();
      go('ajustes', 'coach');
      return;
    }
    const profileId = ownerProfileId;
    const userText = `Analiza la sesión que acabo de terminar, «${session.name}» del ${dateLabel(session.date, 'long')}. Revisa los ejercicios, series, duración, esfuerzo y comparación disponibles. Resume lo que muestran los datos y dame una recomendación concreta para la próxima sesión. No inventes causas ni datos.`;
    const timestamp = nowTs();
    const history = promptHistory();
    setAnalyzing(true);
    addChat({ role: 'user', text: userText, ts: timestamp });
    try {
      const out = await runCoachTask('analyze', { userText, history });
      if (activeProfileId.value !== profileId) return;
      addChat({
        role: 'model',
        task: 'analyze',
        origin: out.origin,
        text: out.text || '(respuesta vacía)',
        ts: nowTs(),
        notes: `${out.origin === 'model' ? `Coach IA · ${settings.value.ai.model}` : 'Sin IA'} · ${(out.ms / 1000).toFixed(1)} s${out.usage ? ` · ${out.usage.total} tokens` : ''}`,
        ...(out.thoughts ? { thoughts: out.thoughts } : {}),
        ...(out.consulted.length ? { consulted: out.consulted } : {}),
      });
      setAnalysisSaved(true);
      if (out.memoryProposed?.length) setMemoryProposal({ profileId, entries: out.memoryProposed });
    } catch (error) {
      if (activeProfileId.value === profileId) {
        addChat({ role: 'sys', text: error instanceof Error ? error.message : 'No pude completar el análisis.', ts: nowTs() });
      }
    } finally {
      setAnalyzing(false);
    }
  }

  return (
    <Modal
      title="Sesión guardada"
      sub={session.name}
      onClose={onClose}
      foot={
        <>
          <button
            type="button"
            class="btn"
            onClick={() => {
              onClose();
              onProgress();
            }}
          >
            Ver progreso
          </button>
          <button type="button" class="btn primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      {unlocked.length > 0 ? (
        <div class="achievement-celebration" role="status">
          <span class="achievement-medal"><Icon name={unlocked[0].icon} /></span>
          <div>
            <div class="tiny">{unlocked.length === 1 ? 'Logro desbloqueado' : 'Logros desbloqueados'}</div>
            <strong>{unlocked.map((badge) => badge.title).join(' · ')}</strong>
          </div>
        </div>
      ) : null}
      <div class="grid c2">
        <Kpi
          label="Series"
          value={fmtN(summary.sets, 0)}
          delta={`${summary.exercises} ejercicios`}
        />
        <Kpi
          label="Duración"
          value={fmtDur(summary.duration)}
          delta={week.paused ? 'racha en pausa' : week.current
            ? `racha de ${week.current} ${week.current === 1 ? 'semana' : 'semanas'}`
            : 'sesión completada'}
        />
      </div>

      {summary.volume > 0 ? (
        <div class="pg2-volume-total">
          <span>Volumen total</span>
          <strong>
            {fmtVol(fromKg(summary.volume, settings.value.units))} {unitLabel(settings.value.units)}
          </strong>
        </div>
      ) : null}
      {summary.comparableDate || weekComplete ? (
        <div class="pg2-done-highlights">
          {summary.comparableDate ? (
            <div class="pg2-done-compare">
              <span class="pg2-done-spark" aria-hidden="true">
                {(summary.comparableDelta ?? 0) > 0 ? '↗' : summary.comparableDelta ? '↘' : '→'}
              </span>
              <div>
                <strong>Frente a una sesión comparable</strong>
                <span>
                  {summary.comparableDelta === null
                    ? 'Sin volumen comparable'
                    : `${summary.comparableDelta > 0 ? '+' : summary.comparableDelta < 0 ? '−' : ''}${fmtVol(fromKg(Math.abs(summary.comparableDelta), settings.value.units))} ${unitLabel(settings.value.units)} de volumen`}{' '}
                  · {dateLabel(summary.comparableDate, 'short')}
                </span>
              </div>
            </div>
          ) : null}
          {weekComplete ? (
            <div class="pg2-done-week">
              <strong>Semana completada</strong>
              <span>
                Alcanzaste tu objetivo de {week.goal} {week.goal === 1 ? 'día' : 'días'} de entrenamiento.
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {incomplete.length ? (
        <div class="card tight mt">
          <div class="h3">¿Qué hizo que quedaran series pendientes?</div>
          <div class="tiny muted mt-s">
            Opcional. Solo se guarda la respuesta para este ejercicio.
          </div>
          <div class="col mt-s" style="gap:10px">
            {incomplete.map(({ entry, index }) => {
              const name =
                resolveExercise(exercises.value, entry.exId)?.name ?? entry.name ?? entry.exId;
              const selected =
                index in feedbacks ? feedbacks[index]! : (entry.adaptation?.feedback ?? null);
              const choose = (value: 'time' | 'difficulty' | null): void => {
                setFeedbacks((current) => ({ ...current, [index]: value }));
                setSavedAdaptiveFeedback(session.id, index, value);
              };
              return (
                <div key={`${entry.exId}-${index}`}>
                  <div class="tiny mb-s">
                    <strong>{name}</strong>
                  </div>
                  <div class="row wrap" style="gap:6px">
                    <button
                      type="button"
                      class={`btn sm ${selected === 'time' ? 'primary' : 'ghost'}`}
                      aria-pressed={selected === 'time'}
                      onClick={() => choose(selected === 'time' ? null : 'time')}
                    >
                      Falta de tiempo
                    </button>
                    <button
                      type="button"
                      class={`btn sm ${selected === 'difficulty' ? 'primary' : 'ghost'}`}
                      aria-pressed={selected === 'difficulty'}
                      onClick={() => choose(selected === 'difficulty' ? null : 'difficulty')}
                    >
                      Dificultad
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {records.length ? (
        <div class="card tight accent mt pg2-pr-celebration">
          <div class="row">
            <span class="ico accent">
              <Icon name="fire" />
            </span>
            <div class="grow">
              <div class="h3">
                {records.length} {records.length === 1 ? 'récord nuevo' : 'récords nuevos'}
              </div>
              <div class="tiny muted">
                {records
                  .map((record) => {
                    const ex = resolveExercise(exercises.value, record.exId);
                    return `${ex ? ex.name : record.exId} · ${fmtN(fromKg(record.weight, settings.value.units))} ${unitLabel(settings.value.units)} × ${fmtN(record.reps)}`;
                  })
                  .join(' · ')}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <button
        type="button"
        class="btn ghost mt"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((open) => !open)}
      >
        <Icon name={detailsOpen ? 'chev-u' : 'chev-d'} />
        {detailsOpen ? 'Ocultar detalle' : 'Ver detalle'}
      </button>

      {detailsOpen ? (
        <>
          <div class="grid c2 mt-s">
            <Kpi
              label="Volumen"
              value={fmtVol(fromKg(summary.volume, settings.value.units))}
              unit={unitLabel(settings.value.units)}
              delta={delta ?? undefined}
            />
            <Kpi
              label="RPE medio"
              value={session.rpe ? fmtN(session.rpe, 1) : '—'}
              delta={session.rpe ? 'esfuerzo percibido' : 'sin RPE'}
            />
          </div>
          <div class="card flush mt">
            <div class="list">
              {session.entries.map((entry, i) => {
                const ex = resolveExercise(exercises.value, entry.exId);
                const sets = Array.isArray(entry.sets) ? entry.sets : [];
                const text = sets
                  .map((set) => {
                    if (isTimedEntry(entry)) {
                      const load = set.weight ? `${fmtN(set.weight)} ${session.unit} × ` : '';
                      return `${load}${fmtN(set.reps)} s${set.rpe ? ` (RPE ${fmtN(set.rpe, 1)})` : ''}`;
                    }
                    const reps = fmtN(set.reps);
                    const load =
                      set.weight === null || set.weight === undefined
                        ? `×${reps}`
                        : `${fmtN(set.weight)}×${reps}`;
                    return `${load}${set.rpe ? ` (RPE ${fmtN(set.rpe, 1)})` : ''}`;
                  })
                  .join(' · ');
                return (
                  <div key={`${entry.exId}-${i}`} class="list-item">
                    <div class="li-main">
                      <div class="li-title">{ex ? ex.name : entry.name || entry.exId}</div>
                      <div class="li-sub num">{text || 'sin series'}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {session.notes ? (
            <div class="card tight mt">
              <div class="tiny muted">Nota</div>
              <div class="tiny">{session.notes}</div>
            </div>
          ) : null}
        </>
      ) : null}

      <div class="row wrap mt-s" aria-label="Otras acciones">
        {settings.value.ai.shareTrainingHistory === false ? (
          <button type="button" class="btn sm primary" onClick={() => { onClose(); go('ajustes', 'coach'); }}>
            Revisar permisos de Gemini
          </button>
        ) : (
          <button type="button" class="btn sm primary" disabled={analyzing} onClick={() => void analyzeFinishedSession()}>
            <Icon name="sparkles" />
            {analyzing ? 'Analizando…' : hasApiKey() ? 'Analizar con Gemini' : 'Configurar Gemini'}
          </button>
        )}
        {analysisSaved ? <button type="button" class="btn sm ghost" onClick={() => { onClose(); go('coach'); }}>Ver conversación</button> : null}
        <button
          type="button"
          class="btn sm ghost"
          onClick={() => {
            onClose();
            onCalendar();
          }}
        >
          Calendario
        </button>
        {onRepeat ? (
          <button
            type="button"
            class="btn sm ghost"
            onClick={() => {
              if (!onRepeat(session)) return;
              onClose();
            }}
          >
            Repetir
          </button>
        ) : null}
      </div>
      {settings.value.ai.shareTrainingHistory === false ? (
        <div class="tiny muted mt-s">El análisis requiere permiso para compartir el historial deportivo. No se enviará ningún dato de esta sesión mientras el permiso esté desactivado.</div>
      ) : null}
      {memoryProposal ? (
        <div class="card tight mt" role="group" aria-label="Confirmar memoria propuesta">
          <strong class="tiny">¿Guardar recuerdos propuestos?</strong>
          <div class="tiny muted mt-s">El análisis propuso estos datos para la memoria del perfil actual:</div>
          <div class="mt-s">{memoryProposal.entries.map((entry, i) => <div class="tiny" key={`${i}-${entry}`}>{entry}</div>)}</div>
          <div class="row wrap mt-s" style="gap:8px">
            <button type="button" class="btn sm primary" onClick={() => {
              if (activeProfileId.value !== memoryProposal.profileId) {
                setMemoryProposal(null);
                return;
              }
              const memory = applyMemoryEntries(settings.value.ai.memory ?? '', memoryProposal.entries.join('\n')).memory;
              patchSettings({ ai: { ...settings.value.ai, memory } });
              setMemoryProposal(null);
            }}>Guardar en este perfil</button>
            <button type="button" class="btn sm ghost" onClick={() => setMemoryProposal(null)}>Ahora no</button>
            <button type="button" class="btn sm ghost" onClick={() => { onClose(); go('coach'); }}>Ver conversación</button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
