// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { feedApi } from '../../lib/feed-api';
import { useMentionPicker } from './use-mention-picker';

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const AN = {
  profileId: '11111111-1111-4111-8111-111111111111',
  accountId: 'acc-an',
  fullName: 'Nguyễn Văn An',
  generation: 3,
  branchId: null,
  branchName: 'Chi Trưởng',
};

const BINH = {
  profileId: '22222222-2222-4222-8222-222222222222',
  accountId: 'acc-binh',
  fullName: 'Trần Văn Bình',
  generation: 4,
  branchId: null,
  branchName: 'Chi Hai',
};

describe('useMentionPicker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('không chọn nhầm ứng viên cũ khi gõ nhanh trước khi debounce đồng bộ, và hỗ trợ tìm họ tên có dấu cách', async () => {
    const listSpy = vi.spyOn(feedApi, 'listMentionCandidates').mockImplementation(async ({ q }) => {
      if (q && q.toLowerCase().includes('bình')) return [BINH];
      return [AN, BINH];
    });

    const { result } = renderHook(
      () => {
        const [value, setValue] = useState('@');
        const picker = useMentionPicker({ value, onChange: setValue, scope: 'TOAN_HO' });
        return { value, setValue, picker };
      },
      { wrapper: createWrapper() },
    );

    // Mở gợi ý cho '@'
    act(() => {
      result.current.picker.handleCursorChange('@', 1);
    });
    await waitFor(() => {
      expect(result.current.picker.candidates[0]?.fullName).toBe('Nguyễn Văn An');
    });

    // Gõ tiếp 'Trần Bình' có dấu cách, chưa hết 200ms debounce
    act(() => {
      const next = '@Trần Bình';
      result.current.setValue(next);
      result.current.picker.handleCursorChange(next, next.length);
    });
    expect(result.current.picker.isOpen).toBe(true);

    // Nhấn Enter khi danh sách chưa đồng bộ -> KHÔNG được chọn nhầm Nguyễn Văn An
    const preventDefault = vi.fn();
    act(() => {
      result.current.picker.handleKeyDown({
        key: 'Enter',
        preventDefault,
        stopPropagation: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(result.current.value).toBe('@Trần Bình');

    // Chờ debounce hoàn tất và tải danh sách mới
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Trần Bình' }));
      expect(result.current.picker.candidates).toEqual([BINH]);
      expect(result.current.picker.isLoading).toBe(false);
    });

    // Nhấn Enter sau khi đồng bộ -> chèn đúng Trần Văn Bình
    act(() => {
      result.current.picker.handleKeyDown({
        key: 'Enter',
        preventDefault,
        stopPropagation: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLTextAreaElement>);
    });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(result.current.value).toBe(`@[Trần Văn Bình](${BINH.profileId}) `);
  });
});
