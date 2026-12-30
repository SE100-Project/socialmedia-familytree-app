import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTreeGuideStorageKey } from '../../components/tree/TreeGuideDialog';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { setLanguage } from '../../lib/i18n';
import { MeProvider } from '../../lib/me';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { FamilyTreePage } from './FamilyTreePage';

vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ReactFlow: () => <div data-testid="react-flow-mock" />,
  MiniMap: () => null,
  Handle: () => null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  useReactFlow: () => ({
    fitView: vi.fn(),
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    screenToFlowPosition: vi.fn(),
    setCenter: vi.fn(),
    getZoom: () => 1,
  }),
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function member(id: string, name: string, generation: number, extra: Partial<TreeMember> = {}) {
  return {
    id,
    displayName: name,
    status: 'ALIVE',
    isAnonymous: false,
    isSpouse: false,
    gender: 'MALE',
    generation,
    branchId: 'b1',
    branchName: 'Chi Trưởng',
    birthYear: 1900 + generation * 25,
    deathYear: null,
    deathCalendar: null,
    portraitUrl: null,
    ...extra,
  } as TreeMember;
}

function unit(members: TreeMember[], childCount = 0, parentMemberIds: string[] = []) {
  const [primary] = members;
  return {
    id: primary.id,
    generation: primary.generation,
    branchId: primary.branchId,
    branchName: primary.branchName,
    members,
    childCount,
    parentMemberIds,
  } as TreeFamilyUnit;
}

const root = unit([member('g1', 'Nguyễn Phúc Khang', 1, { status: 'DECEASED' })], 2);
const thinh = unit(
  [
    member('g2a', 'Nguyễn Phúc Thịnh', 2),
    member('vo1', 'Trịnh Thu Nga', 2, { isSpouse: true, gender: 'FEMALE', isDivorced: true }),
    member('vo2', 'Lê Thanh Hà', 2, { isSpouse: true, gender: 'FEMALE' }),
  ],
  2,
  ['g1'],
);
const khai = unit(
  [member('g2b', 'Nguyễn Phúc Khải', 2, { branchId: 'b2', branchName: 'Chi Thứ' })],
  0,
  ['g1'],
);
const me = unit([member('g3', 'Nguyễn Minh An', 3)], 0, ['g2a', 'vo2']);
const hidden = unit([member('g3x', 'Nguyễn Bí Mật', 3, { isAnonymous: true })], 0, ['g2a', 'vo1']);

const children: Record<string, TreeFamilyUnit[]> = { g1: [thinh, khai], g2a: [me, hidden] };

function treeResponse(depth: number, rootId: string | null) {
  const top = [root, thinh, khai, me, hidden].find((u) => u.id === (rootId ?? 'g1'))!;
  const childrenByFamilyId: Record<string, TreeFamilyUnit[]> = {};
  const walk = (u: TreeFamilyUnit, level: number) => {
    if (level >= depth) return;
    childrenByFamilyId[u.id] = children[u.id] ?? [];
    for (const child of childrenByFamilyId[u.id]) walk(child, level + 1);
  };
  walk(top, 1);
  return {
    clanId: 'clan-1',
    totalProfiles: 7,
    connectedProfiles: 7,
    unconnectedCount: 0,
    viewerPlacement: 'PLACED',
    root: top,
    childrenByFamilyId,
    branches: [
      { id: 'b1', name: 'Chi Trưởng' },
      { id: 'b2', name: 'Chi Thứ' },
    ],
  };
}

const viewer = {
  id: 'acc-1',
  phone: '0900000001',
  status: 'ACTIVE',
  clanId: 'clan-1',
  profileId: 'g3',
  roles: [],
  profile: {
    id: 'g3',
    clanId: 'clan-1',
    branchId: 'b1',
    fullName: 'Nguyễn Minh An',
    status: 'ALIVE',
  },
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function flush(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('FamilyTreePage: vòng đời và quanh tôi', () => {
  let container: HTMLDivElement;
  let reactRoot: Root;
  let treeCalls: string[];
  let failDepth: number | null;
  const onSelect = vi.fn();
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    setLanguage('vi');
    vi.stubEnv('VITE_USE_MOCK', 'false');
    setToken('test-token-ring');
    localStorage.setItem(getTreeGuideStorageKey('acc-1'), '1');
    container = document.createElement('div');
    document.body.appendChild(container);
    reactRoot = createRoot(container);
    treeCalls = [];
    failDepth = null;
    onSelect.mockReset();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        'http://localhost',
      );
      if (url.pathname.endsWith('/auth/me')) return json(viewer);
      if (url.pathname.endsWith('/tree')) {
        const depth = Number(url.searchParams.get('depth'));
        treeCalls.push(`${url.searchParams.get('rootId') ?? 'root'}:${depth}`);
        if (failDepth === depth) return json({ message: 'Máy chủ bận' }, 500);
        return json(treeResponse(depth, url.searchParams.get('rootId')));
      }
      if (url.pathname.endsWith('/branches')) {
        return json({
          items: [
            { id: 'b1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 6, branchHead: null },
            { id: 'b2', clanId: 'clan-1', name: 'Chi Thứ', memberCount: 1, branchHead: null },
          ],
          nextCursor: null,
        });
      }
      return json({});
    });
  });

  afterEach(async () => {
    await act(async () => reactRoot.unmount());
    container.remove();
    window.matchMedia = originalMatchMedia;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    setLanguage('vi');
  });

  /** Giả bề rộng cửa sổ cho các truy vấn max-width và min-width. */
  function setWidth(width: number) {
    window.matchMedia = ((query: string) => {
      const max = /max-width: (\d+)px/.exec(query);
      const min = /min-width: (\d+)px/.exec(query);
      const matches =
        (!max || width <= Number(max[1])) && (!min || width >= Number(min[1])) && !!(max || min);
      return {
        matches,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    }) as unknown as typeof window.matchMedia;
  }

  async function render(width = 1440, entry = '/tree') {
    setWidth(width);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      reactRoot.render(
        <QueryClientProvider client={client}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={[entry]}>
                <FamilyTreePage onSelectProfile={onSelect} selectedProfileId={null} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flush();
  }

  const cell = (id: string) => container.querySelector<SVGGElement>(`[data-ring-id="${id}"]`)!;
  const button = (label: string, scope: ParentNode = document) =>
    Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
  const click = async (el: Element | undefined | null) => {
    expect(el).toBeTruthy();
    await act(async () => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(3);
  };
  const press = async (key: string) => {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      );
    });
    await flush(2);
  };
  const focused = () => document.activeElement?.getAttribute('data-ring-id');

  it('máy tính mở vòng đời, chỉ lúc đó mới tải 5 đời', async () => {
    await render(1440, '/tree?view=chart');
    expect(container.querySelector('.tr-ring-svg')).toBeNull();
    expect([...new Set(treeCalls)]).toEqual(['root:2']);
    await click(button('Vòng đời'));
    expect(container.querySelectorAll('[data-ring-id]')).toHaveLength(5);
    expect([...new Set(treeCalls)]).toEqual(['root:2', 'root:5']);
  });

  it('mặc định theo bề rộng: máy tính là vòng đời, điện thoại là quanh tôi', async () => {
    await render(1440);
    expect(container.querySelector('.tr-ring-svg')).not.toBeNull();
    await act(async () => reactRoot.unmount());
    reactRoot = createRoot(container);
    treeCalls = [];
    await render(390, '/tree?view=ring');
    expect(container.querySelector('.tr-ring-svg')).toBeNull();
    expect(container.querySelector('.tr-around-svg')).not.toBeNull();
    expect([...new Set(treeCalls)]).toEqual(['root:2', 'root:10']);
  });

  it('phím mũi tên đi theo đời, Home về mình, Enter mở hồ sơ', async () => {
    await render();
    expect(container.querySelectorAll('[data-ring-id][tabindex="0"]')).toHaveLength(1);
    await act(async () => cell('g3').focus());
    expect(focused()).toBe('g3');
    await press('ArrowRight');
    expect(focused()).toBe('g3x');
    await press('ArrowUp');
    expect(focused()).toBe('g2a');
    await press('ArrowRight');
    expect(focused()).toBe('g2b');
    await press('Home');
    expect(focused()).toBe('g3');
    await press('Enter');
    expect(onSelect).toHaveBeenLastCalledWith('g3');
  });

  it('bấm viền vợ chồng mở bảng, chia con theo từng người, Escape đóng và trả tiêu điểm', async () => {
    await render();
    const arc = container.querySelector<SVGGElement>('[data-spouse-arc="vo1"]')!;
    expect(arc.getAttribute('aria-label')).toBe(
      'Vợ hoặc chồng của Nguyễn Phúc Thịnh: Trịnh Thu Nga, đã ly hôn',
    );
    await act(async () => arc.focus());
    await press('Enter');
    const panel = container.querySelector('.tr-spouse-panel')!;
    expect(panel.textContent).toContain('Vợ của ông Phúc Thịnh');
    const cards = Array.from(panel.querySelectorAll('.tr-spouse-card')).map((c) => c.textContent);
    expect(cards[0]).toContain('Con: Khuyết danh');
    expect(cards[0]).toContain('Đã ly hôn');
    expect(cards[1]).toContain('Con: Minh An');
    expect(cards[1]).toContain('Hiện tại');
    await press('Escape');
    expect(container.querySelector('.tr-spouse-panel')).toBeNull();
    expect(document.activeElement).toBe(arc);
  });

  it('màn hẹp hơn 1280 px mở bảng vợ chồng thành hộp thoại', async () => {
    await render(1000);
    await click(container.querySelector('[data-spouse-arc="vo2"]'));
    expect(container.querySelector('.tr-spouse-panel')).toBeNull();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Lê Thanh Hà');
  });

  it('lọc chi làm mờ phần còn lại, khuyết danh không lộ tên', async () => {
    await render();
    await click(button('Chi Thứ'));
    const dimmed = (id: string) => cell(id).parentElement!.classList.contains('is-dimmed');
    expect(dimmed('g2a')).toBe(true);
    expect(dimmed('g2b')).toBe(false);
    expect(container.innerHTML).not.toContain('Bí Mật');
    expect(cell('g3x').getAttribute('aria-label')).toContain('Khuyết danh');
  });

  it('lấy một người làm tâm rồi quay về toàn họ', async () => {
    await render();
    await click(cell('g2a'));
    await click(button('Lấy Phúc Thịnh làm tâm'));
    expect(treeCalls).toContain('g2a:5');
    expect(container.querySelector('.tr-ring-center')!.getAttribute('data-ring-id')).toBe('g2a');
    expect(cell('g1')).toBeNull();
    await click(container.querySelector('.tr-breadcrumb button'));
    expect(container.querySelector('.tr-ring-center')!.getAttribute('data-ring-id')).toBe('g1');
  });

  it('cột phải có đường về cội nguồn và số người từng chi', async () => {
    await render();
    const side = container.querySelector('.tr-side')!;
    const names = Array.from(side.querySelectorAll('.tr-lineage-name')).map((n) => n.textContent);
    expect(names).toEqual(['Bạn, Minh An', 'Bố Phúc Thịnh', 'Ông Phúc Khang']);
    expect(side.textContent).toContain('Chi Trưởng, 6 người');
  });

  it('tải vòng đời lỗi thì báo và thử lại được', async () => {
    failDepth = 5;
    await render();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Máy chủ bận');
    failDepth = null;
    await click(button('Thử lại'));
    expect(container.querySelector('.tr-ring-svg')).not.toBeNull();
  });

  it('điện thoại: chọn người, lấy làm tâm rồi về chỗ tôi', async () => {
    await render(390);
    const card = () => container.querySelector('.tr-around-card')!;
    expect(card().textContent).toContain('Nguyễn Phúc Thịnh');
    expect(card().textContent).toContain('Bố, đời 2');
    await click(button('Xem hồ sơ'));
    expect(onSelect).toHaveBeenLastCalledWith('g2a');
    await click(button('Lấy làm tâm'));
    const center = () => container.querySelector('.tr-around-svg [data-around-id]')!;
    expect(center().getAttribute('data-around-id')).toBe('g2a');
    expect(container.querySelector('[data-around-id="vo2"]')).not.toBeNull();
    expect(container.querySelector('[data-around-id="vo1"]')).toBeNull();
    await click(container.querySelector('.tr-around-home'));
    expect(center().getAttribute('data-around-id')).toBe('g3');
  });

  it('bản tiếng Anh không còn chữ tiếng Việt ngoài tên người và tên chi', async () => {
    setLanguage('en');
    await render();
    const side = container.querySelector('.tr-side')!;
    expect(side.textContent).toContain('Your line back to the root');
    expect(side.textContent).toContain('Father Phúc Thịnh');
    expect(button('Generations')).toBeTruthy();
    expect(cell('g3x').getAttribute('aria-label')).toContain('Unnamed');
  });
});
