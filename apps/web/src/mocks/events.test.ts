import { beforeEach, describe, expect, it } from 'vitest';
import { getTodayVietnamDateKey } from '../lib/date';
import type { EventDetail, EventListPage, EventView } from '../lib/events-api';
import { addDays, lunarToSolar } from '../lib/lunar';
import { DEMO_BRANCH_THU_ID, DEMO_BRANCH_TRUONG_ID } from './data';
import { mockApi, resetMockDb } from './handlers';

const login = async (identifier: string) =>
  (
    await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password: 'Dev@123456' }),
    })
  ).accessToken;

const send = <T>(path: string, token: string, body?: unknown, method = 'POST') =>
  mockApi<T>(path, { method, body: JSON.stringify(body ?? {}) }, token);

describe('dữ liệu mẫu lịch họ', () => {
  let head = '';
  let branchHead = '';
  let member = '';
  const today = getTodayVietnamDateKey();
  const range = `/events?from=${today}&to=${addDays(today, 364)}&limit=100`;

  beforeEach(async () => {
    resetMockDb();
    [head, branchHead, member] = await Promise.all(
      ['0901000001', '0901000002', '0901000003'].map(login),
    );
  });

  it('chỉ trả sự kiện trong phạm vi được xem, che tên hồ sơ đã gỡ', async () => {
    const all = await mockApi<EventListPage>(range, {}, head);
    const mine = await mockApi<EventListPage>(range, {}, member);
    expect(mine.items.length).toBeLessThan(all.items.length);
    expect(mine.items.every((e) => e.branchId !== DEMO_BRANCH_TRUONG_ID)).toBe(true);
    expect(all.items.some((e) => e.title === 'Ngày giỗ (Khuyết danh)')).toBe(true);
    expect(all.items.some((e) => e.cancelled)).toBe(false);
    const dates = all.items.map((e) => e.occurrenceDate);
    expect(dates).toEqual([...dates].sort());

    const other = all.items.find((e) => e.branchId === DEMO_BRANCH_TRUONG_ID)!;
    await expect(mockApi(`/events/${other.id}`, {}, member)).rejects.toMatchObject({ status: 403 });
  });

  it('phân trang theo con trỏ và lọc theo loại', async () => {
    const first = await mockApi<EventListPage>(range.replace('100', '2'), {}, head);
    expect(first.items).toHaveLength(2);
    const second = await mockApi<EventListPage>(
      `${range.replace('100', '2')}&cursor=${encodeURIComponent(first.nextCursor!)}`,
      {},
      head,
    );
    expect(second.items[0].id).not.toBe(first.items[1].id);
    const memorials = await mockApi<EventListPage>(`${range}&kind=LICH_GIO`, {}, head);
    expect(memorials.items.every((e) => e.sourceProfileId)).toBe(true);
  });

  it('Trưởng chi tạo trong chi mình, không tạo được cho toàn họ', async () => {
    const body = {
      title: ' Họp chi ',
      calendar: 'LUNAR',
      originalDate: '2025-06-15-L',
      recurringYearly: false,
    };
    await expect(send('/events', branchHead, { ...body, scope: 'TOAN_HO' })).rejects.toMatchObject({
      status: 403,
    });
    const created = await send<EventView>('/events', branchHead, { ...body, scope: 'TRONG_CHI' });
    expect(created).toMatchObject({
      title: 'Họp chi',
      branchId: DEMO_BRANCH_TRUONG_ID,
      solarDate: lunarToSolar(15, 6, 2025, true),
    });
    await expect(
      send('/events', head, { ...body, scope: 'TOAN_HO', originalDate: '2025-12-30' }),
    ).rejects.toMatchObject({ message: 'Tháng 12 âm lịch năm 2025 chỉ có 29 ngày', status: 400 });
  });

  it('khóa ngày của ngày giỗ, cho đổi địa điểm', async () => {
    const memorial = (await mockApi<EventListPage>(`${range}&kind=LICH_GIO`, {}, head)).items[0];
    await expect(
      send(`/events/${memorial.id}`, head, { originalDate: '2000-01-01' }, 'PATCH'),
    ).rejects.toMatchObject({ status: 400 });
    const updated = await send<EventView>(
      `/events/${memorial.id}`,
      head,
      { location: 'Nhà thờ họ' },
      'PATCH',
    );
    expect(updated.location).toBe('Nhà thờ họ');
  });

  it('hủy một lần, lần hai báo 409 và không còn kỳ tới', async () => {
    const { items } = await mockApi<EventListPage>(`${range}&kind=SU_KIEN_THUONG`, {}, head);
    await send(`/events/${items[0].id}/cancel`, head, { reason: 'Mưa bão' });
    await expect(send(`/events/${items[0].id}/cancel`, head)).rejects.toMatchObject({
      status: 409,
      message: 'Sự kiện đã được hủy trước đó',
    });
    const detail = await mockApi<EventDetail>(`/events/${items[0].id}`, {}, head);
    expect(detail).toMatchObject({ cancelled: true, nextOccurrence: null });
  });

  it('đồng bộ ngày giỗ bỏ qua người đã có, chỉ trong chi của Trưởng chi', async () => {
    const again = await send<{ createdCount: number; skippedCount: number }>(
      '/events/memorials/sync',
      head,
    );
    expect(again.createdCount).toBe(0);
    expect(again.skippedCount).toBeGreaterThan(0);
    await expect(
      send('/events/memorials/sync', branchHead, { branchId: DEMO_BRANCH_THU_ID }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(send('/events/memorials/sync', member)).rejects.toMatchObject({ status: 403 });
  });
});
