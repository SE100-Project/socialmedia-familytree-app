import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Me } from './me';
import {
  getNotificationInvalidationKeys,
  dedupeNotificationsById,
  formatNotificationRelativeTime,
  getNotificationCategory,
  getNotificationVisualKind,
  groupNotificationsByTime,
  NOTIFICATION_QUERY_KEYS,
  notificationsApi,
  parseNotificationSseBuffer,
  resolveNotificationTarget,
  syncAllNotificationsReadInCache,
  syncNotificationReadInCache,
  type NotificationListResponse,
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

const techSupport: Me = {
  id: 'acc-tech',
  profileId: null,
  clanId: null,
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
  displayName: 'Kỹ thuật viên',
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
      resolveNotificationTarget({ type: 'JOIN_REQUEST_ESCALATED', refType: 'JOIN_REQUEST' }, clanHead),
    ).toEqual({ to: '/join-requests?tab=requests', label: 'Mở hộp duyệt gia nhập' });

    expect(
      resolveNotificationTarget({ type: 'JOIN_REQUEST_APPROVED', refType: 'JOIN_REQUEST' }, onboardingUser),
    ).toEqual({ to: '/', label: 'Cập nhật trạng thái', shouldRefreshMe: true });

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
      resolveNotificationTarget({ type: 'INVITATION_RECEIVED', refType: 'INVITATION' }, clanHead),
    ).toBeNull();

    expect(
      resolveNotificationTarget({ type: 'INVITATION_RECEIVED', refType: 'INVITATION' }, branchHead),
    ).toBeNull();

    expect(
      resolveNotificationTarget({ type: 'INVITATION_RECEIVED', refType: 'INVITATION' }, baseMember),
    ).toBeNull();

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
    ).toEqual({ to: '/calendar', label: 'Xem lịch họ' });
    for (const type of ['EVENT_REMINDER', 'EVENT_CANCELLED', 'EVENT_RESCHEDULED'] as const) {
      expect(
        resolveNotificationTarget({ type, refType: 'EVENT', refId: 'ev-1' }, baseMember),
      ).toEqual({ to: '/calendar/events/ev-1', label: 'Xem sự kiện' });
      expect(
        resolveNotificationTarget({ type, refType: 'EVENT', refId: 'ev-1' }, onboardingUser),
      ).toBeNull();
    }
    expect(getNotificationInvalidationKeys('/calendar/events/ev-1')).toEqual([['events']]);

    expect(
      resolveNotificationTarget({ type: 'POST_COMMENTED', refType: 'POST' }, baseMember),
    ).toEqual({ to: '/', label: 'Xem bảng tin' });

    expect(
      resolveNotificationTarget({ type: 'POST_COMMENTED', refType: 'POST' }, onboardingUser),
    ).toBeNull();

    expect(
      resolveNotificationTarget(
        { type: 'SUPPORT_TICKET_CREATED', refType: 'SUPPORT_TICKET', refId: 't-1' },
        techSupport,
      ),
    ).toEqual({ to: '/support?scope=technical&ticketId=t-1', label: 'Mở phiếu hỗ trợ' });

    expect(
      resolveNotificationTarget(
        { type: 'SUPPORT_TICKET_CREATED', refType: 'SUPPORT_TICKET', refId: 't-1' },
        branchHead,
      ),
    ).toEqual({ to: '/support?scope=managed&ticketId=t-1', label: 'Xác nhận phiếu hỗ trợ' });

    expect(
      resolveNotificationTarget(
        { type: 'SUPPORT_TICKET_RESOLVED', refType: 'SUPPORT_TICKET', refId: 't-1' },
        baseMember,
      ),
    ).toEqual({ to: '/support?scope=mine&ticketId=t-1', label: 'Xem phiếu hỗ trợ' });

    expect(
      resolveNotificationTarget(
        { type: 'CLAN_HEAD_TRANSFERRED', refType: 'ROLE_ASSIGNMENT', refId: 'r-1' },
        branchHead,
      ),
    ).toEqual({ to: '/', label: 'Cập nhật quyền mới', shouldRefreshMe: true });

    expect(
      resolveNotificationTarget(
        { type: 'CLAN_HEAD_TRANSFERRED', refType: 'ROLE_ASSIGNMENT', refId: 'r-1' },
        techSupport,
      ),
    ).toEqual({
      to: '/tech/succession',
      label: 'Xem kế nhiệm Trưởng họ',
      shouldRefreshMe: true,
    });

    expect(
      resolveNotificationTarget(
        { type: 'CONTRIBUTION_CREATED', refType: 'CONTRIBUTION_REQUEST', refId: 'c-123' },
        clanHead,
      ),
    ).toEqual({
      to: '/funds?tab=contributions&scope=managed&contributionId=c-123',
      label: 'Đối chiếu đóng góp',
    });

    expect(
      resolveNotificationTarget(
        { type: 'CONTRIBUTION_CREATED', refType: 'CONTRIBUTION_REQUEST', refId: 'c-123' },
        baseMember,
      ),
    ).toEqual({
      to: '/funds?tab=contributions&scope=mine&contributionId=c-123',
      label: 'Xem đóng góp',
    });

    expect(
      resolveNotificationTarget(
        { type: 'CONTRIBUTION_APPROVED', refType: 'CONTRIBUTION_REQUEST', refId: 'c-123' },
        baseMember,
      ),
    ).toEqual({
      to: '/funds?tab=contributions&scope=mine&contributionId=c-123',
      label: 'Xem kết quả đóng góp',
    });

    expect(
      resolveNotificationTarget(
        { type: 'CONTRIBUTION_APPROVED', refType: 'CONTRIBUTION_REQUEST' },
        onboardingUser,
      ),
    ).toBeNull();

    expect(
      resolveNotificationTarget({ type: 'COMMENT_MENTIONED', refType: 'POST' }, baseMember),
    ).toEqual({ to: '/', label: 'Xem bảng tin' });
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
    expect(getNotificationCategory('COMMENT_MENTIONED').label).toBe('Nhắc tên');
    expect(getNotificationVisualKind('COMMENT_MENTIONED')).toBe('mention');
    expect(getNotificationCategory('POST_SHARED').label).toBe('Chia sẻ');
    expect(getNotificationVisualKind('POST_SHARED')).toBe('share');
    expect(getNotificationCategory('POST_COMMENTED').label).toBe('Bình luận');
    expect(getNotificationVisualKind('COMMENT_REPLIED')).toBe('comment');
    expect(getNotificationCategory('CONTRIBUTION_CREATED')).toEqual({
      category: 'contribution',
      label: 'Đóng góp',
    });
    expect(getNotificationVisualKind('CONTRIBUTION_APPROVED')).toBe('contribution');
    expect(getNotificationCategory('SUPPORT_TICKET_CREATED')).toEqual({
      category: 'support',
      label: 'Hỗ trợ',
    });
    expect(getNotificationVisualKind('SUPPORT_TICKET_RESOLVED')).toBe('support');
  });

  it('syncNotificationReadInCache không trừ 2 lần và syncAllNotificationsReadInCache xóa nextCursor', () => {
    const queryClient = new QueryClient();
    const userId = 'acc-1';
    const item = {
      id: 'n-1',
      type: 'JOIN_REQUEST_CREATED',
      content: 'Yêu cầu mới',
      refType: 'JOIN_REQUEST',
      refId: 'jr-1',
      read: false,
      createdAt: new Date().toISOString(),
    };

    queryClient.setQueryData(NOTIFICATION_QUERY_KEYS.unreadCount(userId), { count: 3 });
    queryClient.setQueryData<NotificationListResponse>(NOTIFICATION_QUERY_KEYS.preview(userId), {
      items: [item],
      nextCursor: null,
    });
    queryClient.setQueryData(NOTIFICATION_QUERY_KEYS.list(userId, 'unread'), {
      pages: [{ items: [item], nextCursor: 'n-1' }],
      pageParams: [undefined],
    });

    // Gọi lặp 2 lần chỉ trừ 1
    syncNotificationReadInCache(queryClient, userId, 'n-1');
    syncNotificationReadInCache(queryClient, userId, 'n-1');
    expect(queryClient.getQueryData(NOTIFICATION_QUERY_KEYS.unreadCount(userId))).toEqual({
      count: 2,
    });

    // Đọc tất cả phải reset nextCursor về null và pageParams về [undefined]
    syncAllNotificationsReadInCache(queryClient, userId);
    expect(queryClient.getQueryData(NOTIFICATION_QUERY_KEYS.unreadCount(userId))).toEqual({
      count: 0,
    });
    expect(queryClient.getQueryData(NOTIFICATION_QUERY_KEYS.list(userId, 'unread'))).toEqual({
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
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

  it('dedupeNotificationsById bỏ trùng và giữ bản xuất hiện đầu tiên', () => {
    const first = {
      id: 'n-1',
      type: 'POST_COMMENTED',
      content: 'Bản mới nhất',
      refType: 'POST',
      refId: 'p-1',
      read: false,
      createdAt: '2026-12-25T10:05:00.000Z',
    };
    const duplicate = { ...first, content: 'Bản cũ hơn', read: true };
    const second = { ...first, id: 'n-2', content: 'Thông báo khác' };

    const deduped = dedupeNotificationsById([first, second, duplicate]);
    expect(deduped).toEqual([first, second]);
  });

  it('parseNotificationSseBuffer xử lý LF/CRLF, ping, retry, chunk dở dang và JSON lỗi', () => {
    const chunk1 = [
      'retry: 5000',
      '',
      ': ping',
      '',
      'event: notifications',
      'data: {"unreadCount":3,"latestAt":"2026-12-25T02:00:00.000Z"}',
      '',
      'event: notifications',
      'data: {broken-json}',
      '',
      'event: notifications\r\ndata: {"unread',
    ].join('\n');

    const res1 = parseNotificationSseBuffer(chunk1);
    expect(res1.retryMs).toBe(5000);
    expect(res1.signals).toEqual([
      { unreadCount: 3, latestAt: '2026-12-25T02:00:00.000Z' },
    ]);
    expect(res1.rest).toBe('event: notifications\ndata: {"unread');

    const res2 = parseNotificationSseBuffer(`${res1.rest}Count":4,"latestAt":null}\r\n\r\n`);
    expect(res2.signals).toEqual([{ unreadCount: 4, latestAt: null }]);
    expect(res2.rest).toBe('');
  });
});
