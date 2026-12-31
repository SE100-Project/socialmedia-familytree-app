import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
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
    setLanguage('vi');
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-member');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    focusManager.setFocused(undefined);
    setLanguage('vi');
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  function renderHome(queryClient: QueryClient, initialEntry = '/') {
    return act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[initialEntry]}>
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
    const statList = container.querySelector('.fd-stat-list');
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

  it('mở hộp Viết bài, gõ chữ, bấm Để sau rồi mở lại vẫn còn chữ và ô mời đổi nhãn', async () => {
    mockBaseApi(() => [makePost()]);
    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const openTrigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('An ơi, hôm nay nhà mình có gì vui?'),
    );
    expect(openTrigger).toBeDefined();

    await act(async () => {
      fireEvent.click(openTrigger!);
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Viết bài');

    const textarea = dialog!.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Chiều nay cả nhà gói bánh chưng' } });
    });

    const laterBtn = Array.from(dialog!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Để sau'),
    );
    expect(laterBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(laterBtn!);
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).toContain('Viết tiếp bài đang soạn');

    const resumeTrigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Viết tiếp bài đang soạn'),
    );
    expect(resumeTrigger).toBeDefined();
    await act(async () => {
      fireEvent.click(resumeTrigger!);
    });

    const reopenedTextarea = document.body.querySelector(
      '[role="dialog"] textarea',
    ) as HTMLTextAreaElement;
    expect(reopenedTextarea?.value).toBe('Chiều nay cả nhà gói bánh chưng');
    queryClient.clear();
  });

  it('truy cập /?new=1 tự mở hộp thoại Viết bài', async () => {
    mockBaseApi(() => [makePost()]);
    const queryClient = createAppQueryClient();
    await renderHome(queryClient, '/?new=1');
    await flushMicrotasks();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Viết bài');
    queryClient.clear();
  });

  it('đăng bài gửi đúng content, scope, category và đóng hộp thoại', async () => {
    let postedBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
      if (rawUrl.endsWith('/api/posts') && method === 'POST') {
        postedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return jsonResponse(
          makePost({
            id: 'post-new',
            content: String(postedBody.content ?? ''),
            scope: (postedBody.scope as FeedPostView['scope']) ?? 'TOAN_HO',
            category: String(postedBody.category ?? 'BAO_HY'),
          }),
          201,
        );
      }
      if (rawUrl.includes('/api/posts') && method === 'GET') {
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const trigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('hôm nay nhà mình có gì vui?'),
    );
    await act(async () => {
      fireEvent.click(trigger!);
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    const selects = Array.from(dialog.querySelectorAll('select'));
    const scopeSelect = selects[0] as HTMLSelectElement;
    const categorySelect = selects[1] as HTMLSelectElement;
    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;

    await act(async () => {
      fireEvent.change(scopeSelect, { target: { value: 'TRONG_CHI' } });
      fireEvent.change(categorySelect, { target: { value: 'BAO_HY' } });
      fireEvent.change(textarea, { target: { value: 'Báo tin vui cuối tuần!' } });
    });

    const submitBtn = Array.from(dialog.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Đăng bài'),
    );
    await act(async () => {
      fireEvent.click(submitBtn!);
    });
    await flushMicrotasks();

    expect(postedBody).toEqual({
      content: 'Báo tin vui cuối tuần!',
      scope: 'TRONG_CHI',
      category: 'BAO_HY',
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    queryClient.clear();
  });

  it('đăng bài gặp lỗi thì hộp thoại vẫn mở và giữ nguyên nội dung', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
        return jsonResponse({}, 404);
      }
      if (rawUrl.endsWith('/api/posts') && method === 'POST') {
        return jsonResponse({ message: 'Không thể lưu bài viết lúc này' }, 500);
      }
      if (rawUrl.includes('/api/posts') && method === 'GET') {
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const trigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('hôm nay nhà mình có gì vui?') ||
      btn.textContent?.includes('Hôm nay nhà mình có gì vui?'),
    );
    await act(async () => {
      fireEvent.click(trigger!);
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Nội dung cần giữ lại' } });
    });

    const submitBtn = Array.from(dialog.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Đăng bài'),
    );
    await act(async () => {
      fireEvent.click(submitBtn!);
    });
    await flushMicrotasks();

    const stillOpenDialog = document.body.querySelector('[role="dialog"]');
    expect(stillOpenDialog).not.toBeNull();
    expect((stillOpenDialog!.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Nội dung cần giữ lại',
    );
    const dialogAlert = stillOpenDialog!.querySelector('[role="alert"]');
    expect(dialogAlert?.textContent).toContain('Không thể lưu bài viết lúc này');
    queryClient.clear();
  });

  it('bấm Bình luận mở hộp bài, gửi bình luận thì số bình luận trên thẻ tăng 1', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();

      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
        return jsonResponse({}, 404);
      }
      if (rawUrl.includes('/api/posts/post-1/comments') && method === 'GET') {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/posts/post-1/comments') && method === 'POST') {
        return jsonResponse(
          {
            id: 'cmt-1',
            postId: 'post-1',
            parentCommentId: null,
            depth: 0,
            status: 'PUBLISHED',
            authorId: memberMe.id,
            authorName: 'Nguyễn Văn An',
            content: 'Chúc cả nhà cuối tuần vui vẻ!',
            createdAt: '2026-12-25T00:00:00.000Z',
            replyCount: 0,
            reactionCount: 0,
            reactionCounts: {},
            myReaction: null,
          },
          201,
        );
      }
      if (rawUrl.includes('/api/posts') && method === 'GET') {
        return jsonResponse({ items: [makePost({ commentCount: 0 })], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const commentBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Bình luận'),
    );
    expect(commentBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(commentBtn!);
    });
    await flushMicrotasks();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Bài của Nguyễn Văn An');

    const commentInput = dialog!.querySelector(
      'input[aria-label="Viết bình luận"]',
    ) as HTMLInputElement;
    expect(commentInput).not.toBeNull();

    await act(async () => {
      fireEvent.change(commentInput, { target: { value: 'Chúc cả nhà cuối tuần vui vẻ!' } });
    });
    await act(async () => {
      fireEvent.submit(commentInput.closest('form')!);
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('1 bình luận');
    queryClient.clear();
  });

  it('chọn chuyên mục gửi tham số category trong URL', async () => {
    const requestedUrls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
        return jsonResponse({}, 404);
      }
      if (rawUrl.includes('/api/posts')) {
        requestedUrls.push(rawUrl);
        return jsonResponse({
          items: [makePost({ category: 'BAO_HY', content: 'Tin báo hỷ' })],
          nextCursor: null,
        });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const categorySelect = container.querySelector(
      'select[aria-label="Chuyên mục"]',
    ) as HTMLSelectElement;
    expect(categorySelect).not.toBeNull();

    await act(async () => {
      fireEvent.change(categorySelect, { target: { value: 'BAO_HY' } });
    });
    await flushMicrotasks();

    expect(requestedUrls.some((url) => url.includes('category=BAO_HY'))).toBe(true);
    queryClient.clear();
  });

  it('danh sách trống hiển thị Chưa có bài viết nào', async () => {
    mockBaseApi(() => []);
    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(container.textContent).toContain('Chưa có bài viết nào');
    expect(container.textContent).toContain('Kể câu chuyện đầu tiên để cả họ cùng đọc.');
    queryClient.clear();
  });

  it('đổi sang English thì tiêu đề Bảng tin đổi thành Feed', async () => {
    mockBaseApi(() => [makePost()]);
    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(container.querySelector('h1')?.textContent).toBe('Bảng tin');

    await act(async () => {
      setLanguage('en');
    });

    expect(container.querySelector('h1')?.textContent).toBe('Feed');
    expect(container.textContent).toContain('All topics');
    queryClient.clear();
  });

  it('không hiện mã chuyên mục thô như GENERAL trên thẻ bài', async () => {
    mockBaseApi(() => [makePost({ category: 'GENERAL', categoryLabel: undefined })]);
    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    expect(container.textContent).toContain('Bài viết ban đầu');
    expect(container.textContent).not.toContain('GENERAL');
    queryClient.clear();
  });

  it('bấm Escape lần một đóng bảng cảm xúc, lần hai đóng hộp bài', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
      if (rawUrl.includes('/api/profiles/prof-member-1/detail')) return jsonResponse({}, 404);
      if (rawUrl.includes('/api/posts/post-1/comments')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      if (rawUrl.includes('/api/posts')) {
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const commentBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Bình luận'),
    );
    await act(async () => {
      fireEvent.click(commentBtn!);
    });
    await flushMicrotasks();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const reactionBtn = Array.from(dialog!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Cảm xúc'),
    );
    expect(reactionBtn).toBeDefined();
    await act(async () => {
      fireEvent.click(reactionBtn!);
    });
    expect(dialog!.querySelector('[role="group"][aria-label="Chọn cảm xúc"]')).not.toBeNull();

    // Escape lần 1: chỉ đóng bảng cảm xúc, hộp bài vẫn mở
    await act(async () => {
      fireEvent.keyDown(reactionBtn!, { key: 'Escape', bubbles: true });
    });
    expect(dialog!.querySelector('[role="group"][aria-label="Chọn cảm xúc"]')).toBeNull();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    // Escape lần 2 khi bảng đã đóng: đóng hộp bài
    await act(async () => {
      fireEvent.keyDown(reactionBtn!, { key: 'Escape', bubbles: true });
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    queryClient.clear();
  });

  it('đóng hộp Viết bài lúc đang gửi mà gặp lỗi thì hiện tin nổi và giữ nguyên nháp', async () => {
    let rejectPost: ((err: unknown) => void) | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (rawUrl.endsWith('/api/auth/me')) return jsonResponse(memberMe);
      if (rawUrl.endsWith('/api/health')) return jsonResponse({ status: 'ok' });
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
      if (rawUrl.includes('/api/profiles/prof-member-1/detail')) return jsonResponse({}, 404);
      if (rawUrl.endsWith('/api/posts') && method === 'POST') {
        return new Promise<Response>((_resolve, reject) => {
          rejectPost = reject;
        });
      }
      if (rawUrl.includes('/api/posts') && method === 'GET') {
        return jsonResponse({ items: [makePost()], nextCursor: null });
      }
      return jsonResponse({}, 404);
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    const trigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Nhà mình có gì vui?'),
    );
    await act(async () => {
      fireEvent.click(trigger!);
    });

    const dialog = document.body.querySelector('[role="dialog"]')!;
    const textarea = dialog.querySelector('textarea') as HTMLTextAreaElement;
    await act(async () => {
      fireEvent.change(textarea, { target: { value: 'Nháp đang gửi dở' } });
    });

    const submitBtn = Array.from(dialog.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Đăng bài'),
    );
    await act(async () => {
      fireEvent.click(submitBtn!);
    });

    // Đóng hộp thoại trước khi request thất bại
    const laterBtn = Array.from(dialog.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Để sau'),
    );
    await act(async () => {
      fireEvent.click(laterBtn!);
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // Request lỗi -> hiện tin nổi lỗi và giữ nháp
    await act(async () => {
      rejectPost?.(new TypeError('Failed to fetch'));
    });
    await flushMicrotasks();

    const toastAlert = document.body.querySelector('.ui-toast[role="alert"]');
    expect(toastAlert?.textContent).toContain(
      'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.',
    );
    expect(container.textContent).toContain('Viết tiếp bài đang soạn');
    queryClient.clear();
  });

  it('cho phép tác giả sửa/chia sẻ bài (render @mention thành link), Trưởng họ ghim và xóa thẻ tự động systemGenerated bắt buộc lý do', async () => {
    const profileId = '16bace40-1111-4111-8111-111111111111';
    const clanHeadMe: Me = {
      ...memberMe,
      roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
    };
    const normalPost = makePost({
      id: 'post-own',
      status: 'PUBLISHED',
      content: `Chào @[Nguyễn Văn An](${profileId})`,
      pinned: false,
      official: false,
    });
    const systemPost = makePost({
      id: 'post-sys',
      authorId: memberMe.id,
      embedType: 'EVENT',
      embedPayload: {
        systemGenerated: true,
        eventId: 'evt-1',
        title: 'Giỗ tổ mùa xuân',
        solarDate: '2027-02-10',
      },
      content: 'Sự kiện sắp tới',
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const url = new URL(rawUrl, 'http://localhost');
      const method = init?.method ?? 'GET';
      if (url.pathname === '/api/auth/me') return jsonResponse(clanHeadMe);
      if (url.pathname === '/api/profiles/me') return jsonResponse({ displayName: 'Nguyễn Văn An' });
      if (url.pathname === '/api/clans/current/stats') return jsonResponse({});
      if (url.pathname === '/api/posts' && method === 'GET') {
        return jsonResponse({ items: [normalPost, systemPost], nextCursor: null });
      }
      if (url.pathname === '/api/posts/post-own/pin' && method === 'PATCH') {
        return jsonResponse({ ...normalPost, pinned: true });
      }
      if (url.pathname === '/api/posts/post-own' && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse({ ...normalPost, ...body });
      }
      if (url.pathname === '/api/posts/post-own/share' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        return jsonResponse(
          makePost({
            id: 'post-shared',
            embedType: 'SHARE',
            content: body.message ?? '',
            embedPayload: {
              targetPostId: normalPost.id,
              authorName: normalPost.authorName,
              content: normalPost.content,
              available: true,
            },
          }),
        );
      }
      if (url.pathname === '/api/posts/post-sys' && method === 'DELETE') {
        return jsonResponse({ id: 'post-sys', status: 'DELETED' });
      }
      return jsonResponse({});
    });

    const queryClient = createAppQueryClient();
    await renderHome(queryClient);
    await flushMicrotasks();

    // 1. Thẻ tự động systemGenerated ẩn Chỉnh sửa và bắt nhập lý do khi Xóa
    const menuBtns = Array.from(container.querySelectorAll('button[aria-label="Tùy chọn bài viết"]'));
    expect(menuBtns).toHaveLength(2);
    await act(async () => {
      fireEvent.click(menuBtns[1]);
    });
    const sysMenu = document.body.querySelector('[role="menu"]')!;
    expect(sysMenu.textContent).not.toContain('Chỉnh sửa bài viết');
    const sysDeleteBtn = Array.from(sysMenu.querySelectorAll('[role="menuitem"]')).find((el) =>
      el.textContent?.includes('Xóa bài viết này'),
    )!;
    await act(async () => {
      fireEvent.click(sysDeleteBtn);
    });
    const delDialog = document.body.querySelector('[role="dialog"]')!;
    const reasonBox = delDialog.querySelector('textarea') as HTMLTextAreaElement;
    expect(reasonBox).toBeTruthy();
    await act(async () => {
      fireEvent.change(reasonBox, { target: { value: 'Trùng lịch sự kiện' } });
    });
    const confirmDel = Array.from(delDialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xác nhận xóa'),
    )!;
    await act(async () => {
      fireEvent.click(confirmDel);
    });
    await flushMicrotasks();
    expect(
      fetchSpy.mock.calls.some(([u, i]) => {
        const path = new URL(String(u), 'http://localhost').pathname;
        return path === '/api/posts/post-sys' && i?.method === 'DELETE';
      }),
    ).toBe(true);

    // 2. Ghim bài thường
    const remainingMenuBtn = container.querySelector(
      'button[aria-label="Tùy chọn bài viết"]',
    ) as HTMLButtonElement;
    await act(async () => {
      fireEvent.click(remainingMenuBtn);
    });
    const pinItem = Array.from(document.body.querySelectorAll('[role="menuitem"]')).find((el) =>
      el.textContent?.includes('Ghim bài lên đầu'),
    )!;
    await act(async () => {
      fireEvent.click(pinItem);
    });
    await flushMicrotasks();
    expect(
      fetchSpy.mock.calls.some(([u, i]) => {
        const path = new URL(String(u), 'http://localhost').pathname;
        return path === '/api/posts/post-own/pin' && i?.method === 'PATCH';
      }),
    ).toBe(true);

    // 3. Mở hộp Chia sẻ -> phần xem trước hiển thị link @Nguyễn Văn An, không lộ mã @[...](uuid)
    const shareBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chia sẻ'),
    )!;
    await act(async () => {
      fireEvent.click(shareBtn);
    });
    const shareDialog = document.body.querySelector('[role="dialog"]')!;
    expect(shareDialog.textContent).not.toContain(profileId);
    const previewLink = shareDialog.querySelector(`a[href="/profile/${profileId}"]`);
    expect(previewLink?.textContent).toBe('@Nguyễn Văn An');

    queryClient.clear();
  });
});
