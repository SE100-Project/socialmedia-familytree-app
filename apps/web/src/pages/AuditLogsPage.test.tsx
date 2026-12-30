import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recentFromKey } from '../components/audit/audit-model';
import { ApiError } from '../lib/api';
import { auditApi, type AuditLogItem } from '../lib/audit-api';
import * as genealogy from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
import type { Me } from '../lib/me';
import { AuditLogsPage } from './AuditLogsPage';

const session = vi.hoisted(() => ({ user: null as unknown }));
vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({ user: session.user, loading: false }),
}));

const head: Partial<Me> = {
  id: 'acc-1',
  profileId: 'p-1',
  clanId: 'clan-1',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};
const tech: Partial<Me> = {
  id: 'acc-9',
  profileId: null,
  clanId: null,
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

function log(id: string, patch: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id,
    entityType: 'MEMBER_PROFILE',
    entityId: 'e-1',
    action: 'UPDATE_PROFILE',
    before: { fullName: 'Nguyễn Gia Bảo', bio: 'Cũ' },
    after: { fullName: 'Nguyễn Gia Bảo', bio: 'Mới' },
    actorId: 'acc-1',
    actor: { id: 'acc-1', accountCode: 'ACC00001' },
    reason: 'Sửa theo giấy khai sinh',
    at: '2026-12-15T14:20:00.000Z',
    ...patch,
  };
}

function Address() {
  return <output data-testid="address">{useLocation().search}</output>;
}

function renderPage(path = '/audit-logs') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AuditLogsPage />
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const address = () => new URLSearchParams(screen.getByTestId('address').textContent ?? '');

beforeEach(() => {
  session.user = head;
  vi.spyOn(genealogy, 'fetchAllBranches').mockResolvedValue([
    { id: 'b-1', name: 'Chi Trưởng' } as genealogy.BranchView,
  ]);
  vi.spyOn(auditApi, 'getById').mockImplementation(async (id) => log(id));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

it('bấm nhóm và chọn bộ lọc gửi đúng tham số, ghi vào đường dẫn, xóa được', async () => {
  const list = vi
    .spyOn(auditApi, 'list')
    .mockResolvedValue({ items: [log('l-1')], nextCursor: null });
  renderPage();
  await screen.findByText('Cập nhật hồ sơ thành viên');
  press('Quan hệ');
  await waitFor(() =>
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ entityType: 'RELATIONSHIP' })),
  );
  expect(address().get('entityType')).toBe('RELATIONSHIP');

  press('Bộ lọc');
  await screen.findByRole('option', { name: 'Chi Trưởng' });
  fireEvent.change(screen.getByLabelText('Việc đã làm'), {
    target: { value: 'CREATE_RELATIONSHIP' },
  });
  fireEvent.change(screen.getByLabelText('Chi'), { target: { value: 'b-1' } });
  fireEvent.change(screen.getByLabelText('Từ ngày'), { target: { value: '2026-12-01' } });
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-12-20' } });
  await waitFor(() =>
    expect(list).toHaveBeenLastCalledWith({
      entityType: 'RELATIONSHIP',
      action: 'CREATE_RELATIONSHIP',
      branchId: 'b-1',
      from: '2026-11-30T17:00:00.000Z',
      to: '2026-12-20T16:59:59.999Z',
      cursor: undefined,
      limit: 20,
    }),
  );

  const calls = list.mock.calls.length;
  fireEvent.change(screen.getByLabelText('Đến ngày'), { target: { value: '2026-11-01' } });
  expect(screen.getByRole('alert').textContent).toContain('Từ ngày phải trước');
  expect(list.mock.calls.length).toBe(calls);

  press('Xóa bộ lọc');
  expect(address().toString()).toBe('');
});

it('nút 7 ngày gần đây bật rồi tắt được', async () => {
  const list = vi.spyOn(auditApi, 'list').mockResolvedValue({ items: [], nextCursor: null });
  renderPage();
  await screen.findByText('Chưa có việc nào được ghi lại.');
  press('7 ngày gần đây');
  expect(address().get('from')).toBe(recentFromKey());
  await screen.findByText('Không có việc nào khớp bộ lọc.');
  expect(list.mock.lastCall?.[0]?.from).toBeTruthy();
  const toggle = screen.getByRole('button', { name: '7 ngày gần đây' });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(toggle);
  expect(address().get('from')).toBeNull();
});

it('xem thêm theo con trỏ, đổi bộ lọc thì bắt đầu lại từ đầu', async () => {
  const list = vi.spyOn(auditApi, 'list').mockImplementation(async (params) => {
    if (params?.entityType) return { items: [log('l-9')], nextCursor: null };
    return params?.cursor
      ? { items: [log('l-2', { action: 'CREATE_PROFILE' })], nextCursor: null }
      : { items: [log('l-1')], nextCursor: 'l-1' };
  });
  renderPage();
  await screen.findByText('Cập nhật hồ sơ thành viên');
  press('Xem thêm');
  await screen.findByText('Thêm hồ sơ thành viên');
  expect(list.mock.lastCall?.[0]?.cursor).toBe('l-1');
  expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
  press('Hồ sơ');
  await waitFor(() => expect(list.mock.lastCall?.[0]?.entityType).toBe('MEMBER_PROFILE'));
  expect(list.mock.lastCall?.[0]?.cursor).toBeUndefined();
  await waitFor(() => expect(screen.queryByText('Thêm hồ sơ thành viên')).toBeNull());
});

it('việc của mình ghi Bạn, bấm hàng mở chi tiết trước và sau', async () => {
  vi.spyOn(auditApi, 'list').mockResolvedValue({
    items: [
      log('l-1'),
      log('l-2', {
        action: 'LOCK_ACCOUNT',
        entityType: 'ACCOUNT',
        actorId: null,
        actor: null,
        before: null,
        after: null,
      }),
    ],
    nextCursor: null,
  });
  renderPage();
  const mine = await screen.findByRole('button', { name: /Cập nhật hồ sơ thành viên/ });
  expect(within(mine).getByText('Bạn')).toBeTruthy();
  expect(within(mine).getByText('Hồ sơ thành viên · Nguyễn Gia Bảo')).toBeTruthy();
  expect(
    within(screen.getByRole('button', { name: /Khóa tài khoản/ })).getByText('Hệ thống'),
  ).toBeTruthy();
  fireEvent.click(mine);
  const dialog = within(screen.getByRole('dialog', { name: 'Cập nhật hồ sơ thành viên' }));
  expect(dialog.getByText('Sửa theo giấy khai sinh')).toBeTruthy();
  const row = dialog.getByRole('row', { name: /Tiểu sử/ });
  expect(row.textContent).toContain('Cũ');
  expect(row.textContent).toContain('Mới');
  expect(row.className).toContain('is-changed');
});

it('bản ghi không có gì để đối chiếu thì nói rõ', async () => {
  const empty = log('l-1', { before: null, after: { profileId: 'x' }, reason: null });
  vi.spyOn(auditApi, 'list').mockResolvedValue({ items: [empty], nextCursor: null });
  vi.mocked(auditApi.getById).mockResolvedValue(empty);
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Cập nhật hồ sơ thành viên/ }));
  expect(screen.getByText('Không có thông tin thêm')).toBeTruthy();
});

it('lỗi thì báo và thử lại được', async () => {
  const list = vi
    .spyOn(auditApi, 'list')
    .mockRejectedValueOnce(new ApiError('Hệ thống đang bận', 503))
    .mockResolvedValue({ items: [log('l-1')], nextCursor: null });
  renderPage();
  await screen.findByText('Hệ thống đang bận');
  expect(screen.queryByText('Chưa có việc nào được ghi lại.')).toBeNull();
  press('Thử lại');
  await screen.findByText('Cập nhật hồ sơ thành viên');
  expect(list).toHaveBeenCalledTimes(2);
});

it('kỹ thuật viên chỉ có nhóm kỹ thuật, không lọc theo chi, nhóm lạ trên đường dẫn bị bỏ', async () => {
  session.user = tech;
  const list = vi.spyOn(auditApi, 'list').mockResolvedValue({ items: [], nextCursor: null });
  renderPage('/audit-logs?entityType=MEMBER_PROFILE&branchId=b-1');
  await screen.findByRole('heading', { name: 'Nhật ký hệ thống' });
  await waitFor(() => expect(list).toHaveBeenCalled());
  expect(list.mock.calls[0][0]).toMatchObject({ entityType: undefined, branchId: undefined });
  expect(screen.getByRole('button', { name: 'Phiếu hỗ trợ' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Hồ sơ' })).toBeNull();
  press('Bộ lọc');
  expect(screen.queryByLabelText('Chi')).toBeNull();
});

it('bản tiếng Anh giữ nguyên chữ người dùng nhập, chỉ dịch nhãn đã ánh xạ', async () => {
  setLanguage('en');
  const entry = log('l-1', {
    before: { name: 'Chi', status: 'OPEN' },
    after: { name: 'Chi', status: 'RESOLVED' },
  });
  vi.spyOn(auditApi, 'list').mockResolvedValue({ items: [entry], nextCursor: null });
  vi.mocked(auditApi.getById).mockResolvedValue(entry);
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: /Profile updated/ }));
  const dialog = within(await screen.findByRole('dialog'));
  const nameRow = dialog.getAllByRole('row').find((row) => row.textContent?.includes('Chi'));
  expect(nameRow?.textContent).not.toContain('Branch');
  expect(
    dialog
      .getAllByRole('row')
      .map((row) => row.textContent)
      .join(' '),
  ).not.toContain('OPEN');
});

it('bản tiếng Anh dịch đủ', async () => {
  setLanguage('en');
  vi.spyOn(auditApi, 'list').mockResolvedValue({ items: [log('l-1')], nextCursor: null });
  renderPage();
  await screen.findByRole('heading', { name: 'Activity log' });
  const row = await screen.findByRole('button', { name: /Profile updated/ });
  expect(within(row).getByText('You')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Last 7 days' })).toBeTruthy();
});
