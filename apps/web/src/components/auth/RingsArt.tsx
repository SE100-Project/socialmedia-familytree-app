import { useLanguage, useT } from '../../lib/i18n';
import { getInitials } from '../../lib/text';

export interface RingsArtProps {
  level: 2 | 3 | 4 | 5;
}

const CX = 280;
const CY = 730;

function arcPath(radius: number, startDeg: number, endDeg: number): string {
  const startRad = (startDeg * Math.PI) / 180;
  const endRad = (endDeg * Math.PI) / 180;
  const x1 = CX + radius * Math.cos(startRad);
  const y1 = CY + radius * Math.sin(startRad);
  const x2 = CX + radius * Math.cos(endRad);
  const y2 = CY + radius * Math.sin(endRad);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${radius} ${radius} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

const RINGS: ReadonlyArray<{
  id: number;
  radius: number;
  dimRadius?: number;
  startDeg: number;
  endDeg: number;
  stroke: string;
  minLevel: 2 | 3 | 4 | 5;
}> = [
  {
    id: 2,
    radius: 140,
    startDeg: -120,
    endDeg: 212,
    stroke: 'var(--bg-chrome-raised)',
    minLevel: 2,
  },
  {
    id: 3,
    radius: 235,
    dimRadius: 242.5,
    startDeg: -92,
    endDeg: 241,
    stroke: 'var(--brand-fill)',
    minLevel: 3,
  },
  {
    id: 4,
    radius: 330,
    dimRadius: 337.5,
    startDeg: -63,
    endDeg: 269,
    stroke: 'var(--bg-chrome-raised)',
    minLevel: 4,
  },
  {
    id: 5,
    radius: 420,
    dimRadius: 427.5,
    startDeg: -34,
    endDeg: 298,
    stroke: 'var(--brand-fill)',
    minLevel: 5,
  },
];

const LABELS: ReadonlyArray<{
  name: string;
  x: number;
  y: number;
  widthVi: number;
  widthEn: number;
  dotFill: string;
  dotTextFill: string;
  minLevel: 2 | 3 | 4;
  className?: string;
}> = [
  {
    name: 'Ông Thịnh',
    x: 185,
    y: 581,
    widthVi: 127,
    widthEn: 100,
    dotFill: 'var(--brand-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 2,
  },
  {
    name: 'Ông Khải',
    x: 367,
    y: 741,
    widthVi: 121,
    widthEn: 94,
    dotFill: 'var(--success-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 2,
  },
  {
    name: 'Bác Quân',
    x: 42,
    y: 572,
    widthVi: 125,
    widthEn: 98,
    dotFill: 'var(--brand-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 3,
  },
  {
    name: 'Chú Hưng',
    x: 410,
    y: 562,
    widthVi: 124,
    widthEn: 100,
    dotFill: 'var(--brand-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 3,
  },
  {
    name: 'Cô Lan',
    x: 511,
    y: 866,
    widthVi: 107,
    widthEn: 87,
    dotFill: 'var(--success-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 3,
    className: 'gx-ring-label--low',
  },
  {
    name: 'Minh Đức',
    x: 59,
    y: 340,
    widthVi: 121,
    widthEn: 121,
    dotFill: 'var(--brand-fill)',
    dotTextFill: 'var(--text-on-fill)',
    minLevel: 4,
  },
  {
    name: 'Thảo Vy',
    x: 485,
    y: 392,
    widthVi: 115,
    widthEn: 115,
    dotFill: 'var(--gold)',
    dotTextFill: 'var(--text-on-gold)',
    minLevel: 4,
  },
];

export function RingsArt({ level }: RingsArtProps) {
  const t = useT();
  const lang = useLanguage();

  return (
    <svg
      className="gx-rings"
      viewBox="0 290 640 650"
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
    >
      {RINGS.map((ring) => {
        const bright = level >= ring.minLevel;
        const radius = bright ? ring.radius : (ring.dimRadius ?? ring.radius);
        return (
          <path
            key={ring.id}
            d={arcPath(radius, ring.startDeg, ring.endDeg)}
            fill="none"
            stroke={bright ? ring.stroke : 'var(--bg-chrome-raised)'}
            strokeWidth={bright ? 20 : 5}
            strokeLinecap="butt"
            opacity={bright ? 1 : 0.45}
          />
        );
      })}

      <circle cx={CX} cy={CY} r={52} fill="var(--gold)" />
      <text
        x={CX}
        y={CY}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={15}
        fontWeight={600}
        fill="var(--text-on-gold)"
      >
        {t('Cụ tổ')}
      </text>

      {LABELS.filter((item) => level >= item.minLevel).map((item) => {
        const displayName = t(item.name);
        const initials = getInitials(displayName);
        const width = lang === 'en' ? item.widthEn : item.widthVi;
        const cy = item.y + 17;

        return (
          <g key={item.name} className={item.className}>
            <rect
              x={item.x}
              y={item.y}
              width={width}
              height={34}
              rx={17}
              fill="var(--bg-surface)"
            />
            <circle cx={item.x + 19} cy={cy} r={14} fill={item.dotFill} />
            <text
              x={item.x + 19}
              y={cy}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={13}
              fontWeight={600}
              fill={item.dotTextFill}
            >
              {initials}
            </text>
            <text
              x={item.x + 41}
              y={cy}
              dominantBaseline="central"
              fontSize={13}
              fontWeight={600}
              fill="var(--text-primary)"
            >
              {displayName}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
