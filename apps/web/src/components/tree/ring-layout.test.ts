import { describe, expect, it } from 'vitest';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { FULL_TURN, rectFitsSector, sectorPath } from './ring-geometry';
import { layoutRing, ringBands, ringCellLabel, RING_RADIUS, type RingLayout } from './ring-layout';

const branches = [
  { id: 'b1', name: 'Chi Trưởng' },
  { id: 'b2', name: 'Chi Thứ' },
];

function member(id: string, overrides: Partial<TreeMember> = {}): TreeMember {
  return {
    id,
    displayName: `Nguyễn Văn ${id}`,
    status: 'ALIVE',
    isAnonymous: false,
    isSpouse: false,
    gender: 'MALE',
    generation: 1,
    branchId: 'b1',
    branchName: 'Chi Trưởng',
    birthYear: 1960,
    deathYear: null,
    deathCalendar: null,
    ...overrides,
  } as TreeMember;
}

function unit(id: string, childCount = 0, spouses: TreeMember[] = []): TreeFamilyUnit {
  return {
    id,
    generation: 1,
    branchId: 'b1',
    branchName: 'Chi Trưởng',
    members: [member(id), ...spouses],
    childCount,
  } as TreeFamilyUnit;
}

const text = { you: 'Bạn', anonymous: 'Khuyết danh', isSelf: false };

/** Ở mỗi vòng, các ô không đè nhau và con nằm trọn trong góc của cha mẹ. */
function expectValid(ring: RingLayout) {
  for (let level = 1; level <= ring.ringCount; level++) {
    const row = ring.cells
      .filter((c) => c.level === level)
      .sort((a, b) => a.sector.start - b.sector.start);
    for (let i = 1; i < row.length; i++) {
      expect(row[i].sector.start).toBeGreaterThanOrEqual(row[i - 1].sector.end);
    }
    for (const cell of row) {
      expect(cell.sector.end).toBeGreaterThan(cell.sector.start);
      const parent = ring.cellById.get(cell.parentFamilyId!)!;
      const slack = 0.03;
      expect(cell.sector.start).toBeGreaterThanOrEqual(parent.sector.start - slack);
      expect(cell.sector.end).toBeLessThanOrEqual(parent.sector.end + slack);
      expect(cell.sector.inner).toBeGreaterThan(parent.sector.outer);
    }
  }
}

describe('layoutRing', () => {
  it('chia góc theo số lá, con nằm trong góc cha mẹ và không chồng nhau', () => {
    const root = unit('root', 2);
    const ring = layoutRing(
      root,
      {
        root: [unit('a', 3), unit('b')],
        a: [unit('a1'), unit('a2'), unit('a3')],
      },
      branches,
    );
    expectValid(ring);
    const span = (id: string) => {
      const { start, end } = ring.cellById.get(id)!.sector;
      return end - start;
    };
    expect(span('a') / span('b')).toBeCloseTo(3, 0);
    const total = ring.cells
      .filter((c) => c.level === 1)
      .reduce((s, c) => s + span(c.family.id), 0);
    expect(total).toBeGreaterThan(FULL_TURN - 0.1);
    expect(total).toBeLessThanOrEqual(FULL_TURN);
  });

  it('con một chiếm đủ vòng và vẫn vẽ được', () => {
    const ring = layoutRing(unit('root', 1), { root: [unit('a')] }, branches);
    const { sector } = ring.cellById.get('a')!;
    expect(sector.end - sector.start).toBeCloseTo(FULL_TURN);
    const path = sectorPath(sector);
    expect(path.match(/A /g)).toHaveLength(4);
    expect(path).not.toContain('NaN');
    expect(ringCellLabel(ring.cellById.get('a')!, 13, text)).not.toBeNull();
  });

  it('60 người ở một đời vẫn đủ ô, ô hẹp thì bỏ chữ thay vì tràn ra ngoài', () => {
    const kids = Array.from({ length: 60 }, (_, i) => unit(`c${i}`));
    const ring = layoutRing(unit('root', 60), { root: kids }, branches);
    expect(ring.cells).toHaveLength(61);
    expectValid(ring);
    for (const cell of ring.cells.slice(1)) {
      const label = ringCellLabel(cell, 13, text);
      if (!label) continue;
      const width = Math.max(...label.lines.map((l) => l.length)) * 13 * 0.57;
      expect(rectFitsSector(cell.sector, label.x, label.y, width, label.lines.length * 13)).toBe(
        true,
      );
    }
  });

  it('viền vợ chồng xếp theo thứ tự các con', () => {
    const wives = [member('v1', { isSpouse: true }), member('v2', { isSpouse: true })];
    const childOf = (id: string, wife: string) => ({ ...unit(id), parentMemberIds: ['a', wife] });
    const ring = layoutRing(
      unit('root', 1),
      { root: [unit('a', 2, wives)], a: [childOf('c1', 'v2'), childOf('c2', 'v1')] },
      branches,
    );
    expect(ring.cellById.get('a')!.spouses.map((s) => s.member.id)).toEqual(['v2', 'v1']);
  });

  it('hai vợ chia đôi viền, ly hôn và đã mất có ký hiệu riêng', () => {
    const wives = [
      member('v1', { isSpouse: true, isDivorced: true }),
      member('v2', { isSpouse: true, status: 'DECEASED' }),
    ];
    const ring = layoutRing(unit('root', 1), { root: [unit('a', 0, wives), unit('b')] }, branches);
    const { spouses, sector } = ring.cellById.get('a')!;
    expect(spouses.map((s) => s.status)).toEqual(['divorced', 'widowed']);
    expect(spouses[0].end).toBeLessThan(spouses[1].start);
    expect(spouses[0].start).toBeCloseTo(sector.start);
    expect(spouses[1].end).toBeCloseTo(sector.end);
    expect(spouses[0].radius).toBeGreaterThan(sector.outer);
    expect(sector.outer).toBeLessThan(ring.cellById.get('b')!.sector.outer);
  });

  it('gốc không có con thì chỉ còn tâm', () => {
    const ring = layoutRing(unit('root'), {}, branches);
    expect(ring.cells).toHaveLength(1);
    expect(ring.ringCount).toBe(0);
    expect(ring.bands).toEqual([]);
  });

  it('dữ liệu có chu trình không lặp vô hạn', () => {
    const ring = layoutRing(
      unit('root', 1),
      { root: [unit('a', 1)], a: [unit('root', 1), unit('a', 1), unit('b')] },
      branches,
    );
    expect(ring.cells.map((c) => c.family.id)).toEqual(['root', 'a', 'b']);
  });

  it('dừng ở 5 đời và đánh dấu người còn con', () => {
    const chain = (n: number) =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`g${i}`, [unit(`g${i + 1}`, 1)]]));
    const ring = layoutRing(unit('g0', 1), chain(8), branches);
    expect(ring.cells).toHaveLength(5);
    expect(ring.cells.map((c) => c.hasMore)).toEqual([false, false, false, false, true]);
  });

  it('cây ít đời thì các vòng giãn ra hết khung', () => {
    for (const count of [1, 2, 3, 4]) {
      const bands = ringBands(count);
      expect(bands).toHaveLength(count);
      expect(bands[count - 1].outer).toBeCloseTo(RING_RADIUS);
    }
  });

  it('khuyết danh không lộ tên trong ô', () => {
    const hidden = unit('a');
    hidden.members[0] = member('a', { isAnonymous: true, displayName: 'Nguyễn Bí Mật' });
    const ring = layoutRing(unit('root', 1), { root: [hidden] }, branches);
    const label = ringCellLabel(ring.cellById.get('a')!, 13, text);
    expect(label!.lines.join(' ')).toBe('Khuyết danh');
  });

  it('ô của mình có dòng "Bạn"', () => {
    const ring = layoutRing(unit('root', 1), { root: [unit('a')] }, branches);
    const label = ringCellLabel(ring.cellById.get('a')!, 13, { ...text, isSelf: true });
    expect(label!.lines[label!.lines.length - 1]).toBe('Bạn');
  });
});
