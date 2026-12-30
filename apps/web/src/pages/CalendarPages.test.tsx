import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as ics from '../components/calendar/ics';
import { ToastProvider } from '../components/ui';
import { ApiError } from '../lib/api';
import { eventsApi, type EventDetail, type EventView } from '../lib/events-api';
import * as genealogy from '../lib/genealogy-api';
import { setLanguage } from '../lib/i18n';
import { solarToLunar } from '../lib/lunar';
import type { Me } from '../lib/me';
import { CalendarPage } from './CalendarPage';
import { EventDetailPage } from './EventDetailPage';
import { EventFormPage } from './EventFormPage';

const session = vi.hoisted(() => ({ user: null as Me | null }));

vi.mock('../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/me')>()),
  useMe: () => ({ ...session, loading: false, loggingOut: false }),
}));
vi.mock('../lib/use-my-profile', () => ({
  useMyProfile: () => ({ data: { branchId: 'br-1', branchName: 'Chi Trưởng' } }),
}));

const person = (roles: Me['roles']): Me => ({
  id: 'acc-1',
  profileId: 'prof-1',
  clanId: 'clan-1',
  displayName: 'Nguyễn Minh Quân',
  roles,
});
const head = person([{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }]);
const branchHead = person([{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-1' }]);
const twoBranches = person([
  { type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-1' },
  { type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'br-2' },
]);
const member = person([]);

function makeEvent(overrides: Partial<EventDetail> = {}): EventDetail {
  const date = overrides.occurrenceDate ?? overrides.solarDate ?? '2026-12-30';
  return {
    id: 'ev-1',
    clanId: 'clan-1',
    branchId: null,
    branchName: null,
    scope: 'TOAN_HO',
    kind: 'SU_KIEN_THUONG',
    title: 'Họp họ',
    description: null,
    location: 'Nhà thờ họ',
    calendar: 'SOLAR',
    originalDate: date,
    originalDateLabel: '',
    solarDate: date,
    occurrenceDate: date,
    lunarDate: { ...solarToLunar(date), label: '', fullLabel: '' },
    recurringYearly: false,
    sourceProfileId: null,
    sourceProfileName: null,
    cancelled: false,
    fallbackRule: null,
    reminderEligible: true,
    canManage: true,
    nextOccurrence: null,
    upcomingOccurrences: [],
    ...overrides,
  };
}

const memorial = makeEvent({
  id: 'gio-1',
  kind: 'LICH_GIO',
  title: 'Ngày giỗ Nguyễn Phúc Thịnh',
  branchId: 'br-1',
  branchName: 'Chi Trưởng',
  scope: 'TRONG_CHI',
  calendar: 'LUNAR',
  originalDate: '2023-12-30',
  occurrenceDate: '2027-02-05',
  recurringYearly: true,
  sourceProfileId: 'prof-9',
  sourceProfileName: 'Nguyễn Phúc Thịnh',
});

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <output data-testid="at">{`${pathname}${search}`}</output>;
}

function renderAt(path: string, user: Me) {
  session.user = user;
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <LocationProbe />
          <Routes>
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/calendar/new" element={<EventFormPage key="new" />} />
            <Route path="/calendar/events/:id" element={<EventDetailPage />} />
            <Route path="/calendar/events/:id/edit" element={<EventFormPage key="edit" />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const at = () => screen.getByTestId('at').textContent;
const click = (role: string, name: string | RegExp) =>
  fireEvent.click(screen.getByRole(role, { name }));

let list: MockInstance<typeof eventsApi.listEvents>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T03:00:00Z'));
  list = vi.spyOn(eventsApi, 'listEvents').mockResolvedValue([makeEvent(), memorial]);
  vi.spyOn(genealogy, 'fetchAllBranches').mockResolvedValue([
    { id: 'br-1', name: 'Chi Trưởng' },
    { id: 'br-2', name: 'Chi Thứ' },
  ] as genealogy.BranchView[]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setLanguage('vi');
});

describe('trang Lịch họ', () => {
  it('vòng năm: một lần gọi cho 365 ngày, đếm ngày tới sự kiện gần nhất, có Tết', async () => {
    renderAt('/calendar', member);
    expect(await screen.findByText('Còn 7 ngày')).toBeTruthy();
    expect(screen.getByText('30/12, nhằm 22 tháng 11 âm')).toBeTruthy();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0][0]).toEqual({ from: '2026-12-23', to: '2027-12-22' });

    const ring = screen.getByRole('group', { name: 'Vòng năm của dòng họ' });
    expect(within(ring).getAllByRole('link')).toHaveLength(2);
    const upcoming = screen.getByRole('region', { name: 'Sắp tới' });
    expect(within(upcoming).getByText('Tết Đinh Mùi')).toBeTruthy();
    expect(within(upcoming).getByText('7 ngày')).toBeTruthy();
    expect(within(upcoming).getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByRole('link', { name: 'Tạo sự kiện' })).toBeNull();
  });

  it('phím mũi tên chuyển chấm, giữa vòng đổi theo chấm đang chọn', async () => {
    renderAt('/calendar', member);
    const ring = await screen.findByRole('group', { name: 'Vòng năm của dòng họ' });
    const [first, second] = within(ring).getAllByRole('link');
    expect([first.getAttribute('tabindex'), second.getAttribute('tabindex')]).toEqual(['0', '-1']);
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    expect(await screen.findByText('Còn 44 ngày')).toBeTruthy();
  });

  it('đổi dạng xem ghi vào đường dẫn, chuyển tháng gọi đúng khoảng ngày của lưới', async () => {
    renderAt('/calendar', member);
    click('button', 'Tháng');
    expect(at()).toBe('/calendar?view=month');
    expect(await screen.findByRole('table', { name: 'Tháng 12, 2026' })).toBeTruthy();
    expect(list.mock.calls.at(-1)![0]).toEqual({ from: '2026-11-30', to: '2027-01-03' });
    click('button', 'Tháng sau');
    click('button', 'Tháng sau');
    expect(at()).toBe('/calendar?view=month&month=2027-02');
    expect(await screen.findByRole('table', { name: 'Tháng 2, 2027' })).toBeTruthy();
    expect(list.mock.calls.at(-1)![0]).toEqual({ from: '2027-02-01', to: '2027-03-07' });
    expect(screen.getByText('Mùng 1 Tết')).toBeTruthy();
    click('button', 'Hôm nay');
    expect(at()).toBe('/calendar?view=month');
  });

  it('ngày có nhiều sự kiện: hiện hai, còn lại nằm trong khung mở thêm', async () => {
    list.mockResolvedValue(
      ['A', 'B', 'C', 'D'].map((id) => makeEvent({ id, title: `Việc ${id}` })),
    );
    renderAt('/calendar?view=month', member);
    fireEvent.click(await screen.findByRole('button', { name: '+2 nữa' }));
    const panel = screen.getByRole('dialog', { name: 'Thứ Tư, 30/12/2026' });
    expect(within(panel).getAllByRole('link')).toHaveLength(4);
  });

  it('danh sách: lọc loại, phạm vi; chỉ người quản lý thấy ô sự kiện đã hủy', async () => {
    renderAt('/calendar?view=list', head);
    expect(await screen.findByRole('heading', { name: 'Tháng 12, 2026' })).toBeTruthy();
    click('button', 'Mọi loại sự kiện');
    click('menuitemradio', 'Ngày giỗ');
    await waitFor(() => expect(list.mock.calls.at(-1)![0]).toMatchObject({ kind: 'LICH_GIO' }));
    expect(at()).toBe('/calendar?view=list&kind=LICH_GIO');
    click('button', 'Ngày giỗ');
    click('menuitemcheckbox', 'Hiện sự kiện đã hủy');
    await waitFor(() =>
      expect(list.mock.calls.at(-1)![0]).toMatchObject({ includeCancelled: true }),
    );

    cleanup();
    renderAt('/calendar?view=list&cancelled=1', member);
    await screen.findByRole('heading', { name: 'Tháng 12, 2026' });
    expect(list.mock.calls.at(-1)![0].includeCancelled).toBeUndefined();
    click('button', 'Mọi loại sự kiện');
    expect(screen.queryByRole('menuitemcheckbox')).toBeNull();
  });

  it('xem thêm 12 tháng tiếp theo', async () => {
    renderAt('/calendar?view=list', member);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem 12 tháng tiếp theo' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(list.mock.calls[1][0]).toMatchObject({ from: '2027-12-23', to: '2028-12-21' });
  });

  it('lỗi thì báo và thử lại được', async () => {
    list.mockRejectedValueOnce(new ApiError('Máy chủ bận', 500));
    renderAt('/calendar', member);
    expect(await screen.findByRole('alert')).toBeTruthy();
    click('button', 'Thử lại');
    expect(await screen.findByText('Còn 7 ngày')).toBeTruthy();
  });

  it('thêm ngày giỗ: Trưởng họ gửi cả họ, Trưởng nhiều chi gửi từng chi', async () => {
    const sync = vi
      .spyOn(eventsApi, 'syncMemorials')
      .mockResolvedValue({ createdCount: 2, updatedCount: 0, skippedCount: 0 });
    renderAt('/calendar', head);
    click('button', 'Thao tác khác');
    click('menuitem', 'Thêm ngày giỗ từ hồ sơ');
    expect(await screen.findByText('Đã thêm 2 ngày giỗ')).toBeTruthy();
    expect(sync.mock.calls).toEqual([[undefined]]);

    cleanup();
    sync.mockClear().mockResolvedValue({ createdCount: 0, updatedCount: 0, skippedCount: 3 });
    renderAt('/calendar', twoBranches);
    click('button', 'Thao tác khác');
    click('menuitem', 'Thêm ngày giỗ từ hồ sơ');
    expect(await screen.findByText('Không có ngày giỗ mới')).toBeTruthy();
    expect(sync.mock.calls).toEqual([['br-1'], ['br-2']]);
  });

  it('bản tiếng Anh', async () => {
    setLanguage('en');
    renderAt('/calendar', member);
    expect(await screen.findByText('7 days left')).toBeTruthy();
    expect(screen.getByText('30/12, day 22, lunar month 11')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Family calendar' })).toBeTruthy();
  });
});

describe('trang chi tiết sự kiện', () => {
  const next = {
    solarDate: '2027-02-05',
    lunarDate: { day: 29, month: 12, year: 2026, isLeapMonth: false },
    fallbackRule: 'LUNAR_DAY30_TO_DAY29' as const,
  };

  it('đủ ngày dương, ngày âm, người được tưởng nhớ, lần tới và lời giải thích ngày 29', async () => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue({
      ...memorial,
      nextOccurrence: next,
      upcomingOccurrences: [
        next,
        {
          solarDate: '2028-01-25',
          lunarDate: { day: 29, month: 12, year: 2027, isLeapMonth: false },
          fallbackRule: null,
        },
      ],
    });
    const download = vi.spyOn(ics, 'downloadEventIcs').mockImplementation(() => {});
    renderAt('/calendar/events/gio-1', member);
    expect(await screen.findByText('Thứ Sáu, 05/02/2027')).toBeTruthy();
    expect(screen.getByText('Ngày 29 tháng Chạp năm Bính Ngọ')).toBeTruthy();
    expect(screen.getByText('Hằng năm theo lịch âm')).toBeTruthy();
    expect(screen.getByText('Thứ Ba, 25/01/2028')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Xem hồ sơ' }).getAttribute('href')).toBe(
      '/profile/prof-9',
    );
    click('button', 'Vì sao lấy ngày này');
    expect(screen.getByText('Năm nay tháng này chỉ có 29 ngày nên lấy ngày 29.')).toBeTruthy();
    click('button', 'Thêm vào lịch máy');
    expect(download).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'gio-1', date: '2027-02-05' }),
    );
  });

  it('hồ sơ đã gỡ chỉ hiện Khuyết danh, không có liên kết', async () => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue({
      ...memorial,
      title: 'Ngày giỗ (Khuyết danh)',
      sourceProfileName: 'Khuyết danh',
      nextOccurrence: next,
    });
    renderAt('/calendar/events/gio-1', member);
    expect(await screen.findByText('Khuyết danh')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Xem hồ sơ' })).toBeNull();
  });

  it.each([
    [403, 'Sự kiện này dành cho chi khác'],
    [404, 'Không tìm thấy sự kiện'],
  ])('mã %i báo đúng câu và có nút về lịch', async (status, message) => {
    vi.spyOn(eventsApi, 'getEvent').mockRejectedValue(new ApiError('x', status));
    renderAt('/calendar/events/ev-1', member);
    expect(await screen.findByRole('heading', { name: message })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Về Lịch họ' }).getAttribute('href')).toBe('/calendar');
  });

  it('đã hủy thì không còn nút nào để sửa, hủy hay thêm lịch', async () => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue(makeEvent({ cancelled: true }));
    renderAt('/calendar/events/ev-1', head);
    expect(await screen.findByText('Sự kiện này đã hủy')).toBeTruthy();
    for (const name of ['Thao tác khác', 'Thêm vào lịch máy']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('link', { name: 'Sửa' })).toBeNull();
  });

  it('hủy: gửi lý do; người khác hủy trước thì báo câu của máy chủ và tải lại', async () => {
    const get = vi
      .spyOn(eventsApi, 'getEvent')
      .mockResolvedValue(makeEvent({ recurringYearly: true, nextOccurrence: next }));
    const cancel = vi
      .spyOn(eventsApi, 'cancelEvent')
      .mockRejectedValue(new ApiError('Sự kiện đã được hủy trước đó', 409));
    renderAt('/calendar/events/ev-1', head);
    fireEvent.click(await screen.findByRole('button', { name: 'Thao tác khác' }));
    click('menuitem', 'Hủy sự kiện');
    const dialog = screen.getByRole('dialog', { name: 'Hủy Họp họ?' });
    expect(within(dialog).getByText('Mọi lần sau cũng bị hủy.')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Lý do hủy'), { target: { value: ' Mưa ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy sự kiện' }));
    expect(await screen.findByText('Sự kiện đã được hủy trước đó')).toBeTruthy();
    expect(cancel).toHaveBeenCalledWith('ev-1', 'Mưa');
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('biểu mẫu sự kiện', () => {
  const field = (label: string | RegExp) => screen.getByLabelText(label);
  const type = (label: string | RegExp, value: string) =>
    fireEvent.change(field(label), { target: { value } });

  it('thành viên thường mở thẳng thì về Lịch họ', () => {
    renderAt('/calendar/new', member);
    expect(at()).toBe('/calendar');
  });

  it('thiếu tên, ngày thì báo tại ô; ngày âm tháng nhuận gửi -L rồi mở trang chi tiết', async () => {
    const create = vi
      .spyOn(eventsApi, 'createEvent')
      .mockResolvedValue(makeEvent({ id: 'moi' }) as EventView);
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue(makeEvent({ id: 'moi' }));
    renderAt('/calendar/new', head);
    click('button', 'Tạo sự kiện');
    expect(screen.getByText('Tên sự kiện không được để trống')).toBeTruthy();
    expect(screen.getByText('Vui lòng chọn ngày')).toBeTruthy();
    expect(document.activeElement).toBe(field(/^Tên sự kiện/));
    expect(create).not.toHaveBeenCalled();

    type(/^Tên sự kiện/, 'Giỗ cụ tổ');
    click('radio', 'Âm lịch');
    type('Ngày âm', '15');
    type('Tháng âm', '6');
    type('Năm âm', '2028');
    expect(screen.queryByLabelText('Tháng nhuận')).toBeNull();
    type('Năm âm', '2025');
    fireEvent.click(field('Tháng nhuận'));
    expect(screen.getByText('Thứ Sáu, 08/08/2025')).toBeTruthy();
    click('button', 'Tạo sự kiện');
    await waitFor(() => expect(at()).toBe('/calendar/events/moi'));
    expect(create).toHaveBeenCalledWith({
      title: 'Giỗ cụ tổ',
      description: null,
      location: null,
      scope: 'TOAN_HO',
      branchId: null,
      calendar: 'LUNAR',
      originalDate: '2025-06-15-L',
      recurringYearly: false,
    });
  });

  it('ngày trên đường dẫn được điền sẵn, xem trước đổi theo dữ liệu nhập', () => {
    renderAt('/calendar/new?date=2027-02-06', head);
    expect((document.getElementById('event-date') as HTMLInputElement).value).toBe('2027-02-06');
    expect(screen.getByText('Mùng 1 tháng Giêng năm Đinh Mùi')).toBeTruthy();
    type(/^Địa điểm/, 'Nhà thờ họ');
    expect(screen.getByText('Mùng 1 tháng Giêng âm, tại Nhà thờ họ')).toBeTruthy();
  });

  it('Trưởng một chi không thấy Toàn họ; Trưởng hai chi chỉ chọn được chi mình', async () => {
    renderAt('/calendar/new', branchHead);
    expect(await screen.findByText('Chi Trưởng')).toBeTruthy();
    expect(screen.queryByText('Toàn họ')).toBeNull();
    expect(screen.queryByLabelText(/^Dành cho/)).toBeNull();

    cleanup();
    renderAt('/calendar/new', twoBranches);
    await screen.findByRole('option', { name: 'Chi Thứ' });
    const options = within(field(/^Dành cho/)).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Chọn chi', 'Chi Trưởng', 'Chi Thứ']);
  });

  it('sửa ngày giỗ: khóa ngày và lặp lại, chỉ gửi trường đã đổi', async () => {
    vi.spyOn(eventsApi, 'getEvent').mockResolvedValue(memorial);
    const update = vi.spyOn(eventsApi, 'updateEvent').mockResolvedValue(memorial);
    renderAt('/calendar/events/gio-1/edit', head);
    expect(await screen.findByText('30 tháng Chạp âm, hằng năm')).toBeTruthy();
    expect(document.getElementById('event-date')).toBeNull();
    expect(document.getElementById('event-repeat')).toBeNull();
    type(/^Địa điểm/, 'Nhà ông Hưng');
    click('button', 'Lưu thay đổi');
    await waitFor(() => expect(at()).toBe('/calendar/events/gio-1'));
    expect(update).toHaveBeenCalledWith('gio-1', { location: 'Nhà ông Hưng' });
  });

  it('bỏ dở có thay đổi thì hỏi lại, chưa đổi gì thì về luôn', () => {
    renderAt('/calendar/new', head);
    type(/^Tên sự kiện/, 'Họp');
    click('button', 'Hủy bỏ');
    const dialog = screen.getByRole('dialog', { name: 'Bỏ những thay đổi chưa lưu?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rời trang' }));
    expect(at()).toBe('/calendar');

    cleanup();
    renderAt('/calendar/new', head);
    click('button', 'Hủy bỏ');
    expect(at()).toBe('/calendar');
  });

  it('máy chủ từ chối thì báo ngay trên biểu mẫu, giữ dữ liệu đã nhập', async () => {
    vi.spyOn(eventsApi, 'createEvent').mockRejectedValue(
      new ApiError('Tháng 12 âm lịch năm 2025 chỉ có 29 ngày', 400),
    );
    setLanguage('en');
    renderAt('/calendar/new?date=2027-02-06', head);
    type(/^Event name/, 'Meeting');
    click('button', 'Create event');
    expect(await screen.findByText('Lunar month 12 of 2025 has only 29 days')).toBeTruthy();
    expect((field(/^Event name/) as HTMLInputElement).value).toBe('Meeting');
  });
});
