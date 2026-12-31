import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as apiModule from './api';
import { genealogyApi, type MemberProfile } from './genealogy-api';
import { mockApi, resetMockDb } from '../mocks/handlers';
import {
  buildProfileDetailView,
  profileDetailApi,
  type ProfileDetailView,
} from './profile-detail-api';

const ID_THUY_TO = '33333333-3333-4333-8333-333333333301';
const ID_TRUONG_HO = '33333333-3333-4333-8333-333333333305';
const ID_TRUONG_CHI = '33333333-3333-4333-8333-333333333306';
const ID_THANH_VIEN = '33333333-3333-4333-8333-333333333307';
const ID_REMOVED = '33333333-3333-4333-8333-333333333311';

async function login(phone: string) {
  const res = await mockApi<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: phone, password: 'Dev@123456' }),
  });
  return res.accessToken;
}

describe('Profile Detail & Privacy Filtering (UC-18 / FR-53 / BR-13)', () => {
  beforeEach(() => {
    resetMockDb();
  });

  it('chủ hồ sơ luôn xem được toàn bộ trường của mình kể cả mức PRIVATE', async () => {
    const memberToken = await login('0901000003');
    const detail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_THANH_VIEN}/detail`,
      {},
      memberToken,
    );

    expect(detail.isOwner).toBe(true);
    expect(detail.contact.phone).toMatchObject({
      state: 'VISIBLE',
      value: '0901000003',
      scope: 'PRIVATE',
    });
    expect(detail.contact.address).toMatchObject({
      state: 'VISIBLE',
      value: '88 Trần Phú, Đà Nẵng',
      scope: 'BRANCH',
    });
  });

  it('cùng chi xem được trường BRANCH nhưng bị che trường PRIVATE và không rò rỉ dữ liệu thô', async () => {
    const headToken = await login('0901000001'); // Chi Trưởng
    const detail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_TRUONG_CHI}/detail`, // Chi Trưởng
      {},
      headToken,
    );

    expect(detail.isOwner).toBe(false);
    expect(detail.contact.phone).toMatchObject({
      state: 'VISIBLE',
      value: '0901000002',
    });
    expect(detail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
    expect(detail.contact.address.value).toBeNull();
    expect(detail.contact.address.hiddenMessage).toContain('riêng tư');
    expect(JSON.stringify(detail)).not.toContain('45 Lê Lợi');
  });

  it('người chi khác chỉ xem được trường CLAN, bị che trường BRANCH và PRIVATE', async () => {
    const memberToken = await login('0901000003'); // Chi Thứ

    const headDetail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_TRUONG_HO}/detail`, // Chi Trưởng: phone=CLAN, address=BRANCH
      {},
      memberToken,
    );
    expect(headDetail.contact.phone).toMatchObject({
      state: 'VISIBLE',
      value: '0901000001',
    });
    expect(headDetail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
    expect(headDetail.contact.address.value).toBeNull();
    expect(JSON.stringify(headDetail)).not.toContain('12 Nguyễn Huệ');

    const branchHeadDetail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_TRUONG_CHI}/detail`, // Chi Trưởng: phone=BRANCH, address=PRIVATE
      {},
      memberToken,
    );
    expect(branchHeadDetail.contact.phone.state).toBe('HIDDEN_BY_PRIVACY');
    expect(branchHeadDetail.contact.phone.value).toBeNull();
    expect(branchHeadDetail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
    expect(branchHeadDetail.contact.address.value).toBeNull();

    const serialized = JSON.stringify(branchHeadDetail);
    expect(serialized).not.toContain('0901000002');
    expect(serialized).not.toContain('45 Lê Lợi');
  });

  it('hồ sơ REMOVED hiển thị Khuyết danh, giữ quan hệ trực hệ và tuyệt đối không lộ dữ liệu nhạy cảm', async () => {
    const headToken = await login('0901000001');
    const detail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_REMOVED}/detail`,
      {},
      headToken,
    );

    expect(detail.displayName).toBe('Khuyết danh');
    expect(detail.isAnonymous).toBe(true);
    expect(detail.bio).toBeNull();
    expect(detail.birthDate).toBeNull();
    expect(detail.contact.phone.state).toBe('HIDDEN_BY_PRIVACY');
    expect(detail.contact.phone.value).toBeNull();
    expect(detail.contact.address.state).toBe('HIDDEN_BY_PRIVACY');
    expect(detail.contact.address.value).toBeNull();
    expect(detail.relations.parents.length).toBeGreaterThan(0);
    expect(detail.relations.children.length).toBeGreaterThan(0);

    const serialized = JSON.stringify(detail);
    expect(serialized).not.toContain('0999888777');
    expect(serialized).not.toContain('Địa chỉ bí mật');
    expect(serialized).not.toContain('Hồ sơ trung gian đã xóa mềm');
  });

  it('hồ sơ DECEASED hiển thị ngày giỗ và không giả lập thông tin liên hệ; tài khoản chưa gia nhập bị chặn 403', async () => {
    const headToken = await login('0901000001');
    const deceasedDetail = await mockApi<ProfileDetailView>(
      `/profiles/${ID_THUY_TO}/detail`,
      {},
      headToken,
    );

    expect(deceasedDetail.status).toBe('DECEASED');
    expect(deceasedDetail.contact.phone.state).toBe('NOT_PROVIDED');
    expect(deceasedDetail.contact.address.state).toBe('NOT_PROVIDED');
    expect(deceasedDetail.events.some((e) => e.kind === 'ANNIVERSARY')).toBe(true);

    resetMockDb({ emptyClan: true });
    const guestToken = await login('0901000099');
    await expect(
      mockApi(`/profiles/${ID_THUY_TO}/detail`, {}, guestToken),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('không rò rỉ trạng thái rỗng/có dữ liệu cho người ngoài phạm vi và không gắn nhãn Âm lịch cho ngày giỗ dương', () => {
    const view = buildProfileDetailView({
      target: {
        id: 'p-target',
        clanId: 'clan-1',
        branchId: 'b-1',
        accountId: 'acc-1',
        fullName: 'Người Bị Ẩn',
        gender: 'MALE',
        bio: null,
        birthDate: null,
        deathDate: null,
        deathCalendar: null,
        status: 'ALIVE',
        generation: 2,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      viewerProfileId: 'p-viewer',
      viewerBranchId: 'b-2',
      relationships: [],
      allProfiles: [],
      branches: [],
      contact: {
        phone: null,
        address: '',
        phoneScope: 'BRANCH',
        addressScope: 'PRIVATE',
      },
    });
    expect(view.contact.phone.state).toBe('HIDDEN_BY_PRIVACY');
    expect(view.contact.address.state).toBe('HIDDEN_BY_PRIVACY');

    const lunarDeceasedView = buildProfileDetailView({
      target: {
        id: 'p-deceased',
        clanId: 'clan-1',
        branchId: null,
        accountId: null,
        fullName: 'Cụ Tổ',
        gender: 'MALE',
        bio: null,
        birthDate: null,
        deathDate: '1990-05-05T00:00:00.000Z',
        deathCalendar: 'LUNAR',
        status: 'DECEASED',
        generation: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      viewerProfileId: null,
      viewerBranchId: null,
      relationships: [],
      allProfiles: [],
      branches: [],
      contact: null,
    });
    const anniversary = lunarDeceasedView.events.find((e) => e.kind === 'ANNIVERSARY');
    expect(anniversary?.calendarType).toBeNull();
  });

  it('truyền tham số cursor qua nhiều trang trong fetchAllProfilesForDetailFallback khi endpoint /detail chưa tồn tại', async () => {
    const p1: MemberProfile = {
      id: 'p-1',
      clanId: 'clan-1',
      branchId: 'b-1',
      accountId: null,
      fullName: 'Người Trang 1',
      gender: 'MALE',
      bio: null,
      birthDate: null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const p2: MemberProfile = {
      ...p1,
      id: 'p-2',
      fullName: 'Người Trang 2',
      generation: 2,
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'Cannot GET /api/profiles/p-1/detail' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const getProfileSpy = vi.spyOn(genealogyApi, 'getProfile').mockResolvedValueOnce(p1);
    const listRelSpy = vi
      .spyOn(genealogyApi, 'listRelationships')
      .mockResolvedValueOnce([
        { id: 'r-1', type: 'PARENT_CHILD', fromId: 'p-1', toId: 'p-2', startDate: null, active: true },
      ]);
    const listProfilesSpy = vi
      .spyOn(genealogyApi, 'listProfiles')
      .mockResolvedValueOnce({ items: [p1], nextCursor: 'cursor-page-2' })
      .mockResolvedValueOnce({ items: [p2], nextCursor: null });
    const listBranchesSpy = vi
      .spyOn(genealogyApi, 'listBranches')
      .mockResolvedValueOnce({ items: [], nextCursor: null });

    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token');
    try {
      const detail = await profileDetailApi.getProfileDetail('p-1', { profileId: 'p-2' });
      expect(listProfilesSpy).toHaveBeenNthCalledWith(1, { limit: 100 });
      expect(listProfilesSpy).toHaveBeenNthCalledWith(2, { limit: 100, cursor: 'cursor-page-2' });
      expect(detail.relations.children.map((c) => c.id)).toEqual(['p-2']);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(getProfileSpy).toHaveBeenCalledWith('p-1');
      expect(listRelSpy).toHaveBeenCalledWith('p-1');
      expect(listBranchesSpy).toHaveBeenCalledWith(50);
    } finally {
      vi.unstubAllEnvs();
      apiModule.setToken(null);
      vi.restoreAllMocks();
    }
  });

  it('vợ đã ly hôn đứng sau vợ hiện tại, có cờ isDivorced', async () => {
    const token = await login('0901000003');
    const detail = await mockApi<ProfileDetailView>(`/profiles/${ID_TRUONG_CHI}/detail`, {}, token);
    expect(detail.relations.spouses.map((s) => [s.displayName, s.isDivorced])).toEqual([
      ['Lê Thanh Hà', false],
      ['Trịnh Thu Nga', true],
    ]);
  });
});
