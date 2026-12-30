import { describe, expect, it } from 'vitest';
import { translate } from '../../lib/i18n';
import { joinRelationText } from './join-relation';

describe('joinRelationText', () => {
  const tVi = (text: string, params?: Record<string, string | number>) =>
    translate('vi', text, params);
  const tEn = (text: string, params?: Record<string, string | number>) =>
    translate('en', text, params);

  it('ghép nhãn đã dịch và tên người thân cho ba loại quan hệ có cấu trúc', () => {
    expect(
      joinRelationText(tVi, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'CHILD_OF',
        relativeName: 'Nguyễn Phúc Khải',
        declaredRelation: 'Là con của Nguyễn Phúc Khải',
      }),
    ).toBe('Là con của Nguyễn Phúc Khải');

    expect(
      joinRelationText(tEn, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'CHILD_OF',
        relativeName: 'Nguyễn Phúc Khải',
        declaredRelation: 'Là con của Nguyễn Phúc Khải',
      }),
    ).toBe('Child of Nguyễn Phúc Khải');

    expect(
      joinRelationText(tEn, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'PARENT_OF',
        relativeName: 'Nguyễn Thảo Vy',
        declaredRelation: null,
      }),
    ).toBe('Parent of Nguyễn Thảo Vy');

    expect(
      joinRelationText(tEn, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'SPOUSE_OF',
        relativeName: 'Trần Thị Lan',
        declaredRelation: null,
      }),
    ).toBe('Spouse of Trần Thị Lan');
  });

  it('theo mã tài khoản không có tên người thân thì dùng "người thân này" và dịch sang tiếng Anh', () => {
    const req = {
      kind: 'BY_ACCOUNT_CODE' as const,
      relationKind: 'CHILD_OF' as const,
      relativeName: null,
      declaredRelation: 'Là con của người thân (ACC00002)',
    };
    expect(joinRelationText(tVi, req)).toBe('Là con của người thân này');
    expect(joinRelationText(tEn, req)).toBe('Child of this relative');
  });

  it('trả về declaredRelation đã bỏ khoảng trắng cho OTHER, và null khi rỗng', () => {
    expect(
      joinRelationText(tEn, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'OTHER',
        relativeName: null,
        declaredRelation: '  Cháu nội ông Bình  ',
      }),
    ).toBe('Cháu nội ông Bình');

    expect(
      joinRelationText(tVi, {
        kind: 'BY_CLAN_CODE',
        relationKind: 'OTHER',
        relativeName: null,
        declaredRelation: '   ',
      }),
    ).toBeNull();
  });

  it('hỗ trợ dữ liệu cũ không có relationKind (null hoặc thiếu)', () => {
    expect(
      joinRelationText(tVi, {
        kind: 'BY_CLAN_CODE',
        relationKind: null,
        relativeName: null,
        declaredRelation: ' Cháu ngoại ',
      }),
    ).toBe('Cháu ngoại');

    expect(
      joinRelationText(tEn, {
        kind: 'BY_CLAN_CODE',
        declaredRelation: null,
      }),
    ).toBeNull();
  });
});
