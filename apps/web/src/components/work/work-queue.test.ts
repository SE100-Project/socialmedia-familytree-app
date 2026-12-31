import { describe, expect, it, vi } from 'vitest';
import type { BranchView } from '../../lib/genealogy-api';
import type { ProfileUpdateRequestView } from '../../lib/update-requests-api';
import { clanSegments } from './clan-segments';
import {
  ageLabel,
  collectPages,
  countWork,
  formatWorkCount,
  sortWorkItems,
  type WorkItem,
  type WorkSources,
} from './work-queue';

const t = (text: string, params?: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? ''));

const item = (id: string, createdAt: string, waitingForSender = false) =>
  ({ id, createdAt, waitingForSender }) as WorkItem;

const updateRequest = (id: string, messages: unknown[] = []) =>
  ({
    id,
    requesterId: 'acc-9',
    status: 'PENDING',
    type: 'EDIT_PROFILE',
    createdAt: '2026-12-20T03:00:00.000Z',
    messages,
  }) as unknown as ProfileUpdateRequestView;

const askedForMore = {
  id: 'm-1',
  requestId: 'u-2',
  accountId: 'acc-1',
  content: '[Yêu cầu bổ sung] Gửi thêm ảnh giấy khai sinh',
  createdAt: '2026-12-21T03:00:00.000Z',
};

describe('tuổi việc', () => {
  it('tính theo ngày Việt Nam, qua nửa đêm là đổi', () => {
    // 23:30 ngày 29/12 và 00:30 ngày 30/12 giờ Việt Nam.
    expect(ageLabel(t, '2026-12-29T16:30:00.000Z', '2026-12-30')).toEqual({
      label: 'Hôm qua',
      tone: 'warning',
    });
    expect(ageLabel(t, '2026-12-29T17:30:00.000Z', '2026-12-30').label).toBe('Hôm nay');
  });

  it('2 ngày còn vàng, từ 3 ngày chuyển đỏ', () => {
    expect(ageLabel(t, '2026-12-28T05:00:00.000Z', '2026-12-30')).toEqual({
      label: '2 ngày',
      tone: 'warning',
    });
    expect(ageLabel(t, '2026-12-27T05:00:00.000Z', '2026-12-30')).toEqual({
      label: 'Chờ 3 ngày',
      tone: 'danger',
    });
  });
});

describe('sắp xếp và đếm', () => {
  it('cũ nhất trước, việc chờ người gửi luôn ở cuối', () => {
    const items = [
      item('new', '2026-12-29T00:00:00Z'),
      item('waiting', '2026-12-01T00:00:00Z', true),
      item('old', '2026-12-10T00:00:00Z'),
    ];
    expect(sortWorkItems(items).map((i) => i.id)).toEqual(['old', 'new', 'waiting']);
    expect(sortWorkItems(items, 'newest').map((i) => i.id)).toEqual(['new', 'old', 'waiting']);
  });

  it('không đếm đề nghị đang chờ người gửi bổ sung', () => {
    const sources: WorkSources = {
      genealogy: {
        items: [updateRequest('u-1'), updateRequest('u-2', [askedForMore])],
        hasMore: false,
      },
      join: { items: [{ id: 'j-1' }] as never, hasMore: true },
    };
    expect(countWork(sources, 'genealogy')).toEqual({ count: 1, hasMore: false });
    expect(countWork(sources)).toEqual({ count: 2, hasMore: true });
    expect(formatWorkCount({ count: 2, hasMore: true })).toBe('2+');
    expect(formatWorkCount({ count: 100, hasMore: false })).toBe('99+');
  });
});

describe('collectPages', () => {
  it('đi theo con trỏ, bỏ trùng, tối đa 4 trang', async () => {
    const fetchPage = vi.fn(async (cursor?: string) => {
      const page = Number(cursor ?? 0);
      return { items: [{ id: 'same' }, { id: `i-${page}` }], nextCursor: String(page + 1) };
    });
    const result = await collectPages(fetchPage);
    expect(fetchPage).toHaveBeenCalledTimes(4);
    expect(result.hasMore).toBe(true);
    expect(result.items.map((i) => i.id)).toEqual(['same', 'i-0', 'i-1', 'i-2', 'i-3']);
  });

  it('dừng khi con trỏ lặp lại', async () => {
    const fetchPage = vi.fn(async () => ({ items: [{ id: 'a' }], nextCursor: 'loop' }));
    expect(await collectPages(fetchPage)).toEqual({ items: [{ id: 'a' }], hasMore: false });
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});

describe('vòng số người theo chi', () => {
  const branch = (id: string, memberCount: number) =>
    ({ id, name: `Chi ${id}`, memberCount }) as BranchView;

  it('gộp từ chi thứ sáu, tách người chưa vào chi', () => {
    const branches = [9, 8, 0, 7, 6, 5, 4, 3].map((n, i) => branch(String(i + 1), n));
    const segments = clanSegments(t, branches, 45);
    expect(segments.map((s) => [s.name, s.count])).toEqual([
      ['Chi 1', 9],
      ['Chi 2', 8],
      ['Chi 4', 7],
      ['Chi 5', 6],
      ['Chi 6', 5],
      ['Chi khác', 7],
      ['Chưa thuộc chi', 3],
    ]);
  });
});
