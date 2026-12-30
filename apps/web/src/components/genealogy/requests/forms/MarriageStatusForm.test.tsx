// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { genealogyApi, type MemberProfile, type Relationship } from '../../../../lib/genealogy-api';
import { setLanguage } from '../../../../lib/i18n';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../../../lib/update-requests-api';
import { MarriageStatusForm } from './MarriageStatusForm';

function profile(id: string, fullName: string, extra: Partial<MemberProfile> = {}): MemberProfile {
  return {
    id,
    clanId: 'c1',
    branchId: 'b1',
    fullName,
    gender: 'MALE',
    birthDate: '1974-01-01T00:00:00.000Z',
    deathDate: null,
    deathCalendar: null,
    status: 'ALIVE',
    generation: 3,
    bio: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

const son = profile('son', 'Nguyễn Văn Sơn');
const ha = profile('ha', 'Lê Thanh Hà', { gender: 'FEMALE' });
const nga = profile('nga', 'Trịnh Thu Nga', { gender: 'FEMALE' });
const hidden = profile('an', 'Tên Bí Mật', { status: 'REMOVED' });
const all = [son, ha, nga, hidden];

function marriage(id: string, toId: string, extra: Partial<Relationship> = {}): Relationship {
  return {
    id,
    type: 'SPOUSE',
    fromId: 'son',
    toId,
    startDate: '2006-11-18T00:00:00.000Z',
    active: true,
    ...extra,
  };
}

const divorced = marriage('r-nga', 'nga', { endReason: 'DIVORCED', endDate: null });

function setup(relationships: Relationship[], subject: string | null = 'son') {
  vi.spyOn(genealogyApi, 'listRelationships').mockResolvedValue(relationships);
  const create = vi
    .spyOn(updateRequestsApi, 'createRequest')
    .mockResolvedValue({ data: { id: 'req-1' } as ProfileUpdateRequestView });
  const onPreviewChange = vi.fn();
  const onSubmitted = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <MarriageStatusForm
          allProfiles={all}
          profileById={new Map(all.map((p) => [p.id, p]))}
          branches={[]}
          branchNameById={new Map()}
          initialSubjectId={subject}
          onPreviewChange={onPreviewChange}
          onCancel={vi.fn()}
          onSubmitted={onSubmitted}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { create, onPreviewChange, onSubmitted };
}

const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Gửi đề nghị' }));
const reason = (value = 'Theo quyết định của tòa') =>
  fireEvent.change(document.getElementById('marriage-reason')!, { target: { value } });
const dateInput = () => screen.queryByLabelText('Ngày ly hôn') as HTMLInputElement | null;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setLanguage('vi');
});

describe('MarriageStatusForm', () => {
  it('chọn sẵn khi chỉ có một người và gửi đúng nội dung', async () => {
    const { create, onPreviewChange, onSubmitted } = setup([marriage('r-ha', 'ha')]);
    const radio = (await screen.findByRole('radio')) as HTMLInputElement;
    expect(radio.checked).toBe(true);
    expect(onPreviewChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'minitree', relation: 'SPOUSE', marital: 'divorced' }),
    );
    fireEvent.change(dateInput()!, { target: { value: '2020-05-12' } });
    reason();
    submit();
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledWith('req-1'));
    expect(create).toHaveBeenCalledWith({
      type: 'ADD_RELATIVE',
      subjectId: 'son',
      proposed: { operation: 'RECORD_DIVORCE', relationshipId: 'r-ha', endDate: '2020-05-12' },
      reason: 'Theo quyết định của tòa',
    });
  });

  it('nhiều người thì phải chọn, người đã ly hôn chỉ khôi phục được', async () => {
    const { create, onPreviewChange } = setup([divorced, marriage('r-ha', 'ha')]);
    const radios = (await screen.findAllByRole('radio')) as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual(['r-ha', 'r-nga']);
    expect(radios.some((r) => r.checked)).toBe(false);
    reason();
    submit();
    expect(screen.getByText('Vui lòng chọn vợ hoặc chồng.')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    fireEvent.click(radios[1]);
    expect(dateInput()).toBeNull();
    expect(screen.getByText('Đưa lại thành đang kết hôn')).toBeTruthy();
    expect(onPreviewChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ marital: 'married' }),
    );
    submit();
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0].proposed).toEqual({
      operation: 'RESTORE_MARRIAGE',
      relationshipId: 'r-nga',
    });
  });

  it('đổi sang vợ hoặc chồng khác thì xóa ngày ly hôn đã nhập', async () => {
    setup([marriage('r-ha', 'ha'), marriage('r-nga', 'nga')]);
    const radios = (await screen.findAllByRole('radio')) as HTMLInputElement[];
    fireEvent.click(radios[0]);
    fireEvent.change(dateInput()!, { target: { value: '2020-05-12' } });
    expect(dateInput()!.value).toBe('2020-05-12');
    fireEvent.click(radios[1]);
    expect(dateInput()!.value).toBe('');
  });

  it('nút gửi tắt khi danh sách hôn nhân đang tải', async () => {
    setup([marriage('r-ha', 'ha')]);
    const button = screen.getByRole('button', { name: 'Gửi đề nghị' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await screen.findByRole('radio');
    expect(button.disabled).toBe(false);
  });

  it('chặn ngày tương lai, ngày trước ngày cưới và lời nhắn trống', async () => {
    const { create } = setup([marriage('r-ha', 'ha')]);
    await screen.findByRole('radio');
    fireEvent.change(dateInput()!, { target: { value: '2999-01-01' } });
    submit();
    expect(screen.getByText('Ngày ly hôn không được ở tương lai.')).toBeTruthy();
    expect(screen.getByText('Vui lòng nhập lời nhắn cho người duyệt.')).toBeTruthy();
    fireEvent.change(dateInput()!, { target: { value: '2001-01-01' } });
    submit();
    expect(screen.getByText('Ngày ly hôn không được trước ngày cưới.')).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
  });

  it('chưa có vợ chồng thì dẫn sang thêm vợ hoặc chồng', async () => {
    setup([]);
    const link = await screen.findByRole('link', { name: 'Thêm vợ hoặc chồng' });
    expect(link.getAttribute('href')).toBe('/update-requests/new?type=spouse&subject=son');
    expect(
      (screen.getByRole('button', { name: 'Gửi đề nghị' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('hồ sơ đã ẩn thì không chọn được và không lộ tên', async () => {
    setup([marriage('r-an', 'an')]);
    const radio = (await screen.findByRole('radio')) as HTMLInputElement;
    expect(radio.disabled).toBe(true);
    expect(radio.checked).toBe(false);
    expect(screen.getByText('Khuyết danh')).toBeTruthy();
    expect(document.body.innerHTML).not.toContain('Bí Mật');
  });

  it('hiện lỗi máy chủ, bản tiếng Anh dịch được', async () => {
    setLanguage('en');
    const { create } = setup([marriage('r-ha', 'ha')]);
    create.mockRejectedValue(new Error('Quan hệ này đã được ghi nhận ly hôn'));
    expect(await screen.findByText('Married')).toBeTruthy();
    reason('Court ruling');
    fireEvent.click(screen.getByRole('button', { name: 'Submit request' }));
    expect(await screen.findByText('This divorce has already been recorded')).toBeTruthy();
  });
});
