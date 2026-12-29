import { describe, expect, it } from 'vitest';
import { translate } from '../../lib/i18n';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import {
  branchToneOf,
  buildMemberAriaLabel,
  findDeepestExpandedIds,
  findFamilyPath,
  findFamilyPathByMemberId,
  formatMemberLifespan,
  isSingleEligible,
  maritalStatusOf,
  normalizeSearchText,
  shortName,
} from './tree-model';

function makeMember(overrides: Partial<TreeMember> = {}): TreeMember {
  return {
    id: 'm1',
    displayName: 'Nguyễn Văn Sơn',
    status: 'ALIVE',
    isAnonymous: false,
    isSpouse: false,
    gender: 'MALE',
    generation: 3,
    branchId: 'b2',
    branchName: 'Chi Thứ',
    birthYear: 1968,
    deathYear: null,
    deathCalendar: null,
    hasAccount: false,
    ...overrides,
  };
}

function makeUnit(
  members: TreeMember[],
  overrides: Partial<TreeFamilyUnit> = {},
): TreeFamilyUnit {
  return {
    id: members[0]?.id ?? 'u1',
    generation: members[0]?.generation ?? 1,
    branchId: members[0]?.branchId ?? null,
    branchName: members[0]?.branchName ?? null,
    members,
    childCount: 0,
    ...overrides,
  };
}

describe('tree-model', () => {
  describe('maritalStatusOf', () => {
    it('trả về divorced khi spouse.isDivorced = true kể cả khi một người đã mất', () => {
      const primary = makeMember({ id: 'p', status: 'DECEASED' });
      const spouse = makeMember({ id: 's', isSpouse: true, isDivorced: true, status: 'ALIVE' });
      expect(maritalStatusOf(primary, spouse)).toBe('divorced');
    });

    it('trả về widowed khi một trong hai người đã mất và không ly hôn', () => {
      const alivePrimary = makeMember({ id: 'p', status: 'ALIVE' });
      const deadPrimary = makeMember({ id: 'p2', status: 'DECEASED' });
      const aliveSpouse = makeMember({ id: 's', isSpouse: true, status: 'ALIVE' });
      const deadSpouse = makeMember({ id: 's2', isSpouse: true, status: 'DECEASED' });

      expect(maritalStatusOf(alivePrimary, deadSpouse)).toBe('widowed');
      expect(maritalStatusOf(deadPrimary, aliveSpouse)).toBe('widowed');
      expect(maritalStatusOf(deadPrimary, deadSpouse)).toBe('widowed');
    });

    it('trả về married khi cả hai còn sống và thiếu trường isDivorced (undefined)', () => {
      const primary = makeMember({ id: 'p', status: 'ALIVE' });
      const spouse = makeMember({ id: 's', isSpouse: true, status: 'ALIVE' });
      expect(spouse.isDivorced).toBeUndefined();
      expect(maritalStatusOf(primary, spouse)).toBe('married');
    });

    it('trả về married khi một trong hai là khuyết danh (không ly hôn, không mất)', () => {
      const primary = makeMember({ id: 'p', status: 'ALIVE' });
      const anonSpouse = makeMember({
        id: 's',
        displayName: 'Khuyết danh',
        status: 'REMOVED',
        isAnonymous: true,
        isSpouse: true,
      });
      expect(maritalStatusOf(primary, anonSpouse)).toBe('married');
    });
  });

  describe('isSingleEligible', () => {
    it('hiện cho chủ hộ còn sống, không khuyết danh, một mình và từ 18 tuổi trở lên hoặc không rõ năm sinh', () => {
      const adult = makeMember({ id: 'a', birthYear: 2000 });
      const exact18 = makeMember({ id: 'b', birthYear: 2008 });
      const unknownBirth = makeMember({ id: 'c', birthYear: null });

      expect(isSingleEligible(adult, makeUnit([adult]), 2026)).toBe(true);
      expect(isSingleEligible(exact18, makeUnit([exact18]), 2026)).toBe(true);
      expect(isSingleEligible(unknownBirth, makeUnit([unknownBirth]), 2026)).toBe(true);
    });

    it('không hiện cho trẻ dưới 18 tuổi, người đã mất, người khuyết danh, dâu rể hoặc hộ có vợ chồng', () => {
      const child = makeMember({ id: 'kid', birthYear: 2010 });
      const deceased = makeMember({ id: 'dead', status: 'DECEASED', birthYear: 1940, deathYear: 2010 });
      const anonymous = makeMember({ id: 'anon', status: 'REMOVED', isAnonymous: true, birthYear: null });
      const spouse = makeMember({ id: 'sp', isSpouse: true, birthYear: 1975 });
      const marriedPrimary = makeMember({ id: 'mp', birthYear: 1970 });

      expect(isSingleEligible(child, makeUnit([child]), 2026)).toBe(false);
      expect(isSingleEligible(deceased, makeUnit([deceased]), 2026)).toBe(false);
      expect(isSingleEligible(anonymous, makeUnit([anonymous]), 2026)).toBe(false);
      expect(isSingleEligible(spouse, makeUnit([spouse]), 2026)).toBe(false);
      expect(isSingleEligible(marriedPrimary, makeUnit([marriedPrimary, spouse]), 2026)).toBe(false);
    });

    it('không hiện cho người đã có con mà chưa ghi vợ hoặc chồng, và aria-label không ghi hôn nhân', () => {
      const parent = makeMember({ id: 'p', birthYear: 1970 });
      const unit = makeUnit([parent], { childCount: 2 });

      expect(isSingleEligible(parent, unit, 2026)).toBe(false);
      expect(buildMemberAriaLabel({ member: parent, family: unit, currentYear: 2026 })).not.toMatch(
        /kết hôn|ly hôn/,
      );
    });
  });

  describe('branchToneOf', () => {
    const branches = [
      { id: 'b1' },
      { id: 'b2' },
      { id: 'b3' },
      { id: 'b4' },
      { id: 'b5' },
    ];

    it('trả 0 khi không thuộc chi và quay vòng 1, 2, 3 từ chi thứ tư trở đi', () => {
      expect(branchToneOf(null, branches)).toBe(0);
      expect(branchToneOf('unknown', branches)).toBe(0);
      expect(branchToneOf('b1', branches)).toBe(1);
      expect(branchToneOf('b2', branches)).toBe(2);
      expect(branchToneOf('b3', branches)).toBe(3);
      expect(branchToneOf('b4', branches)).toBe(1);
      expect(branchToneOf('b5', branches)).toBe(2);
    });
  });

  describe('formatMemberLifespan', () => {
    it('định dạng đúng cho người sống, đã mất, âm lịch, thiếu năm và chính mình', () => {
      expect(formatMemberLifespan(makeMember({ birthYear: 1965 }))).toBe('Sinh 1965');
      expect(formatMemberLifespan(makeMember({ birthYear: null }))).toBeNull();
      expect(
        formatMemberLifespan(makeMember({ birthYear: 1995 }), undefined, { isSelf: true }),
      ).toBe('Bạn, sinh 1995');
      expect(
        formatMemberLifespan(makeMember({ birthYear: null }), undefined, { isSelf: true }),
      ).toBe('Bạn');
      expect(
        formatMemberLifespan(
          makeMember({ status: 'DECEASED', birthYear: 1938, deathYear: 2012 }),
        ),
      ).toBe('1938–2012');
      expect(
        formatMemberLifespan(
          makeMember({
            status: 'DECEASED',
            birthYear: 1910,
            deathYear: 1985,
            deathCalendar: 'LUNAR',
          }),
        ),
      ).toBe('1910–1985 (ÂL)');
      expect(
        formatMemberLifespan(
          makeMember({ status: 'DECEASED', birthYear: null, deathYear: 2012 }),
        ),
      ).toBe('? – 2012');
      expect(
        formatMemberLifespan(
          makeMember({ status: 'DECEASED', birthYear: null, deathYear: null }),
        ),
      ).toBeNull();
      expect(
        formatMemberLifespan(makeMember({ isAnonymous: true, status: 'REMOVED' })),
      ).toBeNull();
    });
  });

  describe('buildMemberAriaLabel', () => {
    it('ghép đầy đủ thông tin tên, đời, chi, tình trạng sống và hôn nhân không chỉ dựa vào màu', () => {
      const son = makeMember({
        id: 'son',
        displayName: 'Nguyễn Văn Sơn',
        generation: 3,
        branchName: 'Chi Thứ',
        status: 'ALIVE',
      });
      const nga = makeMember({
        id: 'nga',
        displayName: 'Trịnh Thu Nga',
        isSpouse: true,
        isDivorced: true,
        status: 'ALIVE',
      });
      const ha = makeMember({
        id: 'ha',
        displayName: 'Lê Thanh Hà',
        isSpouse: true,
        status: 'ALIVE',
      });
      const unit = makeUnit([son, ha, nga]);

      expect(buildMemberAriaLabel({ member: son, family: unit, currentYear: 2026 })).toBe(
        'Nguyễn Văn Sơn, đời 3, Chi Thứ, còn sống, đã ly hôn với Trịnh Thu Nga, đang kết hôn với Lê Thanh Hà',
      );
    });

    it('không gắn tên vợ/chồng khuyết danh và dịch sang tiếng Anh qua t()', () => {
      const primary = makeMember({
        id: 'p1',
        displayName: 'Nguyễn Văn An',
        generation: 2,
        branchName: 'Chi Trưởng',
      });
      const anonSpouse = makeMember({
        id: 's1',
        displayName: 'Khuyết danh',
        status: 'REMOVED',
        isAnonymous: true,
        isSpouse: true,
      });
      const unit = makeUnit([primary, anonSpouse]);
      const enT = (text: string, params?: Record<string, string | number>) =>
        translate('en', text, params);

      const viLabel = buildMemberAriaLabel({ member: primary, family: unit });
      expect(viLabel).toContain('đang kết hôn');
      expect(viLabel).not.toContain('Khuyết danh');

      const enLabel = buildMemberAriaLabel({ member: primary, family: unit, t: enT });
      expect(enLabel).toContain('gen 2');
      expect(enLabel).toContain('living');
      expect(enLabel).toContain('married');
    });
  });

  describe('shortName, normalizeSearchText, đường dẫn và tầng sâu nhất', () => {
    it('lấy hai từ cuối cho shortName và chuẩn hóa tiếng Việt không dấu', () => {
      expect(shortName('Nguyễn Minh Đức')).toBe('Minh Đức');
      expect(shortName('Nguyễn Văn A')).toBe('Văn A');
      expect(shortName('An')).toBe('An');
      expect(normalizeSearchText('Nguyễn Đời Ba')).toBe('nguyen doi ba');
    });

    it('tìm đường dẫn theo familyId, memberId và xác định tầng đang mở sâu nhất', () => {
      const root = makeUnit([makeMember({ id: 'r1' })], { childCount: 1 });
      const child = makeUnit(
        [makeMember({ id: 'c1' }), makeMember({ id: 'c1s', isSpouse: true })],
        { childCount: 1 },
      );
      const grand = makeUnit([makeMember({ id: 'g1' })], { childCount: 0 });
      const childrenById = { r1: [child], c1: [grand] };

      expect(findFamilyPath(root, 'g1', childrenById)?.map((u) => u.id)).toEqual(['r1', 'c1', 'g1']);
      expect(findFamilyPathByMemberId(root, 'c1s', childrenById)?.map((u) => u.id)).toEqual([
        'r1',
        'c1',
      ]);
      expect(findDeepestExpandedIds(root, childrenById, new Set(['r1', 'c1']))).toEqual(['c1']);
    });
  });
});
