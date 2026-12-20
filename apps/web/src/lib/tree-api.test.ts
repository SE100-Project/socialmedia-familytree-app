import { beforeEach, describe, expect, it } from 'vitest';
import type { BranchView, MemberProfile, Relationship } from './genealogy-api';
import { buildClanTreeIndex, sliceTreeRootFromIndex, type TreeRootResponse } from './tree-api';
import { mockApi, resetMockDb } from '../mocks/handlers';

const now = '2026-10-25T08:00:00.000Z';

function makeProfile(
  overrides: Partial<MemberProfile> & { id: string; fullName: string },
): MemberProfile {
  return {
    clanId: 'clan-1',
    branchId: null,
    accountId: null,
    gender: 'MALE',
    bio: 'Tiểu sử nhạy cảm',
    birthDate: '1950-01-01T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('buildClanTreeIndex & Mock /tree API', () => {
  beforeEach(() => {
    resetMockDb();
  });

  it('che toàn bộ dữ liệu cá nhân của hồ sơ REMOVED thành Khuyết danh (BR-13) và khử trùng cạnh cha-mẹ', () => {
    const branches: BranchView[] = [
      { id: 'b1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 3, branchHead: null },
    ];
    const profiles: MemberProfile[] = [
      makeProfile({
        id: 'p1',
        fullName: 'Cụ Tổ',
        generation: 1,
        status: 'DECEASED',
        deathDate: '1990-05-05T00:00:00.000Z',
        deathCalendar: 'LUNAR',
      }),
      makeProfile({ id: 'p1s', fullName: 'Cụ Bà', gender: 'FEMALE', generation: 1 }),
      makeProfile({
        id: 'p2',
        fullName: 'Tên Thật Bị Xóa',
        branchId: 'b1',
        generation: 2,
        status: 'REMOVED',
        birthDate: '1975-03-03T00:00:00.000Z',
        deathDate: '2020-01-01T00:00:00.000Z',
        accountId: 'acc-1',
      }),
      makeProfile({ id: 'p3', fullName: 'Cháu Đời 3', branchId: 'b1', generation: 3 }),
    ];
    const relationships: Relationship[] = [
      { id: 'r1', type: 'SPOUSE', fromId: 'p1', toId: 'p1s', startDate: null, active: true },
      // Cả cha và mẹ cùng nối tới p2 -> chỉ được xuất hiện 1 lần trong children
      { id: 'r2', type: 'PARENT_CHILD', fromId: 'p1', toId: 'p2', startDate: null, active: true },
      { id: 'r3', type: 'PARENT_CHILD', fromId: 'p1s', toId: 'p2', startDate: null, active: true },
      { id: 'r4', type: 'PARENT_CHILD', fromId: 'p2', toId: 'p3', startDate: null, active: true },
    ];

    const index = buildClanTreeIndex(profiles, relationships, branches, 'clan-1');
    expect(index.rootId).toBe('p1');
    expect(index.childrenByFamilyId['p1']).toHaveLength(1);

    const removedUnit = index.childrenByFamilyId['p1']![0];
    const removedMember = removedUnit.members[0];
    expect(removedMember.id).toBe('p2');
    expect(removedMember.displayName).toBe('Khuyết danh');
    expect(removedMember.isAnonymous).toBe(true);
    expect(removedMember.birthYear).toBeNull();
    expect(removedMember.deathYear).toBeNull();
    expect(removedMember.deathCalendar).toBeNull();
    expect(removedMember.gender).toBeNull();
    expect(removedMember.hasAccount).toBe(false);

    // Liên kết tới đời 3 vẫn được bảo toàn
    expect(index.childrenByFamilyId['p2']?.map((c) => c.id)).toEqual(['p3']);

    const sliced = sliceTreeRootFromIndex(index, undefined, 2);
    expect(sliced.root?.members.map((m) => m.id)).toEqual(['p1', 'p1s']);
    expect(sliced.childrenByFamilyId['p1']?.map((c) => c.id)).toEqual(['p2']);
    expect(sliced.childrenByFamilyId['p2']).toBeUndefined();
    expect(sliced.unconnectedCount).toBe(0);
  });

  it('đếm chính xác hồ sơ chưa nối về gốc cây (unconnectedCount)', () => {
    const profiles: MemberProfile[] = [
      makeProfile({ id: 'p1', fullName: 'Cụ Tổ', generation: 1 }),
      makeProfile({ id: 'p2', fullName: 'Con', generation: 2 }),
      makeProfile({ id: 'isolated', fullName: 'Hồ sơ rời', generation: 2 }),
    ];
    const relationships: Relationship[] = [
      { id: 'r1', type: 'PARENT_CHILD', fromId: 'p1', toId: 'p2', startDate: null, active: true },
    ];

    const index = buildClanTreeIndex(profiles, relationships, [], 'clan-1');
    expect(index.connectedProfiles).toBe(2);
    expect(index.unconnectedCount).toBe(1);
  });

  it('xác định đúng hasAccount từ ProfileListItemDto khi accountId bị lược bỏ (undefined)', () => {
    const profiles: MemberProfile[] = [
      makeProfile({
        id: 'p-unlinked',
        fullName: 'Chưa liên kết',
        accountId: undefined,
        hasAccount: false,
      }),
      makeProfile({
        id: 'p-linked',
        fullName: 'Đã liên kết',
        accountId: undefined,
        hasAccount: true,
      }),
      makeProfile({ id: 'p-no-flag', fullName: 'Không có cả hai cờ', accountId: undefined }),
    ];
    const relationships: Relationship[] = [
      {
        id: 'r1',
        type: 'PARENT_CHILD',
        fromId: 'p-unlinked',
        toId: 'p-linked',
        startDate: null,
        active: true,
      },
      {
        id: 'r2',
        type: 'PARENT_CHILD',
        fromId: 'p-unlinked',
        toId: 'p-no-flag',
        startDate: null,
        active: true,
      },
    ];

    const index = buildClanTreeIndex(profiles, relationships, [], 'clan-1');
    const sliced = sliceTreeRootFromIndex(index, undefined, 2);
    expect(sliced.root?.members[0].hasAccount).toBe(false);
    expect(sliced.childrenByFamilyId['p-unlinked']?.[0].members[0].hasAccount).toBe(true);
    expect(sliced.childrenByFamilyId['p-unlinked']?.[1].members[0].hasAccount).toBe(false);
  });

  it('trả dữ liệu /tree và /tree/:id/children cho thành viên đã liên kết, từ chối 403 nếu chưa gia nhập', async () => {
    const loginHead = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
    });

    const tree = await mockApi<TreeRootResponse>('/tree?depth=2', {}, loginHead.accessToken);
    expect(tree.root?.members[0].displayName).toBe('Nguyễn Phúc Khang');
    expect(tree.root?.members).toHaveLength(2);
    expect(tree.childrenByFamilyId[tree.root!.id]).toHaveLength(2);

    const chiThuRoot = tree.childrenByFamilyId[tree.root!.id].find((u) =>
      u.members.some((m) => m.displayName === 'Nguyễn Phúc Khải'),
    )!;
    const branchRes = await mockApi<{ familyId: string; children: TreeRootResponse['root'][] }>(
      `/tree/${chiThuRoot.id}/children`,
      {},
      loginHead.accessToken,
    );
    expect(branchRes.children.some((c) => c?.members[0].displayName === 'Khuyết danh')).toBe(true);

    // Tài khoản chưa liên kết hồ sơ -> 403 (UC-16 E1)
    resetMockDb({ emptyClan: true });
    const guestLogin = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
    });
    await expect(mockApi('/tree?depth=2', {}, guestLogin.accessToken)).rejects.toMatchObject({
      status: 403,
    });
  });
});
