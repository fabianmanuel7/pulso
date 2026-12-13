/**
 * La calculadora de discos como tarjeta reutilizable.
 *
 * Estaba dentro de `App.tsx` (v2 solo la enseñaba en la pestaña Entrenar); la
 * pestaña Hoy la muestra también, así que sale a su propio módulo. El `TOOL_MODE_KEY`
 * recuerda el modo por herramienta (barra/mancuerna…) igual que, donde
 * cada sitio donde vivía la calculadora tenía su llave.
 */
import { useState } from 'preact/hooks';

import { fmtN } from '@/domain/format';
import type { PlateModeKey } from '@/domain/types';
import { HelpBtn } from '@/ui/HelpModal';
import { Plates } from '@/ui/Plates';
import { rememberPlateMode, settings, TOOL_MODE_KEY } from '@/state/store';

export function PlatesCard() {
  const s = settings.value;
  const [applied, setApplied] = useState<string | null>(null);
  const mode = s.plateModes[TOOL_MODE_KEY] ?? 'db2';
  return (
    <section class="card">
      <div class="row between mb-s">
        <div class="row" style="gap:4px">
          <b>Calculadora de discos</b>
          <HelpBtn id="opt.plates" title="Discos disponibles" />
        </div>
        <span class="tiny muted">usa tus ajustes reales</span>
      </div>
      <Plates
        plates={s.plates}
        bars={s.bars}
        unit={s.units}
        initialMode={mode}
        onModeChange={(m: PlateModeKey) => rememberPlateMode(TOOL_MODE_KEY, m)}
        onUse={(kg) => setApplied(`${fmtN(kg, 2)} ${s.units}`)}
      />
      {applied ? (
        <div class="tiny ok mt-s">
          Última referencia · {applied}
        </div>
      ) : null}
    </section>
  );
}
