import { beforeEach, expect, it } from 'vitest';
import { mockApi, resetMockDb } from './handlers';
import type { Candidates, Invitation } from '../lib/invitations';
import type { Me } from '../lib/me';
const head = 'mock-token:acc-truong-ho',
  branch = 'mock-token:acc-truong-chi',
  member = 'mock-token:acc-thanh-vien',
  target = 'mock-token:acc-moi';
const options = (token: string) => mockApi<Candidates>('/invitations/candidates', {}, token);
const send = (token: string, targetProfileId: string, targetId = 'acc-moi') =>
  mockApi<Invitation>(
    '/invitations',
    { method: 'POST', body: JSON.stringify({ targetId, targetProfileId }) },
    token,
  );
const respond = (id: string, token = target, decision = 'accept') =>
  mockApi<Invitation>('/invitations/' + id + '/' + decision, { method: 'POST' }, token);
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
  const profileId = (await options(branch)).profiles[0].id;
  const invite = await send(branch, profileId);
  await respond(invite.id);
  await expect(mockApi('/join-requests?status=CANCELLED', {}, head)).resolves.toHaveLength(1);
  await expect(mockApi('/invitations', {}, target)).resolves.toEqual([]);
  const remaining = await options(head);
  expect(remaining.accounts.some((a) => a.id === invite.targetId)).toBe(false);
  expect(remaining.profiles.some((p) => p.id === profileId)).toBe(false);
});

it('UC-06 giới hạn hồ sơ theo chi và chỉ cho người quản lý mời', async () => {
  const all = await options(head),
    own = await options(branch);
  expect(all.accounts.map((a) => a.id)).toEqual(['acc-moi']);
  expect(all.profiles).toHaveLength(2);
  expect(own.profiles).toHaveLength(1);
  const other = all.profiles.find((p) => p.id !== own.profiles[0].id)!;
  await expect(options(member)).rejects.toMatchObject({ status: 403 });
  await expect(send(branch, other.id)).rejects.toMatchObject({ status: 403 });
  await expect(send(head, other.id, 'acc-thanh-vien')).rejects.toMatchObject({ status: 409 });
});
it('UC-06 chỉ người nhận được phản hồi, từ chối không liên kết hồ sơ', async () => {
  const p = (await options(branch)).profiles[0].id;
  const invite = await send(branch, p);
  await expect(send(branch, p)).rejects.toMatchObject({ status: 409 });
  await expect(mockApi('/invitations', {}, target)).resolves.toEqual([invite]);
  await expect(mockApi('/invitations', {}, member)).resolves.toEqual([]);
  await expect(respond(invite.id, member)).rejects.toMatchObject({ status: 404 });
  await expect(respond(invite.id, target, 'reject')).resolves.toMatchObject({ status: 'REJECTED' });
  await expect(respond(invite.id)).rejects.toMatchObject({ status: 409 });
  await expect(mockApi('/auth/me', {}, target)).resolves.toMatchObject({ profileId: null });
});
it('UC-06 cập nhật /auth/me và báo 409 khi hồ sơ đã có chủ', async () => {
  const second = await mockApi<{ id: string }>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ phone: '0901000088', password: 'Dev@123456' }),
  });
  const p = (await options(head)).profiles[0].id;
  const first = await send(head, p),
    competing = await send(head, p, second.id);
  await expect(mockApi('/auth/me', {}, target)).resolves.toMatchObject({ profileId: null });
  await respond(first.id);
  const me = await mockApi<Me>('/auth/me', {}, target);
  expect(me.profileId).toBe(p);
  expect(me.profileLinks).toEqual([{ profileId: p, clanId: me.clanId }]);
  await expect(respond(competing.id, 'mock-token:' + second.id)).rejects.toMatchObject({
    status: 409,
  });
  await expect(send(head, p, second.id)).rejects.toMatchObject({ status: 409 });
});
