import React from 'react';
import { DnaCompetencyDimension } from '../types/dna';

interface RadarChartProps {
  dimensions: DnaCompetencyDimension[];
  comparisonDimensions?: DnaCompetencyDimension[];
  primaryLabel: string;
  comparisonLabel?: string;
}

/** Lange Beschriftungen an Leerzeichen auf max. 2 Zeilen verteilen (nie abschneiden). */
function splitLabel(label: string): string[] {
  if (label.length <= 14 || !label.includes(' ')) return [label];
  const words = label.split(' ');
  let best = [label];
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const diff = Math.abs(a.length - b.length);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = [a, b];
    }
  }
  return best;
}

export const RadarChartSvg: React.FC<RadarChartProps> = ({
  dimensions,
  comparisonDimensions,
  primaryLabel,
  comparisonLabel,
}) => {
  const size = 380;
  const padX = 80; // seitlicher Rand, damit Achsenbeschriftungen nie abgeschnitten werden
  const center = size / 2;
  const radius = 106;
  const levels = [25, 50, 75, 100];
  const count = dimensions.length;

  const getCoordinates = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / count - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, value)) / 100) * radius;
    return {
      x: center + r * Math.cos(angle),
      y: center + r * Math.sin(angle),
      cos: Math.cos(angle),
      sin: Math.sin(angle),
    };
  };

  const buildPolygonPoints = (dims: DnaCompetencyDimension[]) => {
    return dims
      .map((d, i) => {
        const val = d.score !== null ? d.score : 0;
        const pt = getCoordinates(i, val);
        return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
      })
      .join(' ');
  };

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox={`${-padX} 0 ${size + 2 * padX} ${size}`}
        className="w-full max-w-[520px] h-auto select-none"
        role="img"
        aria-label={`DNA Kompetenz-Radar für ${primaryLabel}`}
      >
        {/* Polygonal calibration grid */}
        {levels.map((lvl) => {
          const pts = dimensions
            .map((_, idx) => {
              const p = getCoordinates(idx, lvl);
              return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={lvl}
              points={pts}
              fill="none"
              stroke="#1E293B"
              strokeWidth={lvl === 100 ? '1.25' : '0.75'}
              strokeDasharray={lvl === 50 ? '3 3' : undefined}
            />
          );
        })}

        {/* Radial axes */}
        {dimensions.map((d, idx) => {
          const outer = getCoordinates(idx, 100);
          const labelPos = getCoordinates(idx, 122);
          const anchor =
            labelPos.cos > 0.2 ? 'start' : labelPos.cos < -0.2 ? 'end' : 'middle';
          return (
            <g key={d.key}>
              <line
                x1={center}
                y1={center}
                x2={outer.x}
                y2={outer.y}
                stroke="#1E293B"
                strokeWidth="1"
              />
              <text
                x={labelPos.x}
                y={labelPos.y}
                textAnchor={anchor}
                dominantBaseline="middle"
                className="fill-slate-300 text-[9.5px] font-mono"
              >
                {splitLabel(d.label).map((line, li, all) => (
                  <tspan key={li} x={labelPos.x} dy={li === 0 ? `${-(all.length - 1) * 0.55}em` : '1.1em'}>
                    {line}
                  </tspan>
                ))}
              </text>
            </g>
          );
        })}

        {/* Optional comparison model polygon (Violet) */}
        {comparisonDimensions && (
          <g>
            <polygon
              points={buildPolygonPoints(comparisonDimensions)}
              fill="rgba(139, 92, 246, 0.16)"
              stroke="#8B5CF6"
              strokeWidth="1.75"
            />
            {comparisonDimensions.map((d, idx) => {
              if (d.score === null) return null;
              const pt = getCoordinates(idx, d.score);
              return (
                <circle
                  key={`comp-${d.key}`}
                  cx={pt.x}
                  cy={pt.y}
                  r="3"
                  fill="#8B5CF6"
                />
              );
            })}
          </g>
        )}

        {/* Primary model polygon (Laser Cyan) */}
        <polygon
          points={buildPolygonPoints(dimensions)}
          fill="rgba(6, 182, 212, 0.20)"
          stroke="#06B6D4"
          strokeWidth="2"
        />

        {/* Vertex nodes (only rendered for empirically tested dimensions!) */}
        {dimensions.map((d, idx) => {
          if (d.score === null) {
            const pt = getCoordinates(idx, 0);
            return (
              <circle
                key={d.key}
                cx={pt.x}
                cy={pt.y}
                r="2.5"
                fill="#475569"
              />
            );
          }
          const pt = getCoordinates(idx, d.score);
          return (
            <circle
              key={d.key}
              cx={pt.x}
              cy={pt.y}
              r="3.5"
              fill="#06B6D4"
              stroke="#07090E"
              strokeWidth="1"
            />
          );
        })}
      </svg>

      {/* Clean unboxed legend */}
      <div className="flex items-center gap-6 text-xs text-slate-400 font-mono mt-1">
        <span>
          <strong className="text-cyan-400">■</strong> {primaryLabel}
        </span>
        {comparisonLabel && (
          <span>
            <strong className="text-violet-400">■</strong> {comparisonLabel}
          </span>
        )}
        <span className="text-slate-500">· Nullpunkt = Nicht getestet</span>
      </div>
    </div>
  );
};
