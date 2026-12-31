import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { genealogyApi, type MemberProfile } from '../../lib/genealogy-api';
import { type Me } from '../../lib/me';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../lib/update-requests-api';
import { NewUpdateRequestPage } from './NewUpdateRequestPage';
import { UpdateRequestsPage } from './UpdateRequestsPage';

const session = vi.hoisted(() => ({
  user: null as Me | null,
}));

vi.mock('../../lib/me', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/me')>()),
  MeProvider: ({ children }: { children: React.ReactNode }) => children,
  useMe: () => ({
    user: session.user,
    loading: false,
    loggingOut: false,
    refreshMe: vi.fn(),
    logout: vi.fn(),
  }),
}));

const CLAN_ID = '11111111-1111-1111-1111-111111111111';
const BRANCH_ID = '22222222-2222-2222-2222-222222222222';

const PROFILE_A: MemberProfile = {
  id: '33333333-3333-3333-3333-333333333333',
  clanId: CLAN_ID,
  branchId: BRANCH_ID,
  accountId: null,
  fullName: 'Nguyễn Văn An',
  gender: 'MALE',
  birthDate: '1980-05-10T00:00:00.000Z',
  deathDate: null,
  deathCalendar: null,
  status: 'ALIVE',
  generation: 3,
  bio: 'Tiểu sử cũ',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const PROFILE_CHILD: MemberProfile = {
  ...PROFILE_A,
  id: '44444444-4444-4444-4444-444444444444',
  fullName: 'Nguyễn Gia Bảo',
  birthDate: '2008-06-15T00:00:00.000Z',
  generation: 4,
};

function makeUser(overrides: Partial<Me> = {}): Me {
  return {
    id: 'acc-member',
    accountCode: 'ACC00002',
    displayName: 'Nguyễn Văn An',
    phone: '0901000002',
    email: null,
    status: 'ACTIVE',
    profileId: PROFILE_A.id,
    clanId: CLAN_ID,
    roles: [],
    ...overrides,
  };
}

function setupLookups(profiles: MemberProfile[] = [PROFILE_A, PROFILE_CHILD]) {
  vi.spyOn(genealogyApi, 'listBranches').mockResolvedValue({
    items: [
      { id: BRANCH_ID, clanId: CLAN_ID, name: 'Chi Trưởng', memberCount: 5, branchHead: null },
    ],
    nextCursor: null,
  });
  vi.spyOn(genealogyApi, 'listProfiles').mockResolvedValue({
    items: profiles,
    nextCursor: null,
  });
}

function renderAt(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/update-requests/new" element={<NewUpdateRequestPage />} />
            <Route path="/update-requests" element={<UpdateRequestsPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  session.user = null;
});

describe('NewUpdateRequestPage', () => {
  it('chuyển hướng về hộp chọn loại đề nghị khi type sai hoặc thiếu', async () => {
    session.user = makeUser();
    setupLookups();
    vi.spyOn(updateRequestsApi, 'listRequests').mockResolvedValue({ items: [], nextCursor: null });

    renderAt('/update-requests/new?type=invalid');
    expect(
      await screen.findByRole('dialog', { name: 'Bạn muốn cập nhật điều gì?' }),
    ).toBeTruthy();
  });

  it('gửi đề nghị sửa hồ sơ (EDIT_PROFILE) qua luồng duyệt thay vì cập nhật trực tiếp', async () => {
    session.user = makeUser();
    setupLookups();
    const directUpdateSpy = vi.spyOn(genealogyApi, 'updateProfile');
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest').mockResolvedValue({
      data: { id: 'req-edit-1' } as ProfileUpdateRequestView,
      message: 'Đã gửi',
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-edit-1',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'EDIT_PROFILE',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { fullName: 'Nguyễn Văn An Mới' },
      reason: 'Đối chiếu theo gia phả giấy Chi Trưởng',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt(`/update-requests/new?type=edit&subject=${PROFILE_A.id}`);
    const nameInput = await screen.findByLabelText(/Họ và tên/i);
    await waitFor(() => expect((nameInput as HTMLInputElement).value).toBe('Nguyễn Văn An'));

    fireEvent.change(nameInput, { target: { value: 'Nguyễn Văn An Mới' } });
    fireEvent.change(document.getElementById('edit-reason')!, {
      target: { value: 'Đối chiếu theo gia phả giấy Chi Trưởng' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(createReqSpy).toHaveBeenCalledTimes(1));
    expect(directUpdateSpy).not.toHaveBeenCalled();
    expect(createReqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'EDIT_PROFILE',
        subjectId: PROFILE_A.id,
        reason: 'Đối chiếu theo gia phả giấy Chi Trưởng',
        proposed: expect.objectContaining({
          fullName: 'Nguyễn Văn An Mới',
          expectedUpdatedAt: PROFILE_A.updatedAt,
        }),
      }),
    );
  });

  it('chặn đặt tên bằng số hoặc ký tự đặc biệt khi đề nghị sửa hồ sơ', async () => {
    session.user = makeUser();
    setupLookups();
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest');

    renderAt(`/update-requests/new?type=edit&subject=${PROFILE_A.id}`);
    const nameInput = await screen.findByLabelText(/Họ và tên/i);
    await waitFor(() => expect((nameInput as HTMLInputElement).value).toBe('Nguyễn Văn An'));

    fireEvent.change(nameInput, { target: { value: '1233' } });
    fireEvent.change(document.getElementById('edit-reason')!, {
      target: { value: 'Thử nhập số vào tên' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    expect(
      await screen.findByText('Họ và tên chỉ được chứa chữ cái và khoảng trắng.'),
    ).toBeTruthy();
    expect(createReqSpy).not.toHaveBeenCalled();
  });

  it('gửi đề nghị ghi nhận qua đời (MARK_DECEASED) đúng dữ liệu', async () => {
    session.user = makeUser();
    setupLookups();
    const deathReqSpy = vi.spyOn(updateRequestsApi, 'createDeathRecordRequest').mockResolvedValue({
      data: { id: 'req-death-1' } as ProfileUpdateRequestView,
      message: 'Đã gửi',
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-death-1',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'MARK_DECEASED',
      subjectId: PROFILE_A.id,
      before: { fullName: 'Nguyễn Văn An' },
      proposed: { status: 'DECEASED', deathDate: '2026-02-15', deathCalendar: 'LUNAR' },
      reason: 'Gia đình báo tin buồn',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt(`/update-requests/new?type=death&subject=${PROFILE_A.id}`);
    await screen.findByDisplayValue('Nguyễn Văn An');

    fireEvent.change(document.getElementById('death-date')!, {
      target: { value: '2026-02-15' },
    });
    fireEvent.change(document.getElementById('death-reason')!, {
      target: { value: 'Gia đình báo tin buồn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(deathReqSpy).toHaveBeenCalledTimes(1));
    expect(deathReqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: PROFILE_A.id,
        deathDate: '2026-02-15',
        deathCalendar: 'LUNAR',
        expectedUpdatedAt: PROFILE_A.updatedAt,
        reason: 'Gia đình báo tin buồn',
      }),
    );
  });

  it('ghi nhận qua đời cho người sinh 2026-01-10 với ngày mất âm 2025-12-15 gửi được, đổi sang dương lịch thì báo lỗi', async () => {
    const infantProfile: MemberProfile = {
      ...PROFILE_A,
      id: '66666666-6666-6666-6666-666666666666',
      fullName: 'Nguyễn Minh Khôi',
      birthDate: '2026-01-10T00:00:00.000Z',
    };
    session.user = makeUser();
    setupLookups([PROFILE_A, infantProfile]);
    const deathReqSpy = vi.spyOn(updateRequestsApi, 'createDeathRecordRequest').mockResolvedValue({
      data: { id: 'req-death-lunar' } as ProfileUpdateRequestView,
      message: 'Đã gửi',
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-death-lunar',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'MARK_DECEASED',
      subjectId: infantProfile.id,
      before: { fullName: infantProfile.fullName },
      proposed: { status: 'DECEASED', deathDate: '2025-12-15', deathCalendar: 'LUNAR' },
      reason: 'Gia đình báo tin buồn',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt(`/update-requests/new?type=death&subject=${infantProfile.id}`);
    await screen.findByDisplayValue('Nguyễn Minh Khôi');

    const calendarSelect = document.getElementById('death-calendar') as HTMLSelectElement;
    expect(calendarSelect.value).toBe('LUNAR');

    fireEvent.change(document.getElementById('death-date')!, {
      target: { value: '2025-12-15' },
    });
    fireEvent.change(document.getElementById('death-reason')!, {
      target: { value: 'Gia đình báo tin buồn' },
    });

    // Đổi sang dương lịch thì 2025-12-15 nhỏ hơn 2026-01-10 nên phải báo lỗi
    fireEvent.change(calendarSelect, { target: { value: 'SOLAR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    expect(await screen.findByText('Ngày mất không được nhỏ hơn ngày sinh.')).toBeTruthy();
    expect(deathReqSpy).not.toHaveBeenCalled();

    // Đổi về âm lịch (15/12/2025 âm = 02/02/2026 dương) thì gửi được
    fireEvent.change(calendarSelect, { target: { value: 'LUNAR' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(deathReqSpy).toHaveBeenCalledTimes(1));
    expect(deathReqSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        profileId: infantProfile.id,
        deathDate: '2025-12-15',
        deathCalendar: 'LUNAR',
        expectedUpdatedAt: infantProfile.updatedAt,
        reason: 'Gia đình báo tin buồn',
      }),
    );
  });

  it('thêm con mới gửi đúng ADD_CHILD (không gửi branchId, generation) và chặn ngày sinh sớm hơn cha mẹ', async () => {
    session.user = makeUser();
    setupLookups();
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest').mockResolvedValue({
      data: { id: 'req-child-new' } as ProfileUpdateRequestView,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-child-new',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'ADD_CHILD',
      subjectId: PROFILE_A.id,
      before: null,
      proposed: { profile: { fullName: 'Nguyễn Gia An', gender: 'FEMALE', status: 'ALIVE' } },
      reason: 'Giấy khai sinh',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt('/update-requests/new?type=child');
    await screen.findByDisplayValue('Nguyễn Văn An');

    fireEvent.change(document.getElementById('child-fullname')!, {
      target: { value: 'Nguyễn Gia An' },
    });
    fireEvent.change(document.getElementById('child-gender')!, {
      target: { value: 'FEMALE' },
    });
    // Ngày sinh con sớm hơn cha (1980-05-10) phải bị chặn
    fireEvent.change(document.getElementById('child-birthdate')!, {
      target: { value: '1975-01-01' },
    });
    fireEvent.change(document.getElementById('child-reason')!, {
      target: { value: 'Theo giấy khai sinh' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    expect(await screen.findByText('Ngày sinh sớm hơn ngày sinh của cha mẹ.')).toBeTruthy();
    expect(createReqSpy).not.toHaveBeenCalled();

    // Sửa lại ngày sinh hợp lệ và gửi
    fireEvent.change(document.getElementById('child-birthdate')!, {
      target: { value: '2026-12-18' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(createReqSpy).toHaveBeenCalledTimes(1));
    const payload = createReqSpy.mock.calls[0][0];
    expect(payload).toEqual({
      type: 'ADD_CHILD',
      subjectId: PROFILE_A.id,
      proposed: {
        profile: {
          fullName: 'Nguyễn Gia An',
          gender: 'FEMALE',
          status: 'ALIVE',
          birthDate: '2026-12-18',
        },
      },
      reason: 'Theo giấy khai sinh',
    });
    expect(payload.proposed.profile).not.toHaveProperty('branchId');
    expect(payload.proposed.profile).not.toHaveProperty('generation');
  });

  it('thêm con đã có trên cây gửi ADD_RELATIVE + CREATE_RELATIONSHIP (PARENT_CHILD)', async () => {
    session.user = makeUser();
    setupLookups();
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest').mockResolvedValue({
      data: { id: 'req-child-existing' } as ProfileUpdateRequestView,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-child-existing',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'ADD_RELATIVE',
      subjectId: PROFILE_A.id,
      before: null,
      proposed: {
        operation: 'CREATE_RELATIONSHIP',
        relationship: { type: 'PARENT_CHILD', fromId: PROFILE_A.id, toId: PROFILE_CHILD.id },
      },
      reason: 'Nối quan hệ cha con',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt('/update-requests/new?type=child');
    await screen.findByDisplayValue('Nguyễn Văn An');

    fireEvent.click(screen.getByRole('button', { name: 'Đã có trên cây' }));
    const childInput = document.getElementById('child-existing')!;
    fireEvent.focus(childInput);
    fireEvent.click(await screen.findByRole('option', { name: /Nguyễn Gia Bảo/i }));

    fireEvent.change(document.getElementById('child-reason')!, {
      target: { value: 'Nối quan hệ cha con' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(createReqSpy).toHaveBeenCalledTimes(1));
    expect(createReqSpy).toHaveBeenCalledWith({
      type: 'ADD_RELATIVE',
      subjectId: PROFILE_A.id,
      proposed: {
        operation: 'CREATE_RELATIONSHIP',
        relationship: {
          type: 'PARENT_CHILD',
          fromId: PROFILE_A.id,
          toId: PROFILE_CHILD.id,
        },
      },
      reason: 'Nối quan hệ cha con',
    });
  });

  it('thêm vợ hoặc chồng mới mặc định khác giới tính và gửi ADD_SPOUSE kèm ngày cưới', async () => {
    session.user = makeUser();
    setupLookups();
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest').mockResolvedValue({
      data: { id: 'req-spouse-new' } as ProfileUpdateRequestView,
    });
    vi.spyOn(updateRequestsApi, 'getRequest').mockResolvedValue({
      id: 'req-spouse-new',
      clanId: CLAN_ID,
      branchId: BRANCH_ID,
      requesterId: 'acc-member',
      type: 'ADD_SPOUSE',
      subjectId: PROFILE_A.id,
      before: null,
      proposed: {
        profile: { fullName: 'Phạm Ngọc Linh', gender: 'FEMALE', status: 'ALIVE' },
        startDate: '2022-05-01',
      },
      reason: 'Giấy đăng ký kết hôn',
      status: 'PENDING',
      createdAt: '2026-12-26T00:00:00.000Z',
    });

    renderAt('/update-requests/new?type=spouse');
    await screen.findByDisplayValue('Nguyễn Văn An');

    // Vì PROFILE_A là MALE, giới tính vợ/chồng mặc định là FEMALE
    expect((document.getElementById('spouse-gender') as HTMLSelectElement).value).toBe('FEMALE');

    fireEvent.change(document.getElementById('spouse-fullname')!, {
      target: { value: 'Phạm Ngọc Linh' },
    });
    fireEvent.change(document.getElementById('spouse-start-date')!, {
      target: { value: '2022-05-01' },
    });
    fireEvent.change(document.getElementById('spouse-reason')!, {
      target: { value: 'Giấy đăng ký kết hôn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    await waitFor(() => expect(createReqSpy).toHaveBeenCalledTimes(1));
    const payload = createReqSpy.mock.calls[0][0];
    expect(payload).toEqual({
      type: 'ADD_SPOUSE',
      subjectId: PROFILE_A.id,
      proposed: {
        profile: {
          fullName: 'Phạm Ngọc Linh',
          gender: 'FEMALE',
          status: 'ALIVE',
        },
        startDate: '2022-05-01',
      },
      reason: 'Giấy đăng ký kết hôn',
    });
    expect(payload.proposed.profile).not.toHaveProperty('branchId');
    expect(payload.proposed.profile).not.toHaveProperty('generation');
  });

  it('ô chọn tệp ảnh chân dung ẩn khỏi thứ tự Tab và trình đọc màn hình nhưng giữ aria-label', async () => {
    session.user = makeUser();
    setupLookups();

    renderAt(`/update-requests/new?type=edit&subject=${PROFILE_A.id}`);
    await screen.findByLabelText(/Họ và tên/i);

    const fileInput = screen.getByLabelText('Chọn ảnh chân dung hồ sơ');
    expect(fileInput.getAttribute('type')).toBe('file');
    expect(fileInput.tabIndex).toBe(-1);
    expect(fileInput.getAttribute('aria-hidden')).toBe('true');
  });

  it('không hiện phần sửa và không gọi API khi mở đề nghị sửa hồ sơ đã ẩn', async () => {
    const removedProfile: MemberProfile = {
      ...PROFILE_A,
      id: '55555555-5555-5555-5555-555555555555',
      fullName: 'Khuyết danh',
      status: 'REMOVED',
    };
    session.user = makeUser();
    setupLookups([PROFILE_A, removedProfile]);
    const createReqSpy = vi.spyOn(updateRequestsApi, 'createRequest');

    renderAt(`/update-requests/new?type=edit&subject=${removedProfile.id}`);
    await screen.findByPlaceholderText('Gõ tên, đời hoặc chi để tìm...');

    expect(screen.queryByLabelText(/Họ và tên/i)).toBeNull();
    expect(document.getElementById('edit-fullname')).toBeNull();

    fireEvent.change(document.getElementById('edit-reason')!, {
      target: { value: 'Thử gửi hồ sơ đã ẩn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));

    expect(await screen.findByText('Vui lòng chọn hồ sơ cần sửa.')).toBeTruthy();
    expect(createReqSpy).not.toHaveBeenCalled();
  });

  it('thẻ hồ sơ bên cạnh chỉ hiện năm sinh khi người đó không ẩn ngày sinh', async () => {
    const privateProfile = {
      ...PROFILE_A,
      personalFields: { birthDate: { isPrivate: true } },
    } as MemberProfile;
    session.user = makeUser();
    setupLookups([privateProfile, PROFILE_CHILD]);

    renderAt(`/update-requests/new?type=edit&subject=${PROFILE_A.id}`);
    await screen.findByLabelText(/Họ và tên/i);
    await waitFor(() =>
      expect(document.querySelector('.rq-profile-summary-meta')?.textContent).toBe(
        'Đời 3, Chi Trưởng',
      ),
    );
    expect(document.querySelector('.rq-profile-summary-meta')?.textContent).not.toContain('Sinh');
  });
});
