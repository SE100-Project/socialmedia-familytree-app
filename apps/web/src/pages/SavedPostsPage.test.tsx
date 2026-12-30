import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent } from '@testing-library/react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import * as apiModule from '../lib/api';
import type { FeedPostView } from '../lib/feed-api';
import { setLanguage } from '../lib/i18n';
import { MeProvider, type Me } from '../lib/me';
import { SavedPostsPage } from './SavedPostsPage';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

const memberMe: Me = {
  id: 'acc-member-1',
  accountCode: 'ACC00010',
  phone: '0901000010',
  email: 'member@example.com',
  status: 'ACTIVE',
  profileId: 'prof-member-1',
  clanId: 'clan-1',
  roles: [],
};

function makePost(overrides: Partial<FeedPostView> = {}): FeedPostView {
  return {
    id: 'post-1',
    clanId: 'clan-1',
    branchId: 'branch-1',
    branchName: 'Chi Trưởng',
    scope: 'TOAN_HO',
    category: 'KY_NIEM_GIA_DINH',
    authorId: 'acc-member-1',
    authorName: 'Nguyễn Văn An',
    author: {
      id: 'acc-member-1',
      profileId: 'prof-member-1',
      displayName: 'Nguyễn Văn An',
      isAnonymous: false,
      branchId: 'branch-1',
      generation: 3,
      avatarUrl: null,
    },
    content: 'Bài viết đã lưu mẫu',
    pinned: false,
    official: false,
    myReaction: null,
    reactionCount: 0,
    reactionCounts: { LOVE: 0, LIKE: 0, CARE: 0, JOY: 0 },
    commentCount: 0,
    media: [],
    mediaCount: 0,
    createdAt: '2026-12-20T08:00:00.000Z',
    ...overrides,
  };
}

function createAppQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
      },
    },
  });
}

describe('SavedPostsPage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00.000Z'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    setLanguage('vi');
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-member');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    setLanguage('vi');
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  function renderSaved(queryClient: QueryClient) {
    return act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/saved']}>
            <ToastProvider>
              <MeProvider>
                <SavedPostsPage />
              </MeProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  function mockBaseApi(onPostsFetch?: () => Response | void) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

      if (rawUrl.endsWith('/api/auth/me')) {
        return jsonResponse(memberMe);
      }
      if (rawUrl.endsWith('/api/health')) {
        return jsonResponse({ status: 'ok' });
      }
      if (rawUrl.endsWith('/api/clans/current')) {
        return jsonResponse({ id: 'clan-1', name: 'Dòng họ Nguyễn', clanCode: 'CLAN-NGUYEN' });
      }
      if (rawUrl.endsWith('/api/clans/current/stats')) {
        return jsonResponse({
          clanId: 'clan-1',
          totalProfiles: 120,
          aliveCount: 90,
          deceasedCount: 25,
          removedCount: 5,
          branchCount: 4,
          relationshipCount: 150,
          maxGeneration: 6,
        });
      }
      if (rawUrl.includes('/api/profiles/prof-member-1/detail')) {
        return jsonResponse({
          id: 'prof-member-1',
          displayName: 'Nguyễn Văn An',
          status: 'ALIVE',
          isAnonymous: false,
          isOwner: true,
          gender: 'MALE',
          generation: 3,
          branchId: 'branch-1',
          branchName: 'Chi Trưởng',
          birthDate: null,
          deathDate: null,
          deathCalendar: null,
          bio: null,
          hasAccount: true,
          contact: {
            phone: { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null },
            address: { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null },
          },
          relations: { parents: [], spouses: [], children: [] },
          events: [],
        });
      }
      if (rawUrl.includes('/api/posts')) {
        const customResponse = onPostsFetch?.();
        if (customResponse instanceof Response) return customResponse;
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }

      return jsonResponse({}, 404);
    });
  }

  it('trang Bài đã lưu vẫn cho tải thêm trang 2 khi bài đã lưu chưa tải tới', async () => {
    localStorage.setItem(`gp_saved_posts_${memberMe.id}`, JSON.stringify(['post-page-2']));
    let postsFetchCount = 0;
    mockBaseApi(() => {
      postsFetchCount += 1;
      if (postsFetchCount === 1) {
        return jsonResponse({ items: [makePost()], nextCursor: 'cursor-2' });
      }
      return jsonResponse({
        items: [
          makePost({
            id: 'post-page-2',
            content: 'Bài đã lưu ở trang 2',
          }),
        ],
        nextCursor: null,
      });
    });

    const queryClient = createAppQueryClient();
    await renderSaved(queryClient);
    await flushMicrotasks();

    expect(container.textContent).not.toContain('Chưa lưu bài nào');
    expect(container.textContent).not.toContain('Bạn chưa lưu bài viết nào');
    expect(container.textContent).toContain(
      'Các bài viết bạn đã lưu nằm ở những trang cũ hơn chưa tải tới.',
    );

    const loadMoreBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Tải thêm bài viết'),
    );
    expect(loadMoreBtn).toBeDefined();

    await act(async () => {
      fireEvent.click(loadMoreBtn!);
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    expect(container.textContent).toContain('Bài đã lưu ở trang 2');
    queryClient.clear();
  });

  it('hiển thị khung trống khi chưa lưu bài nào', async () => {
    mockBaseApi();
    const queryClient = createAppQueryClient();
    await renderSaved(queryClient);
    await flushMicrotasks();

    expect(container.textContent).toContain('Bài đã lưu');
    expect(container.textContent).toContain('0 bài');
    expect(container.textContent).toContain('Chưa lưu bài nào');
    const backLink = container.querySelector('a[href="/"]');
    expect(backLink?.textContent).toContain('Về bảng tin');
    queryClient.clear();
  });

  it('bỏ lưu thì bài biến mất khỏi danh sách', async () => {
    localStorage.setItem(`gp_saved_posts_${memberMe.id}`, JSON.stringify(['post-1']));
    mockBaseApi(() =>
      jsonResponse({
        items: [makePost({ id: 'post-1', content: 'Bài kỷ niệm mùa hè' })],
        nextCursor: null,
      }),
    );

    const queryClient = createAppQueryClient();
    await renderSaved(queryClient);
    await flushMicrotasks();

    expect(container.textContent).toContain('1 bài');
    expect(container.textContent).toContain('Bài kỷ niệm mùa hè');

    const unsaveBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.getAttribute('aria-pressed') === 'true' && btn.textContent?.includes('Đã lưu'),
    );
    expect(unsaveBtn).toBeDefined();

    await act(async () => {
      fireEvent.click(unsaveBtn!);
    });
    await flushMicrotasks();

    expect(container.textContent).not.toContain('Bài kỷ niệm mùa hè');
    expect(container.textContent).toContain('Chưa lưu bài nào');
    expect(container.textContent).toContain('0 bài');
    queryClient.clear();
  });
});
