import { describe, expect, it } from 'vitest';
import type { MemberProfile } from '../../../lib/genealogy-api';
import { translate } from '../../../lib/i18n';
import type { ProfileUpdateRequestView } from '../../../lib/update-requests-api';
import {
  getApproverRole,
  getDiffRows,
  getRequestTitle,
  justRepliedToMoreInfo,
  needsMoreInfo,
  parseMessage,
} from './request-model';

const CLAN_ID = '11111111-1111-1111-1111-111111111111';
const BRANCH_ID = '22222222-2222-2222-2222-222222222222';
const PROFILE_A_ID = '33333333-3333-3333-3333-333333333333';
const PROFILE_B_ID = '44444444-4444-4444-4444-444444444444';
const REMOVED_ID = '55555555-5555-5555-5555-555555555555';
const UNKNOWN_UUID = '99999999-9999-9999-9999-999999999999';

const tVi = (text: string, params?: Record<string, string | number>) => translate('vi', text, params);

const profileA: MemberProfile = {
  id: PROFILE_A_ID,
  clanId: CLAN_ID,
  branchId: BRANCH_ID,
  fullName: 'Nguyễn Minh Đức',
  gender: 'MALE',
  birthDate: '1995-03-10T00:00:00.000Z',
  deathDate: null,
  deathCalendar: null,
  status: 'ALIVE',
  generation: 4,
  bio: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const profileB: MemberProfile = {
  ...profileA,
  id: PROFILE_B_ID,
  fullName: 'Phạm Ngọc Linh',
  gender: 'FEMALE',
  birthDate: '1997-08-20T00:00:00.000Z',
};

const removedProfile: MemberProfile = {
  ...profileA,
  id: REMOVED_ID,
  fullName: 'Khuyết danh',
  status: 'REMOVED',
};

const profileById = new Map<string, MemberProfile>([
  [profileA.id, profileA],
  [profileB.id, profileB],
  [removedProfile.id, removedProfile],
]);

const branchNameById = new Map<string, string>([[BRANCH_ID, 'Chi Trưởng']]);

function makeRequest(overrides: Partial<ProfileUpdateRequestView>): ProfileUpdateRequestView {
  return {
    id: 'req-1',
    clanId: CLAN_ID,
    branchId: BRANCH_ID,
    requesterId: 'acc-1',
    type: 'EDIT_PROFILE',
    subjectId: PROFILE_A_ID,
    before: null,
    proposed: {},
    reason: 'Lý do',
    status: 'PENDING',
    createdAt: '2026-12-22T08:00:00.000Z',
    messages: [],
    decision: null,
    ...overrides,
  };
}

describe('request-model', () => {
  it('tạo tiêu đề đúng cho từng loại đề nghị và không bao giờ lộ UUID', () => {
    expect(
      getRequestTitle(
        makeRequest({
          type: 'ADD_CHILD',
          proposed: { profile: { fullName: 'Nguyễn Gia An', gender: 'FEMALE' } },
        }),
        profileById,
        tVi,
      ),
    ).toBe('Thêm con: Nguyễn Gia An');

    expect(
      getRequestTitle(
        makeRequest({
          type: 'ADD_SPOUSE',
          proposed: { profile: { fullName: 'Phạm Ngọc Linh', gender: 'FEMALE' } },
        }),
        profileById,
        tVi,
      ),
    ).toBe('Thêm vợ hoặc chồng: Phạm Ngọc Linh');

    expect(
      getRequestTitle(
        makeRequest({
          type: 'ADD_RELATIVE',
          subjectId: null,
          proposed: { operation: 'CREATE_PROFILE', profile: { fullName: 'Nguyễn Tuấn Anh' } },
        }),
        profileById,
        tVi,
      ),
    ).toBe('Bổ sung người thân: Nguyễn Tuấn Anh');

    expect(
      getRequestTitle(
        makeRequest({
          type: 'ADD_RELATIVE',
          proposed: {
            operation: 'CREATE_RELATIONSHIP',
            relationship: { type: 'SPOUSE', fromId: PROFILE_A_ID, toId: PROFILE_B_ID },
          },
        }),
        profileById,
        tVi,
      ),
    ).toBe('Nối quan hệ: Nguyễn Minh Đức và Phạm Ngọc Linh');

    expect(
      getRequestTitle(makeRequest({ type: 'EDIT_PROFILE', subjectId: PROFILE_A_ID }), profileById, tVi),
    ).toBe('Sửa hồ sơ: Nguyễn Minh Đức');

    expect(
      getRequestTitle(
        makeRequest({ type: 'MARK_DECEASED', subjectId: PROFILE_B_ID }),
        profileById,
        tVi,
      ),
    ).toBe('Ghi nhận đã mất: Phạm Ngọc Linh');

    expect(
      getRequestTitle(
        makeRequest({ type: 'REMOVE_PROFILE', subjectId: REMOVED_ID }),
        profileById,
        tVi,
      ),
    ).toBe('Ẩn hồ sơ: Khuyết danh');

    // Khi hồ sơ không có trong profileById lẫn before, chỉ ghi loại, tuyệt đối không hiện UUID
    const unknownTitle = getRequestTitle(
      makeRequest({ type: 'EDIT_PROFILE', subjectId: UNKNOWN_UUID, before: null }),
      profileById,
      tVi,
    );
    expect(unknownTitle).toBe('Sửa hồ sơ');
    expect(unknownTitle).not.toContain(UNKNOWN_UUID);

    // Nối quan hệ với hai UUID không tra được cũng không lộ UUID
    const unknownRelTitle = getRequestTitle(
      makeRequest({
        type: 'ADD_RELATIVE',
        subjectId: UNKNOWN_UUID,
        proposed: {
          operation: 'CREATE_RELATIONSHIP',
          relationship: { type: 'PARENT_CHILD', fromId: UNKNOWN_UUID, toId: '88888888-8888-8888-8888-888888888888' },
        },
      }),
      profileById,
      tVi,
    );
    expect(unknownRelTitle).toBe('Nối quan hệ');
    expect(unknownRelTitle).not.toContain(UNKNOWN_UUID);
  });

  it('tạo bảng thay đổi cho ADD_CHILD, ADD_SPOUSE, định dạng ngày dd/mm/yyyy, bỏ khóa lạ và đối tượng', () => {
    const childRows = getDiffRows(
      makeRequest({
        type: 'ADD_CHILD',
        subjectId: PROFILE_A_ID,
        proposed: {
          profile: {
            fullName: 'Nguyễn Gia An',
            gender: 'FEMALE',
            birthDate: '2026-12-18',
            branchId: UNKNOWN_UUID,
            unknownField: 'should-skip',
            nestedObj: { a: 1 },
          },
        },
      }),
      profileById,
      branchNameById,
      tVi,
    );

    expect(childRows.map((r) => [r.field, r.label, r.afterVal])).toEqual([
      ['fullName', 'Họ và tên', 'Nguyễn Gia An'],
      ['gender', 'Giới tính', 'Nữ'],
      ['birthDate', 'Ngày sinh', '18/12/2026'],
      ['branchId', 'Thuộc chi', 'Chi khác'],
    ]);

    const spouseRows = getDiffRows(
      makeRequest({
        type: 'ADD_SPOUSE',
        subjectId: PROFILE_A_ID,
        proposed: {
          targetProfileId: PROFILE_B_ID,
          startDate: '2022-05-01T00:00:00.000Z',
        },
      }),
      profileById,
      branchNameById,
      tVi,
    );

    expect(spouseRows.map((r) => [r.field, r.afterVal])).toEqual([
      ['relType', 'Vợ chồng'],
      ['fromId', 'Nguyễn Minh Đức'],
      ['toId', 'Phạm Ngọc Linh'],
      ['startDate', '01/05/2022'],
    ]);
  });

  it('nhận diện needsMoreInfo, parseMessage, justRepliedToMoreInfo và getApproverRole', () => {
    expect(parseMessage('[Yêu cầu bổ sung] Cần ảnh bia mộ')).toEqual({
      isRequestMoreInfo: true,
      text: 'Cần ảnh bia mộ',
    });
    expect(parseMessage('Dạ cháu đã gửi')).toEqual({
      isRequestMoreInfo: false,
      text: 'Dạ cháu đã gửi',
    });

    const reqAsked = makeRequest({
      requesterId: 'acc-sender',
      status: 'PENDING',
      messages: [
        {
          id: 'm1',
          requestId: 'req-1',
          accountId: 'acc-reviewer',
          content: '[Yêu cầu bổ sung] Gửi giấy khai sinh',
          createdAt: '2026-12-22T09:00:00.000Z',
        },
      ],
    });
    expect(needsMoreInfo(reqAsked)).toBe(true);
    expect(justRepliedToMoreInfo(reqAsked)).toBe(false);

    const reqReplied = makeRequest({
      requesterId: 'acc-sender',
      status: 'PENDING',
      messages: [
        ...reqAsked.messages!,
        {
          id: 'm2',
          requestId: 'req-1',
          accountId: 'acc-sender',
          content: 'Cháu bổ sung ngày sinh chính xác là 18/12/2026',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
      ],
    });
    expect(needsMoreInfo(reqReplied)).toBe(false);
    expect(justRepliedToMoreInfo(reqReplied)).toBe(true);

    expect(needsMoreInfo({ ...reqAsked, status: 'APPROVED' })).toBe(false);

    expect(getApproverRole(makeRequest({ branchId: BRANCH_ID, routing: undefined }))).toBe(
      'BRANCH_HEAD',
    );
    expect(getApproverRole(makeRequest({ branchId: null, routing: undefined }))).toBe('CLAN_HEAD');
    expect(
      getApproverRole(
        makeRequest({
          branchId: null,
          routing: {
            clanId: CLAN_ID,
            branchId: null,
            routedToRole: 'BRANCH_HEAD',
            escalated: true,
            escalationReason: null,
          },
        }),
      ),
    ).toBe('BRANCH_HEAD');
  });
});

describe('đề nghị về hôn nhân', () => {
  const marriageRequest = (
    proposed: Record<string, unknown>,
    toId = PROFILE_B_ID,
    endDate: string | null = null,
  ) =>
    ({
      id: 'req-m',
      type: 'ADD_RELATIVE',
      subjectId: PROFILE_A_ID,
      proposed,
      before: { relationship: { fromId: PROFILE_A_ID, toId, startDate: null, endDate } },
    }) as unknown as ProfileUpdateRequestView;
  const divorce = { operation: 'RECORD_DIVORCE', relationshipId: 'r1' };

  it('ghi nhận ly hôn: tiêu đề và bảng thay đổi', () => {
    const req = marriageRequest({ ...divorce, endDate: '2003-05-12' });
    expect(getRequestTitle(req, profileById, tVi)).toBe(
      'Ghi nhận ly hôn: Nguyễn Minh Đức và Phạm Ngọc Linh',
    );
    const rows = getDiffRows(req, profileById, branchNameById, tVi);
    expect(rows.map((r) => [r.label, r.beforeVal, r.afterVal])).toEqual([
      ['Tình trạng hôn nhân', 'Đang kết hôn', 'Đã ly hôn'],
      ['Ngày ly hôn', '—', '12/05/2003'],
    ]);
    const withoutDate = marriageRequest({ ...divorce, endDate: null });
    expect(getDiffRows(withoutDate, profileById, branchNameById, tVi)).toHaveLength(1);
  });

  it('khôi phục hôn nhân, bản tiếng Anh', () => {
    const req = marriageRequest(
      { operation: 'RESTORE_MARRIAGE', relationshipId: 'r1' },
      PROFILE_B_ID,
      '2003-05-12T00:00:00.000Z',
    );
    const tEn = (text: string, params?: Record<string, string | number>) =>
      translate('en', text, params);
    expect(getRequestTitle(req, profileById, tEn)).toBe(
      'Restore marriage: Nguyễn Minh Đức and Phạm Ngọc Linh',
    );
    const rows = getDiffRows(req, profileById, branchNameById, tEn);
    expect(rows.map((r) => [r.beforeVal, r.afterVal])).toEqual([
      ['Divorced', 'Married'],
      ['12/05/2003', '—'],
    ]);
  });

  it('hồ sơ đã ẩn chỉ hiện Khuyết danh', () => {
    expect(getRequestTitle(marriageRequest(divorce, REMOVED_ID), profileById, tVi)).toBe(
      'Ghi nhận ly hôn: Nguyễn Minh Đức và Khuyết danh',
    );
  });
});
