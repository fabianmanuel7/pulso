import { useMemo } from 'preact/hooks';
import { today } from '@/domain/dates';
import { learningPatterns } from '@/features/coach/learning';
import { exercises, sessions, settings } from '@/state/store';

export function LearningPanel() {
  const history = sessions.value;
  const catalog = exercises.value;
  const date = today();
  const patterns = useMemo(
    () => learningPatterns(history, catalog, date),
    [history, catalog, date],
  );
  return (
    <details class="card tight">
      <summary>Lo que aprende el Coach</summary>
      <div class="tiny muted mt-s">
        Últimos 90 días de este perfil ·{' '}
        {settings.value.ai.shareTrainingHistory === false
          ? 'Solo en este dispositivo'
          : 'Se incluye en las consultas a Gemini'}
      </div>
      {patterns.length ? (
        <>
          {patterns.map(({ title, confidence, evidence }) => (
            <div class="mt-s" key={title}>
              <strong>{title}</strong>
              <div class="tiny muted">Confianza {confidence}</div>
              <div class="sub">{evidence}</div>
            </div>
          ))}
          <div class="tiny muted mt-s">
            La confianza depende de la cantidad de registros comparables. Estos patrones pueden
            cambiar y no explican la causa.
          </div>
        </>
      ) : (
        <div class="sub mt-s">
          Aún faltan registros comparables. Al guardar más sesiones, aquí verás patrones de
          progreso, descansos y cumplimiento del plan.
        </div>
      )}
    </details>
  );
}
