import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/ui';
import * as apiModule from '../lib/api';
import type { FeedPostView } from '../lib/feed-api';
import { MeProvider, type Me } from '../lib/me';
import { FEED_SIGNED_URL_STALE_TIME_MS, HomePage } from './HomePage';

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
    category: 'GENERAL',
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
    content: 'Bài viết ban đầu',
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

describe('HomePage — Làm mới bảng tin & gia hạn liên kết media', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-25T00:00:00.000Z'));
    focusManager.setFocused(true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-member');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  function renderHome(queryClient: QueryClient) {
    return act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/']}>
            <ToastProvider>
              <MeProvider>
                <HomePage />
              </MeProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  function mockBaseApi(
    getPosts: () => FeedPostView[],
    onPostsFetch?: () => Response | void,
  ) {
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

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
      if (rawUrl.includes('/api/posts/post-1/reaction') && method === 'PUT') {
        return jsonResponse({
          postId: 'post-1',
          myReaction: 'LOVE',
          reactionCount: 1,
          reactionCounts: { LOVE: 1, LIKE: 0, CARE: 0, JOY: 0 },
        });
      }
      if (rawUrl.includes('/api/posts') && method === 'GET') {
        const customResponse = onPostsFetch?.();
        if (customResponse instanceof Response) {
          return customResponse;
        }
        return jsonResponse({ items: getPosts(), nextCursor: null });
      }

      return jsonResponse({}, 404);
    });
  }

  it('thả cảm xúc xong bảng tin vẫn tự làm mới đúng hạn 20 phút kể từ lúc ký link ban đầu', async () => {
    let postsFetchCount = 0;
    mockBaseApi(
      () => [makePost()],
      () => {
        postsFetchCount += 1;
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(postsFetchCount).toBe(1);
    expect(container.textContent).toContain('Bài viết ban đầu');

    // Phút 11: người dùng thả cảm xúc (setQueriesData cập nhật cache tại chỗ)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11 * 60 * 1000);
    });
    expect(postsFetchCount).toBe(1);

    const reactionTrigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Cảm xúc'),
    );
    expect(reactionTrigger).toBeDefined();
    await act(async () => {
      reactionTrigger!.click();
    });

    const loveChip = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Yêu thích'),
    );
    expect(loveChip).toBeDefined();
    await act(async () => {
      loveChip!.click();
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('1 cảm xúc');
    // Thả cảm xúc không gọi lại GET /posts ngay
    expect(postsFetchCount).toBe(1);

    // Chưa đủ 20 phút kể từ lúc fetch ban đầu (phút 19) -> chưa làm mới
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8 * 60 * 1000);
    });
    expect(postsFetchCount).toBe(1);

    // Đúng phút 20 kể từ lúc fetch ban đầu (chỉ 9 phút sau khi thả cảm xúc) -> phải làm mới bảng tin
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1 * 60 * 1000 + 50);
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    queryClient.clear();
  });

  it('để tab chạy nền quá 20 phút rồi quay lại focus thì bảng tin tự tải lại', async () => {
    let postsFetchCount = 0;
    mockBaseApi(
      () => [makePost()],
      () => {
        postsFetchCount += 1;
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();
    expect(postsFetchCount).toBe(1);

    // Ẩn tab trong 35 phút (refetchInterval không chạy khi ẩn tab)
    await act(async () => {
      focusManager.setFocused(false);
      await vi.advanceTimersByTimeAsync(35 * 60 * 1000);
    });
    expect(postsFetchCount).toBe(1);

    // Quay lại tab -> refetchOnWindowFocus: true + staleTime đã hết hạn -> tải lại ngay
    await act(async () => {
      focusManager.setFocused(true);
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    queryClient.clear();
  });

  it('quay lại trang bảng tin trong 30 giây dùng cache và quá 30 giây thì tải lại hiện bài viết mới của người khác', async () => {
    let postsFetchCount = 0;
    let currentPosts: FeedPostView[] = [makePost()];
    mockBaseApi(
      () => currentPosts,
      () => {
        postsFetchCount += 1;
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(postsFetchCount).toBe(1);
    expect(container.textContent).toContain('Bài viết ban đầu');

    // Rời trang bảng tin sau 15 giây (chưa quá 30 giây)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 1000);
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/profiles']}>
            <ToastProvider>
              <MeProvider>
                <div>Trang Thành viên</div>
              </MeProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Quay lại ngay trong vòng 30 giây -> dùng cache, không refetch dư
    await renderHome(queryClient);
    await flushMicrotasks();
    expect(postsFetchCount).toBe(1);

    // Tài khoản khác đăng bài mới, rời trang 35 giây (> 30 giây, dù chưa hết 20 phút staleTime)
    currentPosts = [
      makePost({
        id: 'post-2',
        authorId: 'acc-member-2',
        authorName: 'Trần Thị Bình',
        content: 'Bài viết mới từ người khác',
      }),
      makePost(),
    ];

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/profiles']}>
            <ToastProvider>
              <MeProvider>
                <div>Trang Thành viên</div>
              </MeProvider>
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(35 * 1000);
    });

    // Quay lại sau 35 giây -> tự động tải lại và hiển thị bài viết mới của người khác
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    expect(container.textContent).toContain('Bài viết mới từ người khác');
    queryClient.clear();
  });

  it('tab Đã lưu vẫn cho tải thêm trang 2 khi bài đã lưu chưa tải tới', async () => {
    localStorage.setItem(`gp_saved_posts_${memberMe.id}`, JSON.stringify(['post-page-2']));
    let postsFetchCount = 0;
    mockBaseApi(
      () => [makePost()],
      () => {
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
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const savedTab = container.querySelector('#home-feed-scope-tab-SAVED') as HTMLButtonElement;
    expect(savedTab).not.toBeNull();
    await act(async () => {
      savedTab.click();
    });
    await flushMicrotasks();

    expect(container.textContent).not.toContain('Bạn chưa lưu bài viết nào');
    expect(container.textContent).toContain(
      'Các bài viết bạn đã lưu nằm ở những trang cũ hơn chưa tải tới.',
    );

    const loadMoreBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Tải thêm bài viết'),
    );
    expect(loadMoreBtn).toBeDefined();

    await act(async () => {
      loadMoreBtn!.click();
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    expect(container.textContent).toContain('Bài đã lưu ở trang 2');
    queryClient.clear();
  });

  it('hiển thị bảng tin ngay cả khi clanStats đang tải và hỗ trợ phím mũi tên trên Tabs', async () => {
    let resolveStats: ((res: Response) => void) | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
      if (rawUrl.endsWith('/api/clans/current')) {
        return jsonResponse({ id: 'clan-1', name: 'Dòng họ Nguyễn', clanCode: 'CLAN-NGUYEN' });
      }
      if (rawUrl.endsWith('/api/clans/current/stats')) {
        return new Promise<Response>((resolve) => {
          resolveStats = resolve;
        });
      }
      if (rawUrl.includes('/api/profiles/prof-member-1/detail')) {
        return jsonResponse({}, 404);
      }
      if (rawUrl.includes('/api/posts')) {
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    // Bảng tin vẫn hiển thị ngay dù stats chưa trả về, Mã gia phả vẫn hiển thị ở đầu Tổng quan Gia phả
    expect(container.textContent).toContain('Bài viết ban đầu');
    const statList = container.querySelector('.feed-stat-list');
    expect(statList?.getAttribute('aria-busy')).toBe('true');
    expect(statList?.textContent).toContain('CLAN-NGUYEN');

    // Khi stats trả về -> hiện số liệu tổng hợp > 100 người
    await act(async () => {
      resolveStats?.(
        jsonResponse({
          clanId: 'clan-1',
          totalProfiles: 120,
          aliveCount: 90,
          deceasedCount: 25,
          removedCount: 5,
          branchCount: 4,
          relationshipCount: 150,
          maxGeneration: 6,
        }),
      );
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('120');
    expect(container.textContent).toContain('90 / 25 (+5)');
    expect(container.textContent).toContain('150');

    // Điều hướng tab bằng phím ArrowRight (tái dùng Tabs component)
    const allTab = container.querySelector('#home-feed-scope-tab-ALL') as HTMLButtonElement;
    expect(allTab).not.toBeNull();
    expect(allTab.getAttribute('aria-selected')).toBe('true');
    await act(async () => {
      allTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await flushMicrotasks();
    const clanTab = container.querySelector('#home-feed-scope-tab-TOAN_HO') as HTMLButtonElement;
    expect(clanTab.getAttribute('aria-selected')).toBe('true');
    queryClient.clear();
  });

  it('video lỗi tải khi link hết hạn sẽ tải lại bảng tin và cập nhật link mới cho trình phát', async () => {
    let postsFetchCount = 0;
    mockBaseApi(
      () => {
        const version = postsFetchCount;
        return [
          makePost({
            mediaCount: 1,
            media: [
              {
                id: 'att-video-1',
                postId: 'post-1',
                mediaAssetId: 'media-video-1',
                kind: 'VIDEO',
                fileName: 'clip.mp4',
                mimeType: 'video/mp4',
                sizeBytes: 33_000_000,
                width: 1280,
                height: 720,
                durationSec: 45,
                caption: 'Kỷ niệm họp họ',
                sortOrder: 0,
                url: `https://storage.local/clip.mp4?sig=v${version}`,
                thumbnailUrl: null,
                expiresInSeconds: 1800,
                createdAt: '2026-12-20T08:00:00.000Z',
              },
            ],
          }),
        ];
      },
      () => {
        postsFetchCount += 1;
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const videoEl = container.querySelector('video');
    expect(videoEl).not.toBeNull();
    expect(videoEl!.getAttribute('src')).toBe('https://storage.local/clip.mp4?sig=v1');
    expect(postsFetchCount).toBe(1);

    // Giả lập video gặp lỗi khi link v1 hết hạn (src vẫn đang bằng activeSrc)
    await act(async () => {
      videoEl!.dispatchEvent(new Event('error'));
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    expect(videoEl!.getAttribute('src')).toBe('https://storage.local/clip.mp4?sig=v2');

    // Kiểm tra đảm bảo hằng số TTL vẫn là 20 phút
    expect(FEED_SIGNED_URL_STALE_TIME_MS).toBe(20 * 60 * 1000);
    queryClient.clear();
  });

  it('làm mới nền quá 20 phút gặp lỗi sẽ giãn nhịp lùi dần và giữ nguyên bài đang xem', async () => {
    let postsFetchCount = 0;
    let shouldFailPosts = false;
    mockBaseApi(
      () => [makePost({ content: postsFetchCount >= 4 ? 'Bài viết sau hồi phục' : 'Bài viết đang xem' })],
      () => {
        postsFetchCount += 1;
        if (shouldFailPosts) {
          return jsonResponse({ message: 'Máy chủ tạm gián đoạn' }, 503);
        }
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(postsFetchCount).toBe(1);
    expect(container.textContent).toContain('Bài viết đang xem');
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // Bật lỗi API rồi chờ đủ 20 phút để lần làm mới nền đầu tiên thất bại
    shouldFailPosts = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FEED_SIGNED_URL_STALE_TIME_MS + 50);
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    // Đã có dữ liệu -> giữ nguyên bài đang xem, không thay bằng khung lỗi
    expect(container.textContent).toContain('Bài viết đang xem');
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // Trong 59 giây tiếp theo không được gọi lại (không spam 1 lần/giây)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59 * 1000);
    });
    expect(postsFetchCount).toBe(2);

    // Qua mốc 60 giây sau lỗi 1 -> gọi lại lần 2 (lần thứ 3 tổng cộng) và tiếp tục lỗi
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2 * 1000);
    });
    await flushMicrotasks();
    expect(postsFetchCount).toBe(3);
    expect(container.textContent).toContain('Bài viết đang xem');

    // Lỗi 2 lùi lên 120 giây -> sau 60 giây nữa vẫn chưa gọi lại
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60 * 1000);
    });
    expect(postsFetchCount).toBe(3);

    // Hồi phục API -> đủ 120 giây từ lỗi 2 sẽ tải lại thành công và cập nhật bảng tin
    shouldFailPosts = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61 * 1000);
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(4);
    expect(container.textContent).toContain('Bài viết sau hồi phục');
    queryClient.clear();
  });

  it('lỗi ở lần tải đầu tiên (chưa có dữ liệu) vẫn hiển thị khung báo lỗi và nút thử tải lại', async () => {
    let postsFetchCount = 0;
    mockBaseApi(
      () => [makePost()],
      () => {
        postsFetchCount += 1;
        return jsonResponse({ message: 'Không thể tải bảng tin' }, 500);
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(postsFetchCount).toBe(1);
    const alertEl = container.querySelector('[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl!.textContent).toContain('Không thể tải bảng tin');
    expect(alertEl!.textContent).toContain('Thử tải lại');
    queryClient.clear();
  });

  it('bấm Xem thêm bài viết bị lỗi vẫn giữ bài đang xem và hiện dòng lỗi cạnh nút', async () => {
    let postsFetchCount = 0;
    mockBaseApi(
      () => [makePost()],
      () => {
        postsFetchCount += 1;
        if (postsFetchCount === 1) {
          return jsonResponse({ items: [makePost()], nextCursor: 'cursor-page-2' });
        }
        return jsonResponse({ message: 'Không thể tải thêm bài viết' }, 503);
      },
    );

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const loadMoreBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Xem thêm bài viết'),
    );
    expect(loadMoreBtn).toBeDefined();

    await act(async () => {
      loadMoreBtn!.click();
    });
    await flushMicrotasks();

    expect(postsFetchCount).toBe(2);
    expect(container.textContent).toContain('Bài viết ban đầu');
    const alertEl = container.querySelector('[role="alert"]');
    expect(alertEl).not.toBeNull();
    expect(alertEl!.textContent).toContain('Không thể tải thêm bài viết');
    queryClient.clear();
  });
});
