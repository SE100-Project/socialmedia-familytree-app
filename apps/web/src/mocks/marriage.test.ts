import { beforeEach, describe, expect, it } from 'vitest';
import type { MemberProfile, Relationship } from '../lib/genealogy-api';
import { buildClanTreeIndex } from '../lib/tree-api';
import type { ProfileUpdateRequestView } from '../lib/update-requests-api';
import { mockApi, resetMockDb } from './handlers';

const head = 'mock-token:acc-truong-ho';
const member = 'mock-token:acc-thanh-vien';
const HUNG = '33333333-3333-4333-8333-333333333306';
const NGA = '33333333-3333-4333-8333-333333333313';
const HA = '33333333-3333-4333-8333-333333333314';
const TRANG = '33333333-3333-4333-8333-333333333315';
const DIVORCED_REL = '44444444-4444-4444-8444-444444444412';
const MARRIED_REL = '44444444-4444-4444-8444-444444444413';
const PARENT_REL = '44444444-4444-4444-8444-444444444414';

const send = async (proposed: Record<string, unknown>, subjectId = HUNG) =>
  (
    await mockApi<{ data: ProfileUpdateRequestView }>(
      '/profile-update-requests',
      {
        method: 'POST',
        body: JSON.stringify({ type: 'ADD_RELATIVE', subjectId, proposed, reason: 'Theo giấy tờ' }),
      },
      member,
    )
  ).data;
const approve = (id: string) =>
  mockApi(`/profile-update-requests/${id}/approve`, { method: 'POST', body: '{}' }, head);
const relationships = () => mockApi<Relationship[]>('/relationships', {}, head);

async function hungUnit() {
  const profiles = (await mockApi<{ items: MemberProfile[] }>('/profiles?limit=100', {}, head))
    .items;
  const index = buildClanTreeIndex(profiles, await relationships(), []);
  return { unit: index.unitsById[HUNG], children: index.childrenByFamilyId[HUNG] };
}

beforeEach(() => resetMockDb());

describe('dữ liệu mẫu hôn nhân', () => {
  it('cây có hai người vợ, người đã ly hôn đứng sau, con giữ đủ cha mẹ', async () => {
    const { unit, children } = await hungUnit();
    expect(unit.members.map((m) => [m.id, m.isDivorced])).toEqual([
      [HUNG, false],
      [HA, false],
      [NGA, true],
    ]);
    const trang = children.find((c) => c.id === TRANG)!;
    expect([...trang.parentMemberIds!].sort()).toEqual([HUNG, NGA].sort());
  });

  it('ghi nhận ly hôn chỉ có hiệu lực sau khi duyệt', async () => {
    const request = await send({
      operation: 'RECORD_DIVORCE',
      relationshipId: MARRIED_REL,
      endDate: '2020-01-02',
    });
    expect(request.before).toMatchObject({
      relationship: { fromId: HUNG, toId: HA, endReason: null },
    });
    expect((await hungUnit()).unit.members[1].isDivorced).toBe(false);
    await approve(request.id);
    const rel = (await relationships()).find((r) => r.id === MARRIED_REL)!;
    expect(rel).toMatchObject({
      active: true,
      endReason: 'DIVORCED',
      endDate: '2020-01-02T00:00:00.000Z',
    });
    expect((await hungUnit()).unit.members.slice(1).every((m) => m.isDivorced)).toBe(true);
  });

  it('khôi phục hôn nhân', async () => {
    const request = await send({ operation: 'RESTORE_MARRIAGE', relationshipId: DIVORCED_REL });
    await approve(request.id);
    const rel = (await relationships()).find((r) => r.id === DIVORCED_REL)!;
    expect(rel).toMatchObject({ endReason: null, endDate: null });
  });

  it.each([
    ['RECORD_DIVORCE', DIVORCED_REL, undefined, 409, 'Quan hệ này đã được ghi nhận ly hôn'],
    ['RESTORE_MARRIAGE', MARRIED_REL, undefined, 409, 'Hai người đang có quan hệ hôn nhân'],
    ['RECORD_DIVORCE', PARENT_REL, undefined, 400, 'Chỉ ghi nhận ly hôn cho quan hệ vợ chồng'],
    ['RECORD_DIVORCE', MARRIED_REL, '2001-01-01', 400, 'Ngày ly hôn không được trước ngày kết hôn'],
    [
      'RECORD_DIVORCE',
      MARRIED_REL,
      '2999-01-01',
      400,
      'Ngày ly hôn không được lớn hơn ngày hiện tại',
    ],
  ])('từ chối %s %s %s', async (operation, relationshipId, endDate, status, message) => {
    await expect(
      send({ operation, relationshipId, ...(endDate ? { endDate } : {}) }),
    ).rejects.toMatchObject({ status, message });
  });
});
