import { describe, expect, it } from 'vitest';
import type { JoinRequestInboxItem, MemberProfile } from '../../lib/genealogy-api';
import {
  autoProfileId,
  buildApproval,
  buildRejectReason,
  compareWithProfile,
  defaultBranch,
  eligibleProfiles,
  formatStructuredRelation,
  requesterNote,
  initialDraft,
  matchScore,
  relativeCandidates,
  suggestedProfiles,
} from './join-model';

const t = (text: string, params?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? ''));

function makeRequest(overrides: Partial<JoinRequestInboxItem> = {}): JoinRequestInboxItem {
  return {
    id: 'jr-1',
    requesterId: 'acc-9',
    kind: 'BY_CLAN_CODE',
    referenceCode: 'NGUYEN',
    relationKind: 'CHILD_OF',
    relativeName: null,
    declaredRelation: null,
    targetProfileId: null,
    status: 'PENDING',
    createdAt: '2026-12-20T03:00:00.000Z',
    requester: {
      id: 'acc-9',
      accountCode: 'TV0009',
      displayName: 'Nguyễn Thảo Vy',
      phone: null,
      email: null,
      status: 'ACTIVE',
      createdAt: '2026-12-19T03:00:00.000Z',
      gender: 'FEMALE',
      birthDate: '2001-09-15',
    },
    targetScope: { clanId: 'clan-1', branchId: null },
    ...overrides,
  };
}

const makeProfile = (id: string, overrides: Partial<MemberProfile> = {}) =>
  ({
    id,
    clanId: 'clan-1',
    branchId: 'br-1',
    accountId: null,
    hasAccount: false,
    fullName: 'Nguyễn Thảo Vy',
    gender: 'FEMALE',
    birthDate: '2001-09-15',
    status: 'ALIVE',
    generation: 4,
    ...overrides,
  }) as MemberProfile;

const head = { clanHead: true, managedBranchIds: [] };
const branchHead = { clanHead: false, managedBranchIds: ['br-1'] };

describe('gợi ý hồ sơ', () => {
  const request = makeRequest();
  const twin = makeProfile('p-twin');
  const sameName = makeProfile('p-name', { birthDate: '1998-01-01', gender: 'MALE' });
  const linked = makeProfile('p-linked', { hasAccount: true });
  const dead = makeProfile('p-dead', { status: 'DECEASED' });
  const otherClan = makeProfile('p-clan', { clanId: 'clan-2' });
  const stranger = makeProfile('p-other', { fullName: 'Trần An', birthDate: null });

  it('chỉ lấy hồ sơ còn sống, chưa có tài khoản, đúng họ; trùng nhất lên đầu', () => {
    const list = eligibleProfiles(request, [stranger, sameName, linked, dead, otherClan, twin]);
    expect(list.map((profile) => profile.id)).toEqual(['p-twin', 'p-name', 'p-other']);
    expect(suggestedProfiles(request, list).map((profile) => profile.id)).toEqual([
      'p-twin',
      'p-name',
    ]);
    expect(matchScore(request, twin)).toBe(5.5);
  });

  it('đơn đã có chi thì chỉ lấy hồ sơ chi đó', () => {
    const scoped = makeRequest({ targetScope: { clanId: 'clan-1', branchId: 'br-2' } });
    expect(eligibleProfiles(scoped, [twin])).toEqual([]);
  });

  it('chọn sẵn khi có đúng một hồ sơ trùng cả tên lẫn ngày sinh', () => {
    expect(autoProfileId(request, [twin, sameName])).toBe('p-twin');
    expect(autoProfileId(request, [twin, makeProfile('p-twin-2')])).toBe('');
    expect(autoProfileId(request, [sameName])).toBe('');
  });
});

describe('người thân và giá trị điền sẵn', () => {
  it('Trưởng chi chỉ thấy người trong chi mình', () => {
    const list = [
      makeProfile('a'),
      makeProfile('b', { branchId: 'br-2' }),
      makeProfile('c', { status: 'REMOVED' }),
    ];
    expect(relativeCandidates(makeRequest(), list, branchHead).map((p) => p.id)).toEqual(['a']);
    expect(relativeCandidates(makeRequest(), list, head).map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('chỉ điền sẵn người thân mà người duyệt dùng được', () => {
    const relative = (branchId: string | null, status: 'ALIVE' | 'REMOVED' = 'ALIVE') =>
      makeRequest({
        relativeProfileId: 'rel-1',
        relativeProfile: {
          id: 'rel-1',
          fullName: 'Nguyễn Minh Quân',
          gender: 'MALE',
          generation: 3,
          branchId,
          status,
        },
      });
    expect(initialDraft(relative('br-1'), branchHead).relativeId).toBe('rel-1');
    expect(initialDraft(relative('br-2'), branchHead).relativeId).toBe('');
    expect(initialDraft(relative(null), branchHead).relativeId).toBe('');
    expect(initialDraft(relative(null), head).relativeId).toBe('rel-1');
    expect(initialDraft(relative('br-1', 'REMOVED'), head).relativeId).toBe('');
    expect(initialDraft(makeRequest({ relationKind: 'OTHER' }), head)).toMatchObject({
      placementMode: '',
      relation: 'CHILD_OF',
    });
  });

  it('chi mặc định: chi của đơn, rồi chi của người thân khi nối vào cây', () => {
    const scoped = makeRequest({ targetScope: { clanId: 'clan-1', branchId: 'br-1' } });
    expect(defaultBranch(scoped, 'CONNECT', 'br-2')).toEqual({
      branchId: 'br-1',
      fromRelative: false,
    });
    expect(defaultBranch(makeRequest(), 'CONNECT', 'br-2')).toEqual({
      branchId: 'br-2',
      fromRelative: true,
    });
    expect(defaultBranch(makeRequest(), 'UNDETERMINED', 'br-2').branchId).toBe('');
  });

  it('quan hệ đã khai không lộ tên hồ sơ đã gỡ', () => {
    const relativeProfile = {
      id: 'rel-1',
      fullName: 'Nguyễn Minh Quân',
      gender: null,
      generation: 3,
      branchId: null,
      status: 'ALIVE' as const,
    };
    expect(formatStructuredRelation(t, makeRequest({ relativeProfile }))).toBe(
      'Là con của Nguyễn Minh Quân, đời 3',
    );
    expect(
      formatStructuredRelation(
        t,
        makeRequest({ relativeProfile: { ...relativeProfile, status: 'REMOVED' } }),
      ),
    ).toBe('Là con của Khuyết danh');
    expect(formatStructuredRelation(t, makeRequest({ relationKind: 'OTHER' }))).toBe(
      'Không khai quan hệ',
    );
  });
});

describe('requesterNote', () => {
  it('bỏ câu máy chủ tự ghép, giữ lời người xin viết', () => {
    const note = (declaredRelation: string | null, relationKind = 'CHILD_OF' as const) =>
      requesterNote(makeRequest({ relationKind, declaredRelation }));
    expect(note('Là con của Nguyễn Văn Bình')).toBeUndefined();
    expect(note('Cháu ở Hải Phòng, nhờ bác duyệt giúp')).toBe(
      'Cháu ở Hải Phòng, nhờ bác duyệt giúp',
    );
    expect(note('  ')).toBeUndefined();
    expect(
      requesterNote(makeRequest({ relationKind: 'OTHER', declaredRelation: 'Cháu họ' })),
    ).toBeUndefined();
  });
});

describe('buildApproval', () => {
  const draft = initialDraft(makeRequest(), head);
  const base = { profileId: 'p-1', draft, branchId: 'br-1', alreadyPlaced: false } as const;

  it('nối vào cây thì không gửi đời', () => {
    const result = buildApproval({
      ...base,
      mode: 'new',
      draft: { ...draft, relativeId: 'rel-1', generation: '7' },
    });
    expect(result).toEqual({
      ok: true,
      payload: {
        newProfileData: {
          fullName: 'Nguyễn Thảo Vy',
          gender: 'FEMALE',
          birthDate: '2001-09-15',
          branchId: 'br-1',
        },
        placement: { mode: 'CONNECT', relation: 'CHILD_OF', relativeProfileId: 'rel-1' },
      },
    });
  });

  it('chưa xác định vị trí thì gửi đời và kiểm tra khoảng 1 đến 50', () => {
    const undetermined = { ...draft, placementMode: 'UNDETERMINED' as const };
    const run = (generation: string) =>
      buildApproval({ ...base, mode: 'new', draft: { ...undetermined, generation } });
    expect(run('4')).toMatchObject({ ok: true, payload: { newProfileData: { generation: 4 } } });
    for (const bad of ['0', '51', '2.5']) {
      expect(run(bad)).toMatchObject({ ok: false, field: 'generation' });
    }
  });

  it('hồ sơ đã có chỗ thì không gửi vị trí; thiếu dữ liệu thì chỉ đúng ô', () => {
    expect(
      buildApproval({
        ...base,
        mode: 'existing',
        alreadyPlaced: true,
        draft: { ...draft, note: ' Đã gọi điện ' },
      }),
    ).toEqual({ ok: true, payload: { profileId: 'p-1', reason: 'Đã gọi điện' } });
    expect(buildApproval({ ...base, mode: 'existing', profileId: '' })).toMatchObject({
      field: 'profile',
    });
    expect(buildApproval({ ...base, mode: 'existing' })).toMatchObject({ field: 'relative' });
    expect(
      buildApproval({ ...base, mode: 'existing', draft: { ...draft, relativeId: 'p-1' } }),
    ).toMatchObject({ ok: false, field: 'relative' });
    expect(
      buildApproval({ ...base, mode: 'new', draft: { ...draft, placementMode: '' } }),
    ).toMatchObject({ field: 'placement' });
    expect(
      buildApproval({ ...base, mode: 'new', draft: { ...draft, fullName: ' ' } }),
    ).toMatchObject({ field: 'name' });
  });
});

describe('so khớp và lý do từ chối', () => {
  it('chỉ đếm dòng cả hai bên có dữ liệu', () => {
    const result = compareWithProfile(
      t,
      makeRequest(),
      makeProfile('p', { fullName: 'Nguyễn Thảo Vy', gender: 'MALE', birthDate: null }),
    );
    expect(result.rows.map((row) => row.state)).toEqual(['same', 'different', 'missing']);
    expect([result.matched, result.comparable]).toEqual([1, 2]);
  });

  it('ghép mục chọn nhanh với phần nói rõ', () => {
    expect(buildRejectReason('Trùng đơn', '')).toBe('Trùng đơn');
    expect(buildRejectReason('', ' Sai năm sinh ')).toBe('Sai năm sinh');
    expect(buildRejectReason('Thông tin không khớp', 'Sai năm sinh')).toBe(
      'Thông tin không khớp. Sai năm sinh',
    );
    expect(buildRejectReason('', '  ')).toBe('');
  });
});
