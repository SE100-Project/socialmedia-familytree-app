import { describe, expect, it } from 'vitest';
import type { EventView } from '../../lib/events-api';
import { solarToLunar } from '../../lib/lunar';
import { FULL_TURN } from '../tree/ring-geometry';
import {
  buildMonthGrid,
  dayAngle,
  groupByMonth,
  itemSubtitle,
  lunarSegments,
  parseMonthParam,
  placeDots,
  shiftMonth,
  solarSegments,
  tetInRange,
  toCalendarItems,
  yearRingGeometry,
} from './calendar-model';

const TODAY = '2026-12-23';
const t = (text: string, params: Record<string, string | number> = {}) =>
  text.replace(/\{(\w+)\}/g, (_, key) => String(params[key]));

function event(id: string, date: string, overrides: Partial<EventView> = {}): EventView {
  return {
    id,
    title: id,
    kind: 'SU_KIEN_THUONG',
    solarDate: date,
    occurrenceDate: date,
    lunarDate: { ...solarToLunar(date), label: '', fullLabel: '' },
    location: null,
    ...overrides,
  } as EventView;
}

describe('vòng năm', () => {
  it('hôm nay ở đỉnh, ngày cuối nằm sát trước đỉnh', () => {
    expect(dayAngle(0)).toBe(0);
    expect(dayAngle(364)).toBeLessThan(FULL_TURN);
    expect(FULL_TURN - dayAngle(364)).toBeCloseTo(FULL_TURN / 365);
  });

  it('đoạn tháng dương và tháng âm phủ kín vòng, nối liền nhau', () => {
    const solar = solarSegments(TODAY);
    expect(solar.map((s) => s.month)).toEqual([12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(solar[0]).toMatchObject({ start: 0, end: 9 });
    const lunar = lunarSegments(TODAY);
    expect(lunar.slice(0, 3).map((s) => s.month)).toEqual([11, 12, 1]);
    for (const segments of [solar, lunar]) {
      expect(segments[0].start).toBe(0);
      expect(segments[segments.length - 1].end).toBe(365);
      for (let i = 1; i < segments.length; i++) {
        expect(segments[i].start).toBe(segments[i - 1].end);
      }
    }
  });

  it('năm nhuận có thêm đoạn tháng nhuận', () => {
    expect(lunarSegments('2025-01-29').filter((s) => s.month === 6)).toMatchObject([
      { isLeapMonth: false },
      { isLeapMonth: true },
    ]);
  });

  it.each([660, 358])('chấm trùng ngày không đè nhau, vẫn nằm giữa hai vành (cỡ %i)', (size) => {
    const geometry = yearRingGeometry(size);
    const items = toCalendarItems(
      ['a', 'b', 'c', 'd', 'e'].map((id) => event(id, '2027-01-02')).concat(event('f', TODAY)),
    );
    const dots = placeDots(items, TODAY, geometry);
    expect(dots).toHaveLength(6);
    dots.forEach((dot, i) => {
      const radius = Math.hypot(dot.x, dot.y);
      expect(radius + dot.r).toBeLessThanOrEqual(geometry.solar.inner);
      expect(radius - dot.r).toBeGreaterThanOrEqual(geometry.lunar.outer);
      for (const other of dots.slice(i + 1)) {
        expect(Math.hypot(dot.x - other.x, dot.y - other.y)).toBeGreaterThan(dot.r + other.r);
      }
    });
    expect(dots[0].r).toBeGreaterThan(dots[1].r);
    // Bấm trúng chấm nào thì mở đúng chấm đó: vùng bấm không phủ lên chấm khác.
    for (const dot of dots) {
      for (const other of dots) {
        if (other === dot) continue;
        expect(Math.hypot(dot.x - other.x, dot.y - other.y) + 1e-6).toBeGreaterThanOrEqual(
          dot.hit + other.r,
        );
      }
    }
  });
});

describe('lưới tháng', () => {
  it('tháng 2/2027 bắt đầu thứ Hai, đủ 28 ngày vẫn giữ 5 hàng', () => {
    const grid = buildMonthGrid('2027-02', TODAY);
    expect(grid.weeks).toHaveLength(5);
    expect([grid.from, grid.to]).toEqual(['2027-02-01', '2027-03-07']);
    const tet = grid.weeks.flat().find((cell) => cell.isTet)!;
    expect(tet).toMatchObject({ date: '2027-02-06', lunarLabel: '1/1' });
  });

  it('tháng 12/2026 có ngày âm đúng, ô đầu và mùng 1 ghi kèm tháng', () => {
    const cells = buildMonthGrid('2026-12', TODAY).weeks.flat();
    expect(cells[0]).toMatchObject({ date: '2026-11-30', inMonth: false, lunarLabel: '22/10' });
    expect(cells.find((c) => c.date === '2026-12-09')?.lunarLabel).toBe('1/11');
    expect(cells.find((c) => c.isToday)).toMatchObject({ date: TODAY, lunarLabel: '15' });
  });

  it('tháng 5/2027 có 6 hàng, tháng nhuận có chữ n', () => {
    expect(buildMonthGrid('2027-05', TODAY).weeks).toHaveLength(6);
    const leap = buildMonthGrid('2025-07', TODAY).weeks.flat();
    expect(leap.find((c) => c.date === '2025-07-25')?.lunarLabel).toBe('1/6n');
  });

  it('tháng trên đường dẫn sai thì về tháng này', () => {
    expect(
      ['abc', '2026-13', '1899-12', '2201-01', null].map((m) => parseMonthParam(m, TODAY)),
    ).toEqual(Array(5).fill('2026-12'));
    expect(parseMonthParam('2027-02', TODAY)).toBe('2027-02');
    expect([shiftMonth('2026-12', 1), shiftMonth('2026-01', -1)]).toEqual(['2027-01', '2025-12']);
  });
});

describe('danh sách kỳ', () => {
  it('Tết là mốc riêng, xếp theo ngày cùng sự kiện, nhóm theo tháng', () => {
    const items = toCalendarItems(
      [event('b', '2027-02-20'), event('a', '2027-01-02')],
      tetInRange(TODAY, '2027-12-22'),
    );
    expect(items.map((i) => i.key)).toEqual(['a:2027-01-02', 'tet:2027', 'b:2027-02-20']);
    expect(groupByMonth(items).map((g) => [g.month, g.items.length])).toEqual([
      ['2027-01', 1],
      ['2027-02', 2],
    ]);
  });

  it('dòng phụ ghi ngày âm, có địa điểm thì thêm', () => {
    const [plain, placed] = toCalendarItems([
      event('a', '2026-12-30'),
      event('b', '2027-02-06', { location: 'Nhà thờ họ' }),
    ]);
    expect(itemSubtitle(t, plain)).toBe('22 tháng 11 âm');
    expect(itemSubtitle(t, placed)).toBe('Mùng 1 tháng Giêng âm, tại Nhà thờ họ');
  });
});
