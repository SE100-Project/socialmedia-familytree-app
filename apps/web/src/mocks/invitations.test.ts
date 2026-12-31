import { beforeEach, expect, it } from 'vitest';
import { mockApi, resetMockDb } from './handlers';
import type { PaginatedResult } from '../lib/genealogy-api';
import type { Invitation } from '../lib/invitations';
import type { Me } from '../lib/me';
const head = 'mock-token:acc-truong-ho',
  branch = 'mock-token:acc-truong-chi',
  member = 'mock-token:acc-thanh-vien',
  target = 'mock-token:acc-moi';
const own = '33333333-3333-4333-8333-333333333308',
  other = '33333333-3333-4333-8333-333333333304';
const send = async (token: string, targetProfileId: string, targetAccountCode = 'ACC00099') =>
  (
    await mockApi<{ data: Invitation }>(
      '/invitations',
      { method: 'POST', body: JSON.stringify({ targetProfileId, targetAccountCode }) },
      token,
    )
  ).data;
const inbox = () => mockApi<PaginatedResult<Invitation>>('/invitations/me', {}, target);
const respond = (id: string, token = target, decision = 'accept') =>
  mockApi<{ message: string }>('/invitations/' + id + '/' + decision, { method: 'POST' }, token);
beforeEach(() => resetMockDb());

it('UC-06 hủy yêu cầu đang chờ khi chấp nhận lời mời và cập nhật danh sách chọn', async () => {
  await mockApi(
    '/join-requests',
    {
      method: 'POST',
      body: JSON.stringify({
        kind: 'BY_CLAN_CODE',
        referenceCode: 'CLAN-NGUYEN-DG',
        declaredRelation: 'Cháu nội',
      }),
    },
    target,
  );
  const first = await send(branch, own, ' acc00099 ');
  const second = await send(head, other);
  await respond(first.id);
  const me = await mockApi<Me>('/auth/me', {}, target);
  expect(me.profileId).toBe(own);
  expect(me.profileLinks).toEqual([{ profileId: own, clanId: me.clanId }]);
  expect((await inbox()).items).toMatchObject([
    { id: second.id, status: 'CANCELLED' },
    { id: first.id, status: 'APPROVED' },
  ]);
  await expect(mockApi('/join-requests?status=CANCELLED', {}, head)).resolves.toMatchObject({
    items: [{ status: 'CANCELLED' }],
  });
  await expect(send(head, own)).rejects.toMatchObject({ status: 409 });
});
it('UC-06 kiểm tra quyền và mã tài khoản', async () => {
  await expect(send(member, own)).rejects.toMatchObject({ status: 403 });
  await expect(send(branch, other)).rejects.toMatchObject({ status: 403 });
  await expect(send(head, own, 'ACC00003')).rejects.toMatchObject({ status: 409 });
  await expect(send(head, own, 'ACC99999')).rejects.toMatchObject({ status: 404 });
});
it('UC-06 từ chối không liên kết hồ sơ', async () => {
  const invite = await send(branch, own);
  await expect(send(branch, own)).rejects.toMatchObject({ status: 409 });
  await expect(respond(invite.id, member)).rejects.toMatchObject({ status: 403 });
  await expect(respond('unknown')).rejects.toMatchObject({ status: 404 });
  await respond(invite.id, target, 'decline');
  expect((await inbox()).items).toMatchObject([{ status: 'REJECTED' }]);
  await expect(respond(invite.id)).rejects.toMatchObject({ status: 409 });
  await expect(mockApi('/auth/me', {}, target)).resolves.toMatchObject({ profileId: null });
});
it('UC-06 phân trang và hủy lời mời', async () => {
  const a = await send(head, own),
    b = await send(head, other);
  await expect(mockApi('/invitations?limit=1', {}, head)).resolves.toMatchObject({
    items: [{ id: b.id }],
    nextCursor: b.id,
  });
  await expect(mockApi('/invitations?limit=1&cursor=' + b.id, {}, head)).resolves.toMatchObject({
    items: [{ id: a.id }],
    nextCursor: null,
  });
  await expect(respond(a.id, target, 'cancel')).rejects.toMatchObject({ status: 403 });
  await respond(a.id, head, 'cancel');
  await expect(respond(a.id)).rejects.toMatchObject({ status: 409 });
  expect((await send(head, own)).status).toBe('PENDING');
});
it('UC-06 GET /invitations/me có senderName là tên người mời', async () => {
  const invite = await send(branch, own);
  expect((await inbox()).items).toMatchObject([
    { id: invite.id, senderName: 'Nguyễn Quốc Hưng' },
  ]);
});
