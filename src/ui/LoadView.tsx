import { useId } from 'preact/hooks';
import type { PlateGroup } from '@/domain/plates';

const colors = {
  disc: ['#75757b', '#37373c', '#212124', '#0c0c0e', '#333337'],
  red: ['#ff7663', '#da3023', '#921307', '#470605'],
  steel: ['#57585e', '#fafafa', '#7e8188', '#353639', '#bababa'],
  rubber: ['#46464a', '#121214', '#060606', '#27272a'],
};

interface Props {
  pair: boolean;
  bar: boolean;
  connected: boolean;
  iron: boolean;
  outer: PlateGroup[];
  inner: PlateGroup[];
}

export function LoadView({ pair, bar, connected, iron, outer, inner }: Props) {
  const id = useId();
  const rect = (x: number, w: number, h: number, r: number, color: string, stroke = 'none') => (
    <rect
      x={x}
      y={-h / 2}
      width={w}
      height={h}
      rx={r}
      fill={color.startsWith('#') ? color : `url(#${id}-${color})`}
      stroke={stroke}
      stroke-width=".7"
    />
  );
  const metal = iron || (bar && !connected) ? 'steel' : 'rubber';
  const grip = bar ? 36 : 44;
  const start = connected ? 53 : bar ? 76 : 0;
  const gripWidth = bar && !connected ? 0 : grip;
  const space = (bar ? 143 : 118) - start - gripWidth;
  const width = Math.min(bar ? 15 : 18, space / Math.max(1, inner.length + outer.length));
  const handle = start + inner.length * width;
  const edge = handle + gripWidth;
  const end = edge + outer.length * width;
  const stack = (list: PlateGroup[], x: number) =>
    list.map((p, i) => {
      const h = (bar ? 60 : 42) + Math.min(25, 8 * p.kg);
      return (
        <g key={i} transform={`translate(${x + i * width} 0)`}>
          {rect(0, width, h, Math.min(4, width / 3), 'disc', '#080808')}
          {rect(
            width * 0.1,
            Math.min(width * 0.15, 1),
            h - 8,
            1,
            p.srcUnit === 'lb' ? '#a4a4ac' : '#525256',
          )}
        </g>
      );
    });
  return (
    <svg
      class={bar ? 'pc-drawing pc-bar' : 'pc-drawing'}
      role="img"
      aria-label={
        connected
          ? 'Barra con conector'
          : bar
            ? 'Barra'
            : pair
              ? 'Dos mancuernas iguales'
              : iron
                ? 'Mancuerna de hierro'
                : 'Mancuerna del kit'
      }
      viewBox="0 0 320 158"
    >
      <defs>
        {Object.entries(colors).map(([name, stops]) => (
          <linearGradient key={name} id={id + '-' + name} x2="0" y2="1">
            {stops.map((color, i) => (
              <stop key={i} offset={i / (stops.length - 1)} stop-color={color} />
            ))}
          </linearGradient>
        ))}
      </defs>
      {(pair ? [41, 117] : [79]).map((y) => (
        <g key={y} transform={`translate(160 ${y}) scale(${bar ? 1 : pair ? 0.94 : 1.15})`}>
          {rect(-end - 16, 2 * end + 32, 11, 3, metal)}
          {connected && rect(-start, start * 2, 24, 5, 'rubber')}
          {connected && Array.from({ length: 13 }, (_, i) => rect(-48 + i * 8, 2, 23, 1, 'red'))}
          {[-1, 1].map((side) => (
            <g key={side} transform={`scale(${side} 1)`}>
              {stack(inner, start)}
              {(!bar || connected) && (
                <>
                  {rect(handle, grip, 18, 2, connected ? 'rubber' : iron ? 'steel' : 'red')}
                  {Array.from({ length: 8 }, (_, i) =>
                    rect(
                      handle + 2 + i * 4,
                      1,
                      17,
                      0,
                      connected ? 'red' : iron ? '#86868a' : '#a61912',
                    ),
                  )}
                </>
              )}
              {rect(edge - 5, 5, 23, 2, metal)}
              {stack(outer, edge)}
              {rect(end, 7, 24, 2, metal === 'steel' ? 'steel' : 'red')}
              {[9, 11, 13, 15].map((t) => rect(end + t, 1, 12, 0, '#626268'))}
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}
