import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/server-messages';
import { daysBetween } from '../../lib/lunar';
import {
  LABEL_CHAR_WIDTH,
  LABEL_LINE_HEIGHT,
  polar,
  rectFitsSector,
  sectorPath,
  withSideGap,
  type Sector,
} from '../tree/ring-geometry';
import { useSvgScale } from '../tree/use-svg-scale';
import {
  dayAngle,
  formatDm,
  formatFullDate,
  itemTitle,
  lunarDayText,
  lunarMonthText,
  lunarSegments,
  placeDots,
  solarSegments,
  toneLabel,
  yearRingGeometry,
  type CalendarItem,
  type MonthSegment,
} from './calendar-model';
import { useEventLink } from './EventRow';

const MAX_SIZE = 660;
const SEGMENT_GAP = 5;
const HIGHLIGHT_DAYS = 30;
const LABEL_PX = 14;

function rootFontScale(): number {
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return px > 0 ? px / 16 : 1;
}

/** Chữ nằm trọn trong đoạn; không vừa thì thử chữ ngắn hơn, hết cách thì bỏ. */
function fitLabel(sector: Sector, texts: string[], fontSize: number) {
  const { x, y } = polar((sector.inner + sector.outer) / 2, (sector.start + sector.end) / 2);
  const text = texts.find((candidate) =>
    rectFitsSector(
      sector,
      x,
      y,
      candidate.length * fontSize * LABEL_CHAR_WIDTH,
      fontSize * LABEL_LINE_HEIGHT * 0.8,
      1,
    ),
  );
  return text ? { x, y, text } : null;
}

/** Chữ đứng giữa câu thì không viết hoa: "30/1, nhằm mùng 3 tháng Chạp âm". */
const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase() + text.slice(1);

function countdownText(t: Translate, days: number): string {
  if (days <= 0) return t('Hôm nay');
  return days === 1 ? t('Ngày mai') : t('Còn {count} ngày', { count: days });
}

export function YearRing({ items, today }: { items: readonly CalendarItem[]; today: string }) {
  const t = useT();
  const linkOf = useEventLink();
  const svgRef = useRef<SVGSVGElement | null>(null);
  const size = MAX_SIZE * useSvgScale(svgRef, MAX_SIZE);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [tabKey, setTabKey] = useState<string | null>(null);

  const geometry = useMemo(() => yearRingGeometry(size), [size]);
  const dots = useMemo(() => placeDots(items, today, geometry), [items, today, geometry]);
  const eventDots = dots.filter((dot) => dot.item.event);
  const nearest = eventDots[0]?.item ?? dots[0]?.item ?? null;
  const center = items.find((item) => item.key === activeKey) ?? nearest;
  const tabStop = dots.some((dot) => dot.item.key === tabKey) ? tabKey : nearest?.key;
  const fontSize = LABEL_PX * rootFontScale() * (size < 480 ? 0.93 : 1);

  const renderSegments = (
    segments: MonthSegment[],
    band: { inner: number; outer: number },
    classOf: (segment: MonthSegment, index: number) => string,
    textsOf: (segment: MonthSegment) => string[],
  ) =>
    segments.map((segment, index) => {
      const sector = withSideGap(
        { ...band, start: dayAngle(segment.start), end: dayAngle(segment.end) },
        SEGMENT_GAP,
      );
      const label = fitLabel(sector, textsOf(segment), fontSize);
      return (
        <g key={segment.key} className={classOf(segment, index)} aria-hidden="true">
          <path d={sectorPath(sector)} />
          {label && (
            <text x={label.x} y={label.y} fontSize={fontSize}>
              {label.text}
            </text>
          )}
        </g>
      );
    });

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || dots.length === 0) return;
    event.preventDefault();
    const current = dots.findIndex((dot) => dot.item.key === tabStop);
    const next = dots[(current + step + dots.length) % dots.length].item.key;
    setTabKey(next);
    svgRef.current?.querySelector<SVGElement>(`[data-dot="${CSS.escape(next)}"]`)?.focus();
  };

  const half = size / 2 + 4;
  return (
    <div className="cal-ring">
      <svg
        ref={svgRef}
        role="group"
        aria-label={t('Vòng năm của dòng họ')}
        viewBox={`${-half} ${-half} ${half * 2} ${half * 2}`}
        className="cal-ring-svg"
        onKeyDown={handleKeyDown}
      >
        {renderSegments(
          solarSegments(today),
          geometry.solar,
          (segment) => `cal-seg${segment.start < HIGHLIGHT_DAYS ? ' is-soon' : ''}`,
          (segment) => [String(segment.month)],
        )}
        {renderSegments(
          lunarSegments(today),
          geometry.lunar,
          (_, index) => `cal-seg cal-seg--lunar${index === 0 ? ' is-current' : ''}`,
          ({ month, isLeapMonth }) => [
            lunarMonthText(t, month, isLeapMonth),
            `${month}${isLeapMonth ? 'n' : ''}`,
          ],
        )}
        <line
          y1={-(geometry.lunar.inner - 6)}
          y2={-(geometry.solar.outer + 3)}
          className="cal-ring-today"
        />

        {dots.map(({ item, x, y, r, hit }) => {
          const label = `${itemTitle(t, item)}, ${formatFullDate(t, item.date)}`;
          const shape = (
            <>
              <title>{label}</title>
              <circle cx={x} cy={y} r={hit} className="cal-dot-hit" />
              {item.tone === 'LICH_GIO' ? (
                <rect
                  x={x - r * 0.85}
                  y={y - r * 0.85}
                  width={r * 1.7}
                  height={r * 1.7}
                  transform={`rotate(45 ${x} ${y})`}
                  className="cal-dot-shape"
                />
              ) : (
                <circle cx={x} cy={y} r={r} className="cal-dot-shape" />
              )}
            </>
          );
          const hover = {
            onPointerEnter: () => setActiveKey(item.key),
            onPointerLeave: () => setActiveKey(null),
          };
          return item.event ? (
            <Link
              key={item.key}
              {...linkOf(item)}
              {...hover}
              data-dot={item.key}
              className={`cal-dot cal-tone-${item.tone}`}
              tabIndex={item.key === tabStop ? 0 : -1}
              aria-label={`${label}, ${toneLabel(t, item.tone)}`}
              onFocus={() => {
                setActiveKey(item.key);
                setTabKey(item.key);
              }}
              onBlur={() => setActiveKey(null)}
            >
              {shape}
            </Link>
          ) : (
            <g
              key={item.key}
              data-dot={item.key}
              role="button"
              tabIndex={item.key === tabStop ? 0 : -1}
              aria-label={`${label}, ${toneLabel(t, item.tone)}`}
              className={`cal-dot cal-tone-${item.tone}`}
              {...hover}
              onFocus={() => {
                setActiveKey(item.key);
                setTabKey(item.key);
              }}
              onBlur={() => setActiveKey(null)}
            >
              {shape}
            </g>
          );
        })}
      </svg>

      <div className="cal-ring-center">
        {center ? (
          <>
            <p className="cal-ring-count">{countdownText(t, daysBetween(today, center.date))}</p>
            <p className="cal-ring-title">{itemTitle(t, center)}</p>
            <p className="cal-ring-date">
              {t('{solar}, nhằm {lunar}', {
                solar: formatDm(center.date),
                lunar: lowerFirst(lunarDayText(t, center.lunar)),
              })}
            </p>
          </>
        ) : (
          <p className="cal-ring-title">{t('Chưa có sự kiện nào trong 12 tháng tới')}</p>
        )}
      </div>
    </div>
  );
}
