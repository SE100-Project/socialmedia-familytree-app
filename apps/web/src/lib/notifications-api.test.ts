import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from './me';
import {
  formatNotificationRelativeTime,
  getNotificationCategory,
  getNotificationVisualKind,
  groupNotificationsByTime,
  notificationsApi,
  resolveNotificationTarget,
} from './notifications-api';

const baseMember: Me = {
  id: 'acc-member',
  profileId: 'prof-1',
  clanId: 'clan-1',
  roles: [],
  displayName: 'Nguyễn Văn B',
};

const clanHead: Me = {
  ...baseMember,
  id: 'acc-head',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

const branchHead: Me = {
  ...baseMember,
  id: 'acc-branch',
  roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'branch-1' }],
};

const onboardingUser: Me = {
  id: 'acc-new',
  profileId: null,
  clanId: null,
  roles: [],
  displayName: 'Người dùng mới',
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('notifications-api helpers', () => {
  it('resolveNotificationTarget điều hướng đúng theo loại thông báo và vai trò', () => {
    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_CREATED', refType: 'JOIN_REQUEST' }, clanHead),
    ).toEqual({ to: '/join-requests?tab=requests', label: 'Mở hộp duyệt gia nhập' });

    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_CREATED', refType: 'JOIN_REQUEST' }, baseMember),
    ).toBeNull();

    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_APPROVED', refType: 'JOIN_REQUEST' }, onboardingUser),
    ).toEqual({ to: '/onboarding', label: 'Cập nhật trạng thái', shouldRefreshMe: true });

    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_APPROVED', refType: 'JOIN_REQUEST' }, baseMember),
    ).toEqual({ to: '/', label: 'Mở bảng tin' });

    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_REJECTED', refType: 'JOIN_REQUEST' }, onboardingUser),
    ).toEqual({ to: '/onboarding', label: 'Xem trạng thái gia nhập' });

    expect(
      resolveNotificationTarget({ type: 'INVITATION_RECEIVED', refType: 'INVITATION' }, onboardingUser),
    ).toEqual({ to: '/onboarding', label: 'Xem lời mời gia nhập' });

    expect(
      resolveNotificationTarget({ type: 'INVITATION_ACCEPTED', refType: 'INVITATION' }, branchHead),
    ).toEqual({ to: '/join-requests?tab=invite', label: 'Xem danh sách lời mời' });

    expect(
      resolveNotificationTarget(
        { type: 'PROFILE_REQUEST_CREATED', refType: 'PROFILE_UPDATE_REQUEST' },
        branchHead,
      ),
    ).toEqual({ to: '/update-requests?tab=inbox', label: 'Xem đề nghị phả hệ' });

    expect(
      resolveNotificationTarget(
        { type: 'PROFILE_REQUEST_APPROVED', refType: 'PROFILE_UPDATE_REQUEST' },
        baseMember,
      ),
    ).toEqual({ to: '/update-requests?tab=mine', label: 'Xem đề nghị của tôi' });

    expect(
      resolveNotificationTarget({ type: 'EVENT_REMINDER', refType: 'EVENT' }, baseMember),
    ).toEqual({ to: '/', label: 'Xem bảng tin' });

    expect(
      resolveNotificationTarget({ type: 'POST_COMMENTED', refType: 'POST' }, baseMember),
    ).toEqual({ to: '/', label: 'Xem bảng tin' });

    expect(
      resolveNotificationTarget({ type: 'POST_COMMENTED', refType: 'POST' }, onboardingUser),
    ).toBeNull();
  });

  it('formatNotificationRelativeTime định dạng đúng các mốc thời gian tiếng Việt', () => {
    const now = new Date('2026-12-25T12:00:00.000Z');
    expect(formatNotificationRelativeTime('2026-12-25T11:59:30.000Z', now)).toBe('Vừa xong');
    expect(formatNotificationRelativeTime('2026-12-25T11:45:00.000Z', now)).toBe('15 phút trước');
    expect(formatNotificationRelativeTime('2026-12-25T09:00:00.000Z', now)).toBe('3 giờ trước');
    expect(formatNotificationRelativeTime('2026-12-23T12:00:00.000Z', now)).toBe('2 ngày trước');
    expect(formatNotificationRelativeTime('2026-12-01T12:00:00.000Z', now)).toMatch(/01\/12\/2026/);
  });

  it('unreadCount fallback về 0 khi payload thiếu hoặc không hợp lệ', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(notificationsApi.unreadCount()).resolves.toEqual({ count: 0 });
  });

  it('phân biệt nhãn và icon cho từng loại thông báo bảng tin', () => {
    expect(getNotificationCategory('POST_REACTED').label).toBe('Cảm xúc');
    expect(getNotificationVisualKind('POST_REACTED')).toBe('reaction');
    expect(getNotificationCategory('COMMENT_REACTED').label).toBe('Cảm xúc');
    expect(getNotificationCategory('POST_MENTIONED').label).toBe('Nhắc tên');
    expect(getNotificationVisualKind('POST_MENTIONED')).toBe('mention');
    expect(getNotificationCategory('POST_SHARED').label).toBe('Chia sẻ');
    expect(getNotificationVisualKind('POST_SHARED')).toBe('share');
    expect(getNotificationCategory('POST_COMMENTED').label).toBe('Bình luận');
    expect(getNotificationVisualKind('COMMENT_REPLIED')).toBe('comment');
  });

  it('groupNotificationsByTime gom đúng Hôm nay / Tuần này / Trước đó', () => {
    const now = new Date(2026, 11, 25, 14, 0, 0);
    const items = [
      {
        id: '1',
        type: 'POST_COMMENTED',
        content: 'Hôm nay',
        refType: 'POST',
        refId: 'p1',
        read: false,
        createdAt: new Date(2026, 11, 25, 9, 0, 0).toISOString(),
      },
      {
        id: '2',
        type: 'EVENT_REMINDER',
        content: 'Tuần này',
        refType: 'EVENT',
        refId: 'e1',
        read: false,
        createdAt: new Date(2026, 11, 22, 10, 0, 0).toISOString(),
      },
      {
        id: '3',
        type: 'JOIN_REQUEST_APPROVED',
        content: 'Trước đó',
        refType: 'JOIN_REQUEST',
        refId: 'j1',
        read: true,
        createdAt: new Date(2026, 11, 10, 10, 0, 0).toISOString(),
      },
    ];

    const groups = groupNotificationsByTime(items, now);
    expect(groups.map((g) => [g.key, g.label, g.items.map((i) => i.id)])).toEqual([
      ['today', 'Hôm nay', ['1']],
      ['this_week', 'Tuần này', ['2']],
      ['earlier', 'Trước đó', ['3']],
    ]);
  });
});
