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

function renderRelationshipsPage(initialEntry = '/relationships') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <RelationshipsPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('RelationshipsPage', () => {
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

  it('hiển thị nút Xem thêm khi có nextCursor và tải nối trang tiếp theo', async () => {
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
    const loadMoreBtn = await screen.findByRole('button', { name: 'Xem thêm' });

    fireEvent.click(loadMoreBtn);
    expect(await screen.findByText('Hồ sơ trang 2')).toBeTruthy();
    expect(screen.getByText('Hồ sơ trang 1')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Xem thêm' })).toBeNull();
    });
    expect(profileCursors).toEqual([null, 'prof-page-2']);
  });

  it('tab Quan hệ hiện ngày cưới dd/mm/yyyy và thay UUID chưa tải bằng Chưa tải hồ sơ', async () => {
    const unloadedUuid = '99999999-9999-9999-9999-999999999999';
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/profiles') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'prof-1',
                fullName: 'Nguyễn Minh Quân',
                gender: 'MALE',
                generation: 3,
                status: 'ALIVE',
                branchId: null,
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/relationships') {
        return new Response(
          JSON.stringify([
            {
              id: 'rel-1',
              type: 'SPOUSE',
              fromId: 'prof-1',
              toId: unloadedUuid,
              startDate: '2018-11-20T00:00:00.000Z',
              active: true,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderRelationshipsPage('/relationships?view=relations');
    expect(await screen.findByText('Nguyễn Minh Quân')).toBeTruthy();
    expect(screen.getByText('Chưa tải hồ sơ')).toBeTruthy();
    expect(screen.getByText('20/11/2018')).toBeTruthy();
    expect(screen.queryByText(unloadedUuid)).toBeNull();

    const table = screen.getByRole('table');
    expect(table.getAttribute('role')).toBe('table');
    expect(table.querySelector('thead')?.getAttribute('role')).toBe('rowgroup');
    expect(table.querySelector('tbody')?.getAttribute('role')).toBe('rowgroup');
    expect(table.querySelector('thead th')?.getAttribute('role')).toBe('columnheader');
    expect(table.querySelector('tbody td')?.getAttribute('role')).toBe('cell');
  });

  it('tab Quan hệ tự tải tiếp các trang hồ sơ còn lại để hiện đủ tên hai người', async () => {
    const profileCursors: Array<string | null> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/profiles') {
        const cursor = url.searchParams.get('cursor');
        profileCursors.push(cursor);
        if (!cursor) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'prof-p1',
                  fullName: 'Nguyễn Minh Quân',
                  gender: 'MALE',
                  generation: 3,
                  status: 'ALIVE',
                  branchId: null,
                },
              ],
              nextCursor: 'page-2',
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'prof-p2',
                fullName: 'Lê Thị Mai',
                gender: 'FEMALE',
                generation: 3,
                status: 'ALIVE',
                branchId: null,
              },
            ],
            nextCursor: null,
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/relationships') {
        return new Response(
          JSON.stringify([
            {
              id: 'rel-multi-page',
              type: 'SPOUSE',
              fromId: 'prof-p1',
              toId: 'prof-p2',
              startDate: '2019-04-05T00:00:00.000Z',
              active: true,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderRelationshipsPage('/relationships?view=relations');
    expect(await screen.findByText('Nguyễn Minh Quân')).toBeTruthy();
    expect(await screen.findByText('Lê Thị Mai')).toBeTruthy();
    expect(screen.getByText('05/04/2019')).toBeTruthy();
    expect(profileCursors).toEqual([null, 'page-2']);
  });

  it('dừng sau 2 lần gọi danh sách hồ sơ khi máy chủ luôn trả cùng một nextCursor', async () => {
    const profileCursors: Array<string | null> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://test.local');
      if (url.pathname === '/api/branches') {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), { status: 200 });
      }
      if (url.pathname === '/api/profiles') {
        profileCursors.push(url.searchParams.get('cursor'));
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'prof-1',
                fullName: 'Nguyễn Minh Quân',
                gender: 'MALE',
                generation: 3,
                status: 'ALIVE',
                branchId: null,
              },
            ],
            nextCursor: 'same-cursor',
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/relationships') {
        return new Response(
          JSON.stringify([
            {
              id: 'rel-loop-guard',
              type: 'SPOUSE',
              fromId: 'prof-1',
              toId: 'prof-missing',
              startDate: null,
              active: true,
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    renderRelationshipsPage('/relationships?view=relations');
    expect(await screen.findByText('Nguyễn Minh Quân')).toBeTruthy();
    expect(await screen.findByText('Chưa tải hồ sơ')).toBeTruthy();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(profileCursors).toEqual([null, 'same-cursor']);
  });

  it('ghi Đã ly hôn kèm ngày và dẫn tới biểu mẫu đúng cuộc hôn nhân', async () => {
    const person = (id: string, fullName: string) => ({
      id,
      fullName,
      gender: 'MALE',
      generation: 3,
      status: 'ALIVE',
      branchId: null,
    });
    const answers: Record<string, unknown> = {
      '/api/branches': { items: [], nextCursor: null },
      '/api/profiles': {
        items: [person('p1', 'Nguyễn Văn Sơn'), person('p2', 'Trịnh Thu Nga')],
        nextCursor: null,
      },
      '/api/relationships': [
        {
          id: 'r1',
          type: 'SPOUSE',
          fromId: 'p1',
          toId: 'p2',
          startDate: '1998-02-14T00:00:00.000Z',
          endReason: 'DIVORCED',
          endDate: '2003-05-12T00:00:00.000Z',
          active: true,
        },
      ],
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const { pathname } = new URL(String(input), 'http://test.local');
      return new Response(JSON.stringify(answers[pathname] ?? {}), { status: 200 });
    });
    renderRelationshipsPage('/relationships?view=relations');
    expect(await screen.findByText('Đã ly hôn 12/05/2003')).toBeTruthy();
    const link = await screen.findByRole('link', {
      name: 'Cập nhật hôn nhân của Nguyễn Văn Sơn và Trịnh Thu Nga',
    });
    expect(link.getAttribute('href')).toBe(
      '/update-requests/new?type=marriage&subject=p1&relationship=r1',
    );
  });
});
