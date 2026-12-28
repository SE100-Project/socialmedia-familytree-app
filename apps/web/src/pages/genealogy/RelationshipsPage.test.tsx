// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import { RelationshipsPage } from './RelationshipsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderRelationshipsPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/relationships']}>
          <RelationshipsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('RelationshipsPage pagination (GAP-1)', () => {
  it('tải đủ nhiều trang chi qua fetchAllBranches() và hiển thị tên chi của trang 2', async () => {
    const branchCursors: Array<string | null> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        const cursor = url.searchParams.get('cursor');
        branchCursors.push(cursor);
        if (!cursor) {
          return new Response(
            JSON.stringify({
              items: [{ id: 'br-1', name: 'Chi Trưởng', memberCount: 5, branchHead: null }],
              nextCursor: 'br-page-2',
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            items: [{ id: 'br-51', name: 'Chi Thứ 51', memberCount: 2, branchHead: null }],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/profiles') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'prof-1',
                fullName: 'Nguyễn Văn Trang 2',
                gender: 'MALE',
                generation: 3,
                status: 'ALIVE',
                branchId: 'br-51',
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/relationships') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderRelationshipsPage();
    expect(await screen.findByText('Nguyễn Văn Trang 2')).toBeTruthy();
    expect(await screen.findByText('Chi Thứ 51')).toBeTruthy();
    expect(branchCursors).toEqual([null, 'br-page-2']);
  });

  it('hiển thị nút Tải thêm hồ sơ khi có nextCursor và tải nối trang tiếp theo', async () => {
    const profileCursors: Array<string | null> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(
          JSON.stringify({
            items: [{ id: 'br-1', name: 'Chi Trưởng', memberCount: 2, branchHead: null }],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/profiles') {
        const cursor = url.searchParams.get('cursor');
        profileCursors.push(cursor);
        if (!cursor) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'prof-1',
                  fullName: 'Hồ sơ trang 1',
                  gender: 'MALE',
                  generation: 1,
                  status: 'ALIVE',
                  branchId: 'br-1',
                },
              ],
              nextCursor: 'prof-page-2',
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'prof-2',
                fullName: 'Hồ sơ trang 2',
                gender: 'FEMALE',
                generation: 2,
                status: 'ALIVE',
                branchId: 'br-1',
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/relationships') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderRelationshipsPage();
    expect(await screen.findByText('Hồ sơ trang 1')).toBeTruthy();
    const loadMoreBtn = await screen.findByRole('button', { name: 'Tải thêm hồ sơ' });

    fireEvent.click(loadMoreBtn);
    expect(await screen.findByText('Hồ sơ trang 2')).toBeTruthy();
    expect(screen.getByText('Hồ sơ trang 1')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Tải thêm hồ sơ' })).toBeNull();
    });
    expect(profileCursors).toEqual([null, 'prof-page-2']);
  });
});
