import { describe, expect, it } from 'vitest';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import {
  AROUND_INNER_LIMIT,
  AROUND_OUTER_LIMIT,
  aroundSectors,
  buildAroundMe,
  buildTreeIndex,
  type AroundPerson,
} from './around-me';
import { buildLineage } from './lineage';
import { FULL_TURN } from './ring-geometry';

type Gender = 'MALE' | 'FEMALE' | null;

function person(
  id: string,
  gender: Gender,
  birthYear: number | null = null,
  overrides: Partial<TreeMember> = {},
): TreeMember {
  return {
    id,
    displayName: `Nguyễn ${id}`,
    status: 'ALIVE',
    isAnonymous: false,
    isSpouse: false,
    gender,
    generation: 1,
    branchId: null,
    branchName: null,
    birthYear,
    deathYear: null,
    deathCalendar: null,
    ...overrides,
  } as TreeMember;
}

function family(members: TreeMember[], parentMemberIds: string[] = []): TreeFamilyUnit {
  return {
    id: members[0].id,
    generation: 1,
    branchId: null,
    branchName: null,
    members,
    childCount: 0,
    parentMemberIds,
  } as TreeFamilyUnit;
}

const spouse = (id: string, gender: Gender, extra: Partial<TreeMember> = {}) =>
  person(id, gender, null, { isSpouse: true, ...extra });

/** Ông bà, bố và anh chị em của bố, mình và anh chị em, con cháu. */
function bigFamily() {
  const root = family([person('Ông', 'MALE', 1930), spouse('Bà', 'FEMALE')]);
  const parents = ['Ông', 'Bà'];
  const childrenById: Record<string, TreeFamilyUnit[]> = {
    Ông: [
      family([person('BácCả', 'MALE', 1950)], parents),
      family([person('Bố', 'MALE', 1955), spouse('Mẹ', 'FEMALE')], parents),
      family([person('Chú', 'MALE', 1960), spouse('Thím', 'FEMALE')], parents),
      family([person('CôÚt', 'FEMALE', 1965)], parents),
      family([person('BácThiếuNăm', 'MALE')], parents),
    ],
    Bố: [
      family([person('AnhCả', 'MALE', 1980)], ['Bố', 'Mẹ']),
      family(
        [
          person('Tôi', 'MALE', 1985),
          spouse('VợCũ', 'FEMALE', { isDivorced: true }),
          spouse('VợTôi', 'FEMALE'),
        ],
        ['Bố', 'Mẹ'],
      ),
      family([person('EmGái', 'FEMALE', 1990)], ['Bố', 'Mẹ']),
    ],
    BácCả: [family([person('AnhHọ', 'MALE', 1990)], ['BácCả'])],
    Chú: [family([person('EmHọ', 'FEMALE', 1970)], ['Chú', 'Thím'])],
    Tôi: [
      family([person('ConTrai', 'MALE', 2010)], ['Tôi', 'VợTôi']),
      family([person('ConGái', 'FEMALE', 2012)], ['Tôi', 'VợCũ']),
    ],
    AnhCả: [family([person('CháuRuột', 'MALE', 2008)], ['AnhCả'])],
    ConTrai: [family([person('CháuNội', 'MALE', 2035)], ['ConTrai'])],
  };
  return { root, childrenById };
}

const titles = (people: AroundPerson[]) =>
  Object.fromEntries(people.map((p) => [p.member.id, p.title]));

describe('buildAroundMe', () => {
  const { root, childrenById } = bigFamily();
  const index = buildTreeIndex(root, childrenById);

  it('đủ danh xưng hai vòng khi lấy mình làm tâm', () => {
    const result = buildAroundMe(index, 'Tôi', 'Tôi')!;
    expect(result.center.title).toBe('Bạn');
    expect(titles(result.inner)).toEqual({
      Bố: 'Bố',
      Mẹ: 'Mẹ',
      AnhCả: 'Anh',
      EmGái: 'Em',
      VợTôi: 'Vợ',
      ConTrai: 'Con trai',
      ConGái: 'Con gái',
    });
    expect(titles(result.outer)).toEqual({
      Ông: 'Ông',
      Bà: 'Bà',
      BácCả: 'Bác',
      Chú: 'Chú',
      CôÚt: 'Cô',
      BácThiếuNăm: 'Bác hoặc chú',
      AnhHọ: 'Anh họ',
      EmHọ: 'Em họ',
      CháuRuột: 'Cháu ruột',
      CháuNội: 'Cháu',
    });
    expect(result.innerRest + result.outerRest).toBe(0);
  });

  it('người đã ly hôn không vào vòng, bố mẹ đứng đầu và vợ chồng ở phía dưới', () => {
    const { inner } = buildAroundMe(index, 'Tôi', 'Tôi')!;
    const ids = inner.map((p) => p.member.id);
    expect(ids).not.toContain('VợCũ');
    expect(ids.slice(0, 2)).toEqual(['Bố', 'Mẹ']);
    const at = ids.indexOf('VợTôi');
    expect(at).toBeGreaterThan(2);
    expect(at).toBeLessThan(ids.length - 1);
  });

  it('thiếu năm sinh thì không đoán vai trên dưới', () => {
    const result = buildAroundMe(index, 'BácThiếuNăm', 'BácThiếuNăm')!;
    expect(titles(result.inner)).toMatchObject({ Bố: 'Anh em', CôÚt: 'Chị em' });
  });

  it('lấy người khác làm tâm thì chỉ ghi tên', () => {
    const result = buildAroundMe(index, 'Bố', 'Tôi')!;
    expect(result.center.title).toBeNull();
    expect([...result.inner, ...result.outer].every((p) => p.title === null)).toBe(true);
    expect(result.inner.map((p) => p.member.id)).toContain('Tôi');
  });

  it('dâu rể thấy chồng, con và bố mẹ chồng', () => {
    const result = buildAroundMe(index, 'VợTôi', 'VợTôi')!;
    expect(titles(result.inner)).toEqual({ Tôi: 'Chồng', ConTrai: 'Con trai' });
    expect(titles(result.outer)).toMatchObject({
      Bố: 'Bố chồng',
      Mẹ: 'Mẹ chồng',
      CháuNội: 'Cháu',
    });
  });

  it('gốc họ không có bố mẹ vẫn dựng được', () => {
    const result = buildAroundMe(index, 'Ông', 'Ông')!;
    expect(result.inner.map((p) => p.title)).not.toContain('Bố');
    expect(titles(result.inner)).toMatchObject({ Bà: 'Vợ', Bố: 'Con trai' });
  });

  it('họ bên mẹ gọi cậu, dì, ông ngoại', () => {
    const tree = {
      root: family([person('Gốc', 'MALE'), spouse('BàGốc', 'FEMALE')]),
      childrenById: {
        Gốc: [
          family([person('MẹTôi', 'FEMALE', 1960), spouse('BốTôi', 'MALE')], ['Gốc', 'BàGốc']),
          family([person('Cậu', 'MALE', 1965)], ['Gốc', 'BàGốc']),
          family([person('Dì', 'FEMALE', 1970)], ['Gốc', 'BàGốc']),
        ],
        MẹTôi: [family([person('Mình', 'FEMALE', 1990)], ['MẹTôi', 'BốTôi'])],
      },
    };
    const result = buildAroundMe(buildTreeIndex(tree.root, tree.childrenById), 'Mình', 'Mình')!;
    expect(titles(result.inner)).toEqual({ MẹTôi: 'Mẹ', BốTôi: 'Bố' });
    expect(titles(result.outer)).toEqual({
      Gốc: 'Ông ngoại',
      BàGốc: 'Bà ngoại',
      Cậu: 'Cậu',
      Dì: 'Dì',
    });
  });

  it('quá đông thì giữ bố mẹ, vợ chồng và gộp phần dư', () => {
    const many = bigFamily();
    many.childrenById['Tôi'] = Array.from({ length: 12 }, (_, i) =>
      family([person(`Con${i}`, 'MALE', 2000 + i)], ['Tôi', 'VợTôi']),
    );
    many.childrenById['Chú'] = Array.from({ length: 15 }, (_, i) =>
      family([person(`Họ${i}`, 'MALE', 1990 + i)], ['Chú']),
    );
    const result = buildAroundMe(buildTreeIndex(many.root, many.childrenById), 'Tôi', 'Tôi')!;
    const inner = result.inner.map((p) => p.member.id);
    expect(inner).toEqual(expect.arrayContaining(['Bố', 'Mẹ', 'VợTôi']));
    expect(result.inner.length + 1).toBe(AROUND_INNER_LIMIT);
    expect(result.outer.length + 1).toBe(AROUND_OUTER_LIMIT);
    // 2 bố mẹ + 2 anh em + 1 vợ + 12 con.
    expect(result.inner.length + result.innerRest).toBe(17);
  });

  it('bỏ qua hộ không có thành viên ở mọi vòng', () => {
    const emptyUnit = (id: string) => ({ ...family([person(id, 'MALE')]), members: [] });
    const withEmpty = bigFamily();
    for (const key of ['Ông', 'Bố', 'BácCả', 'Chú', 'Tôi', 'AnhCả', 'ConTrai']) {
      withEmpty.childrenById[key] = [emptyUnit(`Trống${key}`), ...withEmpty.childrenById[key]];
    }
    const result = buildAroundMe(
      buildTreeIndex(withEmpty.root, withEmpty.childrenById),
      'Tôi',
      'Tôi',
    )!;
    const expected = buildAroundMe(index, 'Tôi', 'Tôi')!;
    expect(titles(result.inner)).toEqual(titles(expected.inner));
    expect(titles(result.outer)).toEqual(titles(expected.outer));
  });

  it('khuyết danh không kèm danh xưng, người không có trên cây thì trả null', () => {
    const hidden = bigFamily();
    hidden.childrenById['Ông'][1].members[0] = person('Bố', 'MALE', 1955, { isAnonymous: true });
    const result = buildAroundMe(buildTreeIndex(hidden.root, hidden.childrenById), 'Tôi', 'Tôi')!;
    expect(titles(result.inner)['Bố']).toBeNull();
    expect(buildAroundMe(index, 'không-có', 'Tôi')).toBeNull();
  });
});

describe('aroundSectors', () => {
  it('chia đều đủ vòng, nhóm đầu nằm giữa đỉnh', () => {
    const sectors = aroundSectors(6, 2, 'inner');
    expect(sectors).toHaveLength(6);
    expect((sectors[0].start + sectors[1].end) / 2).toBeCloseTo(0);
    expect(sectors[5].end - sectors[0].start).toBeLessThanOrEqual(FULL_TURN);
    expect(aroundSectors(0, 1, 'outer')).toEqual([]);
    const [only] = aroundSectors(1, 1, 'outer');
    expect(only.end - only.start).toBeCloseTo(FULL_TURN);
  });
});

describe('buildLineage', () => {
  const { root, childrenById } = bigFamily();
  const names = (id: string) =>
    buildLineage(root, id, childrenById).map((s) => `${s.title ?? ''}:${s.member.id}`);

  it('đi từ mình lên gốc theo người trong họ', () => {
    expect(names('Tôi')).toEqual(['Bạn:Tôi', 'Bố:Bố', 'Ông:Ông']);
    expect(names('CháuNội')).toEqual(['Bạn:CháuNội', 'Bố:ConTrai', 'Ông:Tôi', 'Cụ:Bố', 'Kỵ:Ông']);
  });

  it('dâu rể bắt đầu từ vợ hoặc chồng', () => {
    expect(names('VợTôi')).toEqual(['Bạn:VợTôi', 'Chồng:Tôi', 'Bố chồng:Bố', 'Ông:Ông']);
  });

  it('không có trên cây thì không dựng', () => {
    expect(names('ai-đó')).toEqual([]);
  });
});
