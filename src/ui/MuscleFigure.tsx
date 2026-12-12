import '../styles/muscle-figure.css';

// Cada trazado describe un lado del cuerpo, centrado en x = 0.
const common = {
  cuello: 'M1 26 L7 23 L8 32 L14 36 L1 38Z',
  hombros: 'M21 37 Q35 36 36 55 L31 57 Q27 45 21 42Z',
  antebrazo: 'M34 80 Q43 75 43 84 L49 110 L44 112 Q34 95 34 80Z',
};
const front = {
  ...common,
  pecho: 'M1 41 Q18 35 25 45 L29 55 Q14 64 1 58Z',
  biceps: 'M30 55 Q39 52 40 74 L34 79 Q28 72 30 55Z',
  serrato: 'M15 63 L25 59 L22 72 L14 76Z',
  core: 'M1 62 L12 64 L11 99 L1 108Z',
  oblicuos: 'M14 78 L22 74 L25 101 L14 96Z',
  aductores: 'M2 111 L14 101 L8 142 Q3 128 2 111Z',
  cuadriceps: 'M16 101 L25 105 Q31 122 21 155 L11 151 Q9 134 16 101Z',
};
const back = {
  ...common,
  trapecio: 'M1 32 L20 39 L12 50 L1 62Z',
  espalda: 'M2 64 L21 42 L28 57 Q23 78 17 85 L2 76Z',
  triceps: 'M29 54 L36 56 Q42 66 39 76 L34 79 Q28 71 29 54Z',
  lumbares: 'M1 79 L18 88 L21 98 L1 101Z',
  gluteos: 'M1 104 Q25 91 26 115 Q18 127 1 118Z',
  femoral: 'M5 122 Q17 128 26 119 L21 155 L10 152Z',
  gemelos: 'M10 160 L21 159 Q26 175 16 197 L11 193 Q5 177 10 160Z',
};

const outline =
  'M0 25 L7 23 L8 31 L25 36 Q37 38 37 55 L42 76 Q46 81 46 90 L51 109 L55 117 L52 126 L46 122 L43 112 Q33 97 31 80 L25 66 L22 83 L27 105 Q32 127 23 155 Q28 171 19 199 L19 207 L25 215 Q25 220 10 217 L8 208 L9 196 Q3 179 7 157 L0 118Z';

export function MuscleFigure({
  rows,
  selected,
  onSelect,
}: {
  rows: readonly {
    key: string;
    label: string;
    color: string;
    sets?: number;
    statusLabel?: string;
  }[];
  selected?: string;
  onSelect: (key: string) => void;
}) {
  // Los botones de la lista ofrecen las mismas acciones con teclado y lector.
  return (
    <svg class="muscle-figure" viewBox="0 0 280 244" aria-hidden="true">
      {[front, back].map((areas, index) => (
        <g key={index} transform={`translate(${index ? 209 : 71} 3)`}>
          <ellipse cx="0" cy="15" rx="11" ry="14" />
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              <path d={outline} />
              {Object.entries(areas).map(([key, d]) => {
                const group = rows.find((row) => row.key === key);
                return (
                  <path
                    key={key}
                    d={d}
                    class={group ? (selected === key ? 'trained is-selected' : 'trained') : 'idle'}
                    style={{
                      fill: group?.color,
                      opacity: group && !group.statusLabel && selected && selected !== key ? 0.58 : 1,
                    }}
                    onClick={group ? () => onSelect(key) : undefined}
                  >
                    <title>
                      {group
                        ? `${group.label} · ${group.statusLabel ?? group.sets + ' series'}`
                        : ''}
                    </title>
                  </path>
                );
              })}
            </g>
          ))}
          <text y="236" text-anchor="middle">
            {index ? 'Espalda' : 'Frente'}
          </text>
        </g>
      ))}
    </svg>
  );
}
