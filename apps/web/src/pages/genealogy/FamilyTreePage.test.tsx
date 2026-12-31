import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InviteForm } from '../../components/join/InviteForm';
import { getTreeGuideStorageKey } from '../../components/tree/TreeGuideDialog';
import { ToastProvider } from '../../components/ui';
import * as apiModule from '../../lib/api';
import { setLanguage } from '../../lib/i18n';
import { MeProvider, type Me } from '../../lib/me';
import { FamilyTreePage } from './FamilyTreePage';

const fitViewMock = vi.fn();
const zoomInMock = vi.fn();
const zoomOutMock = vi.fn();
const screenToFlowPositionMock = vi.fn(({ x, y }: { x: number; y: number }) => ({ x, y }));
const setCenterMock = vi.fn();
const getZoomMock = vi.fn(() => 0.85);
let latestOnMoveEnd:
  | ((event: unknown, viewport: { x: number; y: number; zoom: number }) => void)
  | undefined;
let latestFlowNodes: Array<{
  id: string;
  type?: string;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  sourcePosition?: string;
  targetPosition?: string;
  data: Record<string, unknown>;
}> = [];
let latestLocationSearch = '';

function LocationProbe() {
  const loc = useLocation();
  latestLocationSearch = loc.search;
  return null;
}

vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ReactFlow: ({
    children,
    nodes = [],
    nodeTypes = {},
    onMoveEnd,
  }: {
    children?: ReactNode;
    nodes?: Array<{
      id: string;
      type?: string;
      position: { x: number; y: number };
      width?: number;
      height?: number;
      sourcePosition?: string;
      targetPosition?: string;
      data: Record<string, unknown>;
    }>;
    nodeTypes?: Record<string, (props: { data: Record<string, unknown> }) => ReactNode>;
    onMoveEnd?: (event: unknown, viewport: { x: number; y: number; zoom: number }) => void;
  }) => {
    latestFlowNodes = nodes;
    latestOnMoveEnd = onMoveEnd;
    const MemberComp = nodeTypes.member;
    return (
      <div data-testid="react-flow-mock">
        {MemberComp &&
          nodes.map((node) => (
            <div key={node.id} data-mock-node-id={node.id}>
              <MemberComp data={node.data} />
            </div>
          ))}
        {children}
      </div>
    );
  },
  MiniMap: () => null,
  Handle: () => null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  useReactFlow: () => ({
    fitView: fitViewMock,
    zoomIn: zoomInMock,
    zoomOut: zoomOutMock,
    screenToFlowPosition: screenToFlowPositionMock,
    setCenter: setCenterMock,
    getZoom: getZoomMock,
  }),
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
}));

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

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function seedGuideSeen(...userIds: string[]) {
  for (const id of userIds) {
    localStorage.setItem(getTreeGuideStorageKey(id), '1');
  }
}

const waitingMemberMe: Me = {
  id: 'acc-waiting-member',
  accountCode: 'ACC00055',
  phone: '0905000055',
  email: 'wait@example.com',
  status: 'ACTIVE',
  profileId: 'prof-waiting-1',
  clanId: 'clan-1',
  roles: [],
};

const clanHeadMe: Me = {
  id: 'acc-head',
  accountCode: 'ACC00001',
  phone: '0901000001',
  email: 'head@example.com',
  status: 'ACTIVE',
  profileId: 'prof-head',
  clanId: 'clan-1',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

const baseTreeResponse = {
  clanId: 'clan-1',
  rootId: 'prof-root',
  totalProfiles: 3,
  connectedProfiles: 2,
  unconnectedCount: 1,
  viewerPlacement: 'PLACED' as const,
  root: {
    id: 'prof-root',
    generation: 1,
    branchId: null,
    branchName: null,
    childCount: 1,
    members: [
      {
        id: 'prof-root',
        displayName: 'Nguyễn Cụ Tổ',
        status: 'DECEASED',
        isAnonymous: false,
        isSpouse: false,
        gender: 'MALE',
        generation: 1,
        branchId: null,
        branchName: null,
        birthYear: 1910,
        deathYear: 1985,
        deathCalendar: 'LUNAR',
        hasAccount: false,
      },
    ],
  },
  childrenByFamilyId: { 'prof-root': [] },
  branches: [{ id: 'branch-1', name: 'Chi Trưởng' }],
};

describe('FamilyTreePage & InviteForm — Chờ xếp vị trí và hộp thoại nối vào cây', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    setLanguage('vi');
    seedGuideSeen(waitingMemberMe.id, clanHeadMe.id);
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-tree');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    setLanguage('vi');
    localStorage.clear();
    sessionStorage.clear();
  });

  it('hiển thị thông báo chờ xếp vị trí cho thành viên có viewerPlacement = WAITING và ẩn danh sách quản lý', async () => {
    let unplacedCalled = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(waitingMemberMe);
      if (url.includes('/api/tree/unplaced')) {
        unplacedCalled = true;
        return jsonResponse({ message: 'Forbidden' }, 403);
      }
      if (url.includes('/api/tree')) {
        return jsonResponse({ ...baseTreeResponse, viewerPlacement: 'WAITING' });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(unplacedCalled).toBe(false);
    expect(container.textContent).toContain('Bạn đã gia nhập, đang chờ xếp vị trí trên cây.');
    expect(container.textContent).not.toContain('hồ sơ chờ xếp vị trí');
  });

  it('Trưởng họ mở hộp thoại "Hồ sơ chờ xếp vị trí", nối vào cây qua PlaceProfileDialog và tự làm mới cây + danh sách', async () => {
    let treeCalls = 0;
    let unplacedCalls = 0;
    let isPlaced = false;
    const placeBodies: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (url.includes('/api/tree/unplaced')) {
        unplacedCalls += 1;
        return jsonResponse({
          items: isPlaced
            ? []
            : [
                {
                  id: 'prof-waiting-1',
                  fullName: 'Nguyễn Chờ Xếp',
                  gender: 'MALE',
                  generation: null,
                  branchId: 'branch-1',
                  branchName: 'Chi Trưởng',
                  hasAccount: true,
                },
              ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/tree')) {
        treeCalls += 1;
        return jsonResponse({
          ...baseTreeResponse,
          unconnectedCount: isPlaced ? 0 : 1,
        });
      }
      if (url.includes('/api/branches')) {
        return jsonResponse({
          items: [
            {
              id: 'branch-1',
              clanId: 'clan-1',
              name: 'Chi Trưởng',
              memberCount: 2,
              branchHead: null,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/profiles')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-head',
              clanId: 'clan-1',
              branchId: 'branch-1',
              accountId: 'acc-head',
              fullName: 'Nguyễn Minh Quân',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: 3,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
            {
              id: 'prof-waiting-1',
              clanId: 'clan-1',
              branchId: 'branch-1',
              accountId: 'acc-waiting-member',
              fullName: 'Nguyễn Chờ Xếp',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      if (url.endsWith('/api/relationships/place') && init?.method === 'POST') {
        placeBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        isPlaced = true;
        return jsonResponse({ mode: 'DIRECT', relationship: { id: 'rel-1' }, placed: true });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(container.textContent).toContain('1 hồ sơ chờ xếp vị trí');
    const viewBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xem',
    );
    expect(viewBtn).toBeDefined();
    await act(async () => {
      viewBtn!.click();
    });
    await flushUi();

    expect(document.body.textContent).toContain('Hồ sơ chờ xếp vị trí');
    expect(document.body.textContent).toContain('Nguyễn Chờ Xếp');
    const initialTreeCalls = treeCalls;
    const initialUnplacedCalls = unplacedCalls;

    const placeBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    expect(placeBtn).toBeDefined();
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    const relPicker = document.body.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const opt = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Minh Quân'),
    );
    expect(opt).toBeDefined();
    await act(async () => {
      (opt as HTMLElement).click();
    });
    const reasonArea = document.body.querySelector('#place-profile-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Xác minh con ruột Trưởng họ');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialogForm = document.body.querySelector('#place-profile-dialog-form') as HTMLFormElement;
    await act(async () => {
      dialogForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(placeBodies).toEqual([
      {
        profileId: 'prof-waiting-1',
        relation: 'CHILD_OF',
        relativeProfileId: 'prof-head',
        reason: 'Xác minh con ruột Trưởng họ',
      },
    ]);
    expect(container.textContent).toContain('Đã nối trực tiếp Nguyễn Chờ Xếp vào cây gia phả.');
    expect(treeCalls).toBeGreaterThan(initialTreeCalls);
    expect(unplacedCalls).toBeGreaterThan(initialUnplacedCalls);
  });

  it('PlaceProfileDialog không cho chọn người thân cũng đang chờ xếp vị trí', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (url.includes('/api/tree/unplaced')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-waiting-1',
              fullName: 'Nguyễn Chờ Xếp',
              gender: 'MALE',
              generation: null,
              branchId: 'branch-1',
              branchName: 'Chi Trưởng',
              hasAccount: true,
            },
            {
              id: 'prof-waiting-rel',
              fullName: 'Nguyễn Người Thân Rời',
              gender: 'MALE',
              generation: null,
              branchId: 'branch-1',
              branchName: 'Chi Trưởng',
              hasAccount: false,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/tree')) {
        return jsonResponse(baseTreeResponse);
      }
      if (url.includes('/api/branches')) {
        return jsonResponse({
          items: [
            {
              id: 'branch-1',
              clanId: 'clan-1',
              name: 'Chi Trưởng',
              memberCount: 2,
              branchHead: null,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/profiles')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-waiting-rel',
              clanId: 'clan-1',
              branchId: 'branch-1',
              accountId: null,
              fullName: 'Nguyễn Người Thân Rời',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
            {
              id: 'prof-on-tree',
              clanId: 'clan-1',
              branchId: 'branch-1',
              accountId: null,
              fullName: 'Nguyễn Trên Cây',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const viewBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xem',
    );
    await act(async () => {
      viewBtn!.click();
    });
    await flushUi();

    const placeBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    const relPicker = document.body.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const options = Array.from(document.body.querySelectorAll('[role="option"]')).map(
      (el) => el.textContent ?? '',
    );
    expect(options.some((text) => text.includes('Nguyễn Trên Cây'))).toBe(true);
    expect(options.some((text) => text.includes('Nguyễn Người Thân Rời'))).toBe(false);
  });

  it('InviteForm cảnh báo khi chọn hồ sơ chưa có vị trí, mở được hộp thoại nối và vẫn cho gửi lời mời', async () => {
    const inviteBodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (url.includes('/api/tree/unplaced')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-unplaced-inv',
              fullName: 'Nguyễn Hồ Sơ Rời',
              gender: 'MALE',
              generation: null,
              branchId: null,
              branchName: null,
              hasAccount: false,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/profiles')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-unplaced-inv',
              clanId: 'clan-1',
              branchId: null,
              accountId: null,
              hasAccount: false,
              fullName: 'Nguyễn Hồ Sơ Rời',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: null,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/invitations') && init?.method === 'POST') {
        inviteBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({
          message: 'Đã gửi lời mời.',
          data: { targetProfile: { fullName: 'Nguyễn Hồ Sơ Rời' } },
        });
      }
      if (url.includes('/api/invitations')) {
        return jsonResponse({ items: [], nextCursor: null });
      }
      return jsonResponse({ items: [], nextCursor: null });
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <InviteForm userId={clanHeadMe.id} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const codeInput = container.querySelector('#invite-code') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(codeInput, 'ACC00099');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
      codeInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const profilePicker = container.querySelector('#invite-profile') as HTMLInputElement;
    await act(async () => {
      profilePicker.focus();
      profilePicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const opt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Hồ Sơ Rời'),
    );
    await act(async () => {
      (opt as HTMLElement).click();
    });
    await flushUi(2);

    expect(container.textContent).toContain('chưa có vị trí trên cây gia phả');
    const placeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    expect(placeBtn).toBeDefined();

    const submitBtn = Array.from(container.querySelectorAll('button[type="submit"]')).find((b) =>
      b.textContent?.includes('Gửi lời mời'),
    ) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);
    await act(async () => {
      submitBtn.click();
    });
    await flushUi();

    expect(inviteBodies).toEqual([
      { targetAccountCode: 'ACC00099', targetProfileId: 'prof-unplaced-inv' },
    ]);
  });

  it('PlaceProfileDialog báo thông báo riêng khi kết quả là REQUEST (gửi đề nghị phê duyệt)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (url.includes('/api/tree/unplaced')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-waiting-req',
              fullName: 'Nguyễn Chờ Duyệt',
              gender: 'MALE',
              generation: null,
              branchId: 'branch-1',
              branchName: 'Chi Trưởng',
              hasAccount: false,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/tree')) return jsonResponse(baseTreeResponse);
      if (url.includes('/api/branches')) {
        return jsonResponse({
          items: [
            {
              id: 'branch-1',
              clanId: 'clan-1',
              name: 'Chi Trưởng',
              memberCount: 2,
              branchHead: null,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/profiles')) {
        return jsonResponse({
          items: [
            {
              id: 'prof-head',
              clanId: 'clan-1',
              branchId: 'branch-1',
              accountId: 'acc-head',
              fullName: 'Nguyễn Minh Quân',
              gender: 'MALE',
              bio: null,
              birthDate: null,
              deathDate: null,
              deathCalendar: null,
              status: 'ALIVE',
              generation: 3,
              createdAt: '2026-01-01T00:00:00.000Z',
              updatedAt: '2026-01-01T00:00:00.000Z',
            },
          ],
          nextCursor: null,
        });
      }
      if (url.endsWith('/api/relationships/place') && init?.method === 'POST') {
        return jsonResponse({ mode: 'REQUEST', requestId: 'req-place-1' });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const viewBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xem',
    );
    await act(async () => {
      viewBtn!.click();
    });
    await flushUi();

    const placeBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    const relPicker = document.body.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const opt = Array.from(document.body.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Minh Quân'),
    );
    await act(async () => {
      (opt as HTMLElement).click();
    });
    const reasonArea = document.body.querySelector('#place-profile-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Đề nghị nối vào Chi Trưởng');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialogForm = document.body.querySelector('#place-profile-dialog-form') as HTMLFormElement;
    await act(async () => {
      dialogForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(container.textContent).toContain('Đã gửi đề nghị nối Nguyễn Chờ Duyệt');
  });
});

const largeTreeViewerMe: Me = {
  id: 'acc-viewer-gen2',
  accountCode: 'ACC00002',
  phone: '0902000002',
  email: 'viewer@example.com',
  status: 'ACTIVE',
  profileId: 'prof-child-1',
  clanId: 'clan-1',
  roles: [],
};

const largeTreeResponse = {
  clanId: 'clan-1',
  rootId: 'prof-root',
  totalProfiles: 6,
  connectedProfiles: 6,
  unconnectedCount: 0,
  viewerPlacement: 'PLACED' as const,
  root: {
    id: 'prof-root',
    generation: 1,
    branchId: null,
    branchName: null,
    childCount: 2,
    members: [
      {
        id: 'prof-root',
        displayName: 'Nguyễn Thủy Tổ',
        status: 'DECEASED',
        isAnonymous: false,
        isSpouse: false,
        gender: 'MALE',
        generation: 1,
        branchId: null,
        branchName: null,
        birthYear: 1910,
        deathYear: 1985,
        deathCalendar: 'LUNAR',
        hasAccount: false,
      },
      {
        id: 'prof-root-spouse',
        displayName: 'Trần Cụ Bà',
        status: 'DECEASED',
        isAnonymous: false,
        isSpouse: true,
        gender: 'FEMALE',
        generation: 1,
        branchId: null,
        branchName: null,
        birthYear: 1915,
        deathYear: 1990,
        deathCalendar: 'SOLAR',
        hasAccount: false,
      },
    ],
  },
  childrenByFamilyId: {
    'prof-root': [
      {
        id: 'prof-child-1',
        generation: 2,
        branchId: 'branch-1',
        branchName: 'Chi Trưởng',
        childCount: 1,
        members: [
          {
            id: 'prof-child-1',
            displayName: 'Nguyễn Chi Trưởng',
            status: 'ALIVE',
            isAnonymous: false,
            isSpouse: false,
            gender: 'MALE',
            generation: 2,
            branchId: 'branch-1',
            branchName: 'Chi Trưởng',
            birthYear: 1950,
            deathYear: null,
            deathCalendar: null,
            hasAccount: true,
          },
        ],
      },
      {
        id: 'prof-child-2',
        generation: 2,
        branchId: 'branch-2',
        branchName: 'Chi Thứ',
        childCount: 0,
        members: [
          {
            id: 'prof-child-2',
            displayName: 'Nguyễn Chi Thứ',
            status: 'ALIVE',
            isAnonymous: false,
            isSpouse: false,
            gender: 'MALE',
            generation: 2,
            branchId: 'branch-2',
            branchName: 'Chi Thứ',
            birthYear: 1954,
            deathYear: null,
            deathCalendar: null,
            hasAccount: false,
          },
        ],
      },
    ],
    'prof-child-1': [
      {
        id: 'prof-grandchild-1',
        generation: 3,
        branchId: 'branch-1',
        branchName: 'Chi Trưởng',
        childCount: 0,
        members: [
          {
            id: 'prof-grandchild-1',
            displayName: 'Nguyễn Đời Ba',
            status: 'ALIVE',
            isAnonymous: false,
            isSpouse: false,
            gender: 'MALE',
            generation: 3,
            branchId: 'branch-1',
            branchName: 'Chi Trưởng',
            birthYear: 1982,
            deathYear: null,
            deathCalendar: null,
            hasAccount: false,
          },
        ],
      },
    ],
  },
  branches: [
    { id: 'branch-1', name: 'Chi Trưởng' },
    { id: 'branch-2', name: 'Chi Thứ' },
  ],
};

describe('FamilyTreePage — Sơ đồ, danh sách, thanh công cụ, hướng dẫn và tiếng Anh', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    setLanguage('vi');
    seedGuideSeen(largeTreeViewerMe.id);
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-tree-large');
    fitViewMock.mockClear();
    zoomInMock.mockClear();
    zoomOutMock.mockClear();
    screenToFlowPositionMock.mockClear();
    setCenterMock.mockClear();
    getZoomMock.mockClear();
    getZoomMock.mockReturnValue(0.85);
    latestOnMoveEnd = undefined;
    latestFlowNodes = [];
    latestLocationSearch = '';
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    setLanguage('vi');
    localStorage.clear();
    sessionStorage.clear();
  });

  async function renderLargeTree(
    onSelectProfile?: (id: string | null) => void,
    options?: {
      initialEntry?: string;
      branchesResponse?: unknown;
      branchesError?: boolean;
    },
  ) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(largeTreeViewerMe);
      if (url.includes('/api/tree')) return jsonResponse(largeTreeResponse);
      if (url.includes('/api/branches')) {
        if (options?.branchesError) {
          return jsonResponse({ message: 'Lỗi tải chi' }, 500);
        }
        return jsonResponse(
          options?.branchesResponse ?? {
            items: [
              {
                id: 'branch-1',
                clanId: 'clan-1',
                name: 'Chi Trưởng',
                memberCount: 2,
                branchHead: {
                  accountId: 'acc-viewer-gen2',
                  profileId: 'prof-child-1',
                  fullName: 'Nguyễn Chi Trưởng',
                },
              },
              {
                id: 'branch-2',
                clanId: 'clan-1',
                name: 'Chi Thứ',
                memberCount: 1,
                branchHead: {
                  accountId: 'acc-other',
                  profileId: null,
                  fullName: 'Nguyễn Chi Thứ',
                },
              },
            ],
            nextCursor: null,
          },
        );
      }
      if (url.includes('/api/profiles/')) {
        const emptyField = { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null };
        return jsonResponse({
          id: 'prof-child-1',
          displayName: 'Nguyễn Chi Trưởng',
          status: 'ALIVE',
          isAnonymous: false,
          isOwner: false,
          gender: 'MALE',
          generation: 2,
          branchId: 'branch-1',
          branchName: 'Chi Trưởng',
          birthDate: null,
          deathDate: null,
          deathCalendar: null,
          bio: null,
          hasAccount: true,
          contact: { phone: emptyField, address: emptyField },
          relations: { parents: [], spouses: [], children: [] },
          events: [],
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={[options?.initialEntry ?? '/tree?view=chart']}>
                <LocationProbe />
                <FamilyTreePage onSelectProfile={onSelectProfile} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();
  }

  function findButton(label: string, scope: ParentNode = container): HTMLButtonElement | undefined {
    return Array.from(scope.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(label),
    );
  }

  async function openViewMenu() {
    const trigger = container.querySelector(
      'button[aria-label="Tùy chọn xem"]',
    ) as HTMLButtonElement | null;
    expect(trigger).not.toBeNull();
    if (trigger!.getAttribute('aria-expanded') !== 'true') {
      await act(async () => {
        trigger!.click();
      });
      await flushUi(2);
    }
    return container.querySelector('[role="menu"]') as HTMLElement;
  }

  async function openSearchInput(): Promise<HTMLInputElement> {
    const existing = container.querySelector('.tr-search-input') as HTMLInputElement | null;
    if (existing) return existing;
    const btn = container.querySelector(
      '.tr-desktop-only button[aria-label="Tìm trên cây"]',
    ) as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    await act(async () => {
      btn!.click();
    });
    await flushUi(2);
    return container.querySelector('.tr-search-input') as HTMLInputElement;
  }

  it('chuyển sang Danh sách (ghi ?view=list), mở nhánh, "Xem từ đây" và quay về qua đường dẫn "Toàn họ"', async () => {
    await renderLargeTree();

    const listBtn = findButton('Danh sách');
    expect(listBtn).toBeDefined();
    await act(async () => {
      listBtn!.click();
    });
    await flushUi(2);

    expect(listBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(latestLocationSearch).toContain('view=list');
    expect(container.querySelector('[role="tree"]')).not.toBeNull();
    expect(container.textContent).toContain('Nguyễn Thủy Tổ');
    expect(container.textContent).toContain('Nguyễn Chi Trưởng');
    expect(container.textContent).toContain('Nguyễn Chi Thứ');
    expect(container.textContent).not.toContain('Nguyễn Đời Ba');

    const focusBtn = container.querySelector(
      'button[aria-label="Xem nhánh từ Nguyễn Chi Trưởng"]',
    ) as HTMLButtonElement | null;
    expect(focusBtn).not.toBeNull();
    await act(async () => {
      focusBtn!.click();
    });
    await flushUi(2);

    const breadcrumb = container.querySelector('.tr-breadcrumb');
    expect(breadcrumb).not.toBeNull();
    expect(breadcrumb!.textContent).toContain('Toàn họ');
    expect(breadcrumb!.textContent).toContain('Nguyễn Chi Trưởng');
    expect(container.textContent).toContain('Nguyễn Đời Ba');

    const backAllBtn = breadcrumb!.querySelector('button') as HTMLButtonElement;
    await act(async () => {
      backAllBtn.click();
    });
    await flushUi(2);

    expect(container.querySelector('.tr-breadcrumb')).toBeNull();
    expect(container.textContent).toContain('Nguyễn Thủy Tổ');
  });

  it('giữ nguyên chi đang lọc khi đổi giữa Sơ đồ và Danh sách', async () => {
    await renderLargeTree();

    const branchBtn = Array.from(container.querySelectorAll('.tr-branch-pill')).find(
      (b) => b.textContent?.trim() === 'Chi Trưởng',
    ) as HTMLButtonElement;
    expect(branchBtn).toBeDefined();
    await act(async () => {
      branchBtn.click();
    });
    await flushUi(2);
    expect(branchBtn.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      findButton('Danh sách')!.click();
    });
    await flushUi(2);
    expect(latestLocationSearch).toContain('view=list');
    expect(branchBtn.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      findButton('Sơ đồ')!.click();
    });
    await flushUi(2);
    expect(latestLocationSearch).toContain('view=chart');
    expect(branchBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('nút "Thu gọn một đời" trong Tùy chọn xem thu gọn tầng đang mở sâu nhất', async () => {
    await renderLargeTree();

    await act(async () => {
      findButton('Danh sách')!.click();
    });
    await flushUi(2);

    const menu1 = await openViewMenu();
    await act(async () => {
      findButton('Mở thêm một đời', menu1)!.click();
    });
    await flushUi(2);
    expect(container.textContent).toContain('Nguyễn Đời Ba');
    expect(container.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      findButton('Thu gọn một đời', menu1)!.click();
    });
    await flushUi(2);
    expect(container.querySelector('[role="menu"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Nguyễn Đời Ba');
    expect(container.textContent).toContain('Nguyễn Chi Trưởng');
  });

  it('chuyển chế độ Cây ngang và bật/tắt Thẻ gọn cập nhật aria-checked đúng', async () => {
    await renderLargeTree();

    const menu = await openViewMenu();
    const horizontalBtn = findButton('Cây ngang', menu)!;
    const verticalBtn = findButton('Cây dọc', menu)!;
    const compactBtn = findButton('Thẻ gọn', menu)!;

    expect(verticalBtn.getAttribute('aria-checked')).toBe('true');
    expect(horizontalBtn.getAttribute('aria-checked')).toBe('false');
    expect(compactBtn.getAttribute('aria-checked')).toBe('false');

    await act(async () => {
      horizontalBtn.click();
    });
    await flushUi(2);
    expect(horizontalBtn.getAttribute('aria-checked')).toBe('true');
    expect(verticalBtn.getAttribute('aria-checked')).toBe('false');

    await act(async () => {
      compactBtn.click();
    });
    await flushUi(2);
    expect(compactBtn.getAttribute('aria-checked')).toBe('true');
  });

  it('tìm nhanh không dấu hiện gợi ý, chọn gợi ý gọi chọn hồ sơ và báo khi không có kết quả', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);

    const searchInput = await openSearchInput();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      searchInput.focus();
      setter?.call(searchInput, 'khong ton tai');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);
    expect(container.textContent).toContain('Không thấy trên phần cây đang mở');
    // Không ai khớp thì cây giữ nguyên độ đậm và có lối sang trang Thành viên với cùng từ khóa.
    expect(container.querySelector('.tr-node--dimmed')).toBeNull();
    const membersLink = Array.from(container.querySelectorAll('a')).find(
      (a) => a.textContent === 'Tìm trong Thành viên',
    );
    expect(membersLink?.getAttribute('href')).toBe('/profiles?q=khong%20ton%20tai');

    expect(searchInput.getAttribute('role')).toBe('combobox');
    expect(searchInput.getAttribute('aria-autocomplete')).toBe('list');
    expect(searchInput.getAttribute('aria-haspopup')).toBe('listbox');
    expect(searchInput.getAttribute('aria-controls')).toBeNull();

    await act(async () => {
      setter?.call(searchInput, 'chi thu');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);

    const dropdown = container.querySelector('#tr-search-suggestions');
    expect(dropdown).not.toBeNull();
    expect(dropdown!.getAttribute('role')).toBe('listbox');
    expect(searchInput.getAttribute('aria-controls')).toBe('tr-search-suggestions');
    const optionItem = dropdown!.querySelector('[role="option"].tr-search-option') as HTMLElement;
    expect(optionItem.textContent).toContain('Nguyễn Chi Thứ');
    expect(optionItem.querySelector('button')).toBeNull();

    await act(async () => {
      optionItem.click();
    });
    await flushUi(2);

    expect(onSelect).toHaveBeenCalledWith('prof-child-2');
    expect(container.querySelector('#tr-search-suggestions')).toBeNull();
    expect(searchInput.getAttribute('aria-controls')).toBeNull();
  });

  it('hiện nút "Về chỗ tôi" khi người dùng đang nằm trên cây và chọn đúng hồ sơ', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);

    const myPosBtn = findButton('Về chỗ tôi');
    expect(myPosBtn).toBeDefined();

    await act(async () => {
      myPosBtn!.click();
    });
    await flushUi(2);

    expect(onSelect).toHaveBeenCalledWith('prof-child-1');
  });

  it('chọn gợi ý tìm kiếm khi nhiều kết quả khớp chỉ căn khung tới đúng người vừa chọn', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);
    fitViewMock.mockClear();

    const searchInput = await openSearchInput();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      searchInput.focus();
      setter?.call(searchInput, 'nguyen');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(4);

    const options = Array.from(
      container.querySelectorAll('#tr-search-suggestions [role="option"].tr-search-option'),
    ) as HTMLElement[];
    expect(options.length).toBeGreaterThanOrEqual(2);
    const pickedOpt = options.find((opt) => opt.textContent?.includes('Nguyễn Chi Thứ'))!;
    expect(pickedOpt).toBeDefined();

    fitViewMock.mockClear();
    await act(async () => {
      pickedOpt.click();
    });
    await flushUi(4);

    expect(onSelect).toHaveBeenCalledWith('prof-child-2');
    expect(fitViewMock).toHaveBeenCalled();
    const lastCall = fitViewMock.mock.calls[fitViewMock.mock.calls.length - 1]?.[0] as {
      nodes?: Array<{ id: string }>;
    };
    expect(lastCall?.nodes).toEqual([{ id: 'prof-child-2' }]);
  });

  it('đang lọc chi và zoom qua mốc 0.55 không bị bật lại fitView', async () => {
    await renderLargeTree();
    fitViewMock.mockClear();

    const branchBtn = Array.from(container.querySelectorAll('.tr-branch-pill')).find(
      (b) => b.textContent?.trim() === 'Chi Trưởng',
    ) as HTMLButtonElement;
    await act(async () => {
      branchBtn.click();
    });
    await flushUi(4);

    expect(fitViewMock).toHaveBeenCalledTimes(1);
    fitViewMock.mockClear();

    expect(latestOnMoveEnd).toBeDefined();
    await act(async () => {
      latestOnMoveEnd?.(null, { x: 0, y: 0, zoom: 0.4 });
    });
    await flushUi(4);

    expect(latestFlowNodes.some((n) => n.data.semanticCompact === true)).toBe(true);
    expect(fitViewMock).not.toHaveBeenCalled();
  });

  it('bật/tắt "Thẻ gọn" không gọi lại fitView và giữ tâm khung ở thẻ gần nhất cùng mức zoom', async () => {
    await renderLargeTree();
    await flushUi(2);
    fitViewMock.mockClear();
    setCenterMock.mockClear();
    getZoomMock.mockReturnValue(0.85);

    const targetNode = latestFlowNodes.find((n) => n.id === 'prof-child-2')!;
    expect(targetNode).toBeDefined();
    screenToFlowPositionMock.mockReturnValueOnce({
      x: targetNode.position.x + (targetNode.width ?? 116) / 2,
      y: targetNode.position.y + (targetNode.height ?? 124) / 2,
    });

    const menu = await openViewMenu();
    const compactBtn = findButton('Thẻ gọn', menu)!;
    await act(async () => {
      compactBtn.click();
    });
    await flushUi(4);

    expect(compactBtn.getAttribute('aria-checked')).toBe('true');
    expect(fitViewMock).not.toHaveBeenCalled();
    expect(setCenterMock).toHaveBeenCalledTimes(1);
    const [cx, cy, opts] = setCenterMock.mock.calls[0] as [
      number,
      number,
      { zoom: number; duration: number },
    ];
    const updatedTarget = latestFlowNodes.find((n) => n.id === 'prof-child-2')!;
    expect(cx).toBeCloseTo(updatedTarget.position.x + (updatedTarget.width ?? 132) / 2, 1);
    expect(cy).toBeCloseTo(updatedTarget.position.y + (updatedTarget.height ?? 48) / 2, 1);
    expect(opts.zoom).toBe(0.85);
  });

  it('đang lọc chi rồi bấm "Mở nhánh" không gọi lại fitView', async () => {
    await renderLargeTree();
    fitViewMock.mockClear();

    const branchBtn = Array.from(container.querySelectorAll('.tr-branch-pill')).find(
      (b) => b.textContent?.trim() === 'Chi Trưởng',
    ) as HTMLButtonElement;
    await act(async () => {
      branchBtn.click();
    });
    await flushUi(4);
    expect(fitViewMock).toHaveBeenCalledTimes(1);

    fitViewMock.mockClear();
    const expandChild1Btn = container.querySelector(
      'button[aria-label="Mở nhánh Nguyễn Chi Trưởng (1 con)"]',
    ) as HTMLButtonElement | null;
    expect(expandChild1Btn).not.toBeNull();
    await act(async () => {
      expandChild1Btn!.click();
    });
    await flushUi(4);

    expect(latestFlowNodes.some((n) => n.id === 'prof-grandchild-1')).toBe(true);
    expect(fitViewMock).not.toHaveBeenCalled();
  });

  it('hỗ trợ bàn phím: ArrowDown + Enter chọn gợi ý tìm kiếm và Enter trên thẻ mở hồ sơ', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);

    const searchInput = await openSearchInput();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      searchInput.focus();
      setter?.call(searchInput, 'nguyen');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);

    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    await flushUi(1);
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await flushUi(2);

    expect(onSelect).toHaveBeenCalledWith('prof-root');
    expect(container.querySelector('#tr-search-suggestions')).toBeNull();

    onSelect.mockClear();
    const targetCard = container.querySelector(
      '[data-mock-node-id="prof-child-2"] .tr-node',
    ) as HTMLElement | null;
    expect(targetCard).not.toBeNull();
    expect(targetCard!.getAttribute('tabindex')).toBe('0');
    expect(targetCard!.getAttribute('role')).toBe('button');

    await act(async () => {
      targetCard!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    });
    await flushUi(2);

    expect(onSelect).toHaveBeenCalledWith('prof-child-2');
  });

  it('danh sách hỗ trợ bàn phím: mũi tên lên/xuống chuyển hàng, phải mở, trái gập, Enter mở hồ sơ', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect, { initialEntry: '/tree?view=list' });

    const rootItem = container.querySelector(
      '[role="treeitem"][data-member-id="prof-root"]',
    ) as HTMLElement;
    expect(rootItem).not.toBeNull();
    await act(async () => {
      rootItem.focus();
      rootItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    // Hàng tiếp theo là Trần Cụ Bà (vợ của cụ tổ)
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('prof-root-spouse');

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
      );
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('prof-child-1');

    // ArrowRight mở nhánh Nguyễn Chi Trưởng -> hiện Nguyễn Đời Ba
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    await flushUi(2);
    expect(container.textContent).toContain('Nguyễn Đời Ba');

    // ArrowLeft gập nhánh Nguyễn Chi Trưởng -> ẩn Nguyễn Đời Ba
    const child1Item = container.querySelector(
      '[role="treeitem"][data-member-id="prof-child-1"]',
    ) as HTMLElement;
    await act(async () => {
      child1Item.focus();
      child1Item.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await flushUi(2);
    expect(container.textContent).not.toContain('Nguyễn Đời Ba');

    // Enter mở hồ sơ
    await act(async () => {
      child1Item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith('prof-child-1');
  });

  it('danh sách: tiêu điểm ở nút trong hàng, mũi tên vẫn chuyển hàng còn Enter để nút xử lý', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect, { initialEntry: '/tree?view=list' });

    const toggle = container.querySelector(
      '[data-outline-member-id="prof-root"] button',
    ) as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    await act(async () => {
      toggle.focus();
      toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelect).not.toHaveBeenCalled();

    await act(async () => {
      toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('prof-root-spouse');
  });

  it('"Về chỗ tôi" hiển thị và tự mở nhánh khi người xem thuộc đời 3 chưa mở', async () => {
    const onSelect = vi.fn();
    const gen3ViewerMe: Me = {
      ...largeTreeViewerMe,
      profileId: 'prof-grandchild-1',
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(gen3ViewerMe);
      if (url.includes('/api/tree')) return jsonResponse(largeTreeResponse);
      if (url.includes('/api/profiles/')) {
        const emptyField = { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null };
        return jsonResponse({
          id: 'prof-grandchild-1',
          displayName: 'Nguyễn Đời Ba',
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
          contact: { phone: emptyField, address: emptyField },
          relations: { parents: [], spouses: [], children: [] },
          events: [],
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(latestFlowNodes.some((n) => n.id === 'prof-grandchild-1')).toBe(false);
    const myPosBtn = findButton('Về chỗ tôi');
    expect(myPosBtn).toBeDefined();

    fitViewMock.mockClear();
    await act(async () => {
      myPosBtn!.click();
    });
    await flushUi(5);

    expect(onSelect).toHaveBeenCalledWith('prof-grandchild-1');
    expect(latestFlowNodes.some((n) => n.id === 'prof-grandchild-1')).toBe(true);
    const lastCall = fitViewMock.mock.calls[fitViewMock.mock.calls.length - 1]?.[0] as {
      nodes?: Array<{ id: string }>;
    };
    expect(lastCall?.nodes).toEqual([{ id: 'prof-grandchild-1' }]);
  });

  it('"Về chỗ tôi" đời 3 chưa tải trong cache gọi API lần ngược cha mẹ, mở nhánh và căn đúng người', async () => {
    const onSelect = vi.fn();
    const gen3UnloadedMe: Me = { ...largeTreeViewerMe, profileId: 'prof-gen3-remote' };
    const rootWithoutGen3 = {
      ...largeTreeResponse,
      totalProfiles: 5,
      connectedProfiles: 5,
      childrenByFamilyId: {
        'prof-root': largeTreeResponse.childrenByFamilyId['prof-root'],
      },
    };
    const detailCalls: string[] = [];
    const childrenCalls: string[] = [];
    const emptyField = { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(gen3UnloadedMe);
      if (url.includes('/api/tree/prof-child-1/children')) {
        childrenCalls.push('prof-child-1');
        return jsonResponse({
          familyId: 'prof-child-1',
          children: [
            {
              id: 'prof-gen3-remote',
              generation: 3,
              branchId: 'branch-1',
              branchName: 'Chi Trưởng',
              childCount: 0,
              members: [
                {
                  id: 'prof-gen3-remote',
                  displayName: 'Nguyễn Đời Ba Từ API',
                  status: 'ALIVE',
                  isAnonymous: false,
                  isSpouse: false,
                  gender: 'MALE',
                  generation: 3,
                  branchId: 'branch-1',
                  branchName: 'Chi Trưởng',
                  birthYear: 1990,
                  deathYear: null,
                  deathCalendar: null,
                  hasAccount: true,
                },
              ],
            },
          ],
        });
      }
      if (url.includes('/api/tree')) return jsonResponse(rootWithoutGen3);
      if (url.includes('/api/profiles/prof-gen3-remote/detail')) {
        detailCalls.push('prof-gen3-remote');
        return jsonResponse({
          id: 'prof-gen3-remote',
          displayName: 'Nguyễn Đời Ba Từ API',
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
          contact: { phone: emptyField, address: emptyField },
          relations: {
            parents: [
              {
                id: 'prof-child-1',
                displayName: 'Nguyễn Chi Trưởng',
                status: 'ALIVE',
                isAnonymous: false,
                generation: 2,
                branchName: 'Chi Trưởng',
              },
            ],
            spouses: [],
            children: [],
          },
          events: [],
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(latestFlowNodes.some((n) => n.id === 'prof-gen3-remote')).toBe(false);
    fitViewMock.mockClear();

    await act(async () => {
      findButton('Về chỗ tôi')!.click();
    });
    await flushUi(8);

    expect(detailCalls).toContain('prof-gen3-remote');
    expect(childrenCalls).toContain('prof-child-1');
    expect(onSelect).toHaveBeenCalledWith('prof-gen3-remote');
    expect(latestFlowNodes.some((n) => n.id === 'prof-gen3-remote')).toBe(true);
    const lastCall = fitViewMock.mock.calls[fitViewMock.mock.calls.length - 1]?.[0] as {
      nodes?: Array<{ id: string }>;
    };
    expect(lastCall?.nodes).toEqual([{ id: 'prof-gen3-remote' }]);
  });

  it('"Về chỗ tôi" cho dâu/rể đời 3 chưa tải lần qua vợ/chồng lên cha và căn đúng nút', async () => {
    const onSelect = vi.fn();
    const spouseViewerMe: Me = { ...largeTreeViewerMe, profileId: 'prof-gen3-spouse' };
    const rootWithoutGen3 = {
      ...largeTreeResponse,
      totalProfiles: 6,
      connectedProfiles: 6,
      childrenByFamilyId: {
        'prof-root': largeTreeResponse.childrenByFamilyId['prof-root'],
      },
    };
    const detailCalls: string[] = [];
    const emptyField = { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(spouseViewerMe);
      if (url.includes('/api/tree/prof-child-1/children')) {
        return jsonResponse({
          familyId: 'prof-child-1',
          children: [
            {
              id: 'prof-gen3-husband',
              generation: 3,
              branchId: 'branch-1',
              branchName: 'Chi Trưởng',
              childCount: 0,
              members: [
                {
                  id: 'prof-gen3-husband',
                  displayName: 'Nguyễn Chồng Đời Ba',
                  status: 'ALIVE',
                  isAnonymous: false,
                  isSpouse: false,
                  gender: 'MALE',
                  generation: 3,
                  branchId: 'branch-1',
                  branchName: 'Chi Trưởng',
                  birthYear: 1990,
                  deathYear: null,
                  deathCalendar: null,
                  hasAccount: true,
                },
                {
                  id: 'prof-gen3-spouse',
                  displayName: 'Trần Con Dâu Đời Ba',
                  status: 'ALIVE',
                  isAnonymous: false,
                  isSpouse: true,
                  gender: 'FEMALE',
                  generation: 3,
                  branchId: 'branch-1',
                  branchName: 'Chi Trưởng',
                  birthYear: 1992,
                  deathYear: null,
                  deathCalendar: null,
                  hasAccount: true,
                },
              ],
            },
          ],
        });
      }
      if (url.includes('/api/tree')) return jsonResponse(rootWithoutGen3);
      if (url.includes('/api/profiles/prof-gen3-spouse/detail')) {
        detailCalls.push('prof-gen3-spouse');
        return jsonResponse({
          id: 'prof-gen3-spouse',
          displayName: 'Trần Con Dâu Đời Ba',
          status: 'ALIVE',
          isAnonymous: false,
          isOwner: true,
          gender: 'FEMALE',
          generation: 3,
          branchId: 'branch-1',
          branchName: 'Chi Trưởng',
          birthDate: null,
          deathDate: null,
          deathCalendar: null,
          bio: null,
          hasAccount: true,
          contact: { phone: emptyField, address: emptyField },
          relations: {
            parents: [],
            spouses: [
              {
                id: 'prof-gen3-husband',
                displayName: 'Nguyễn Chồng Đời Ba',
                status: 'ALIVE',
                isAnonymous: false,
                generation: 3,
                branchName: 'Chi Trưởng',
              },
            ],
            children: [],
          },
          events: [],
        });
      }
      if (url.includes('/api/profiles/prof-gen3-husband/detail')) {
        detailCalls.push('prof-gen3-husband');
        return jsonResponse({
          id: 'prof-gen3-husband',
          displayName: 'Nguyễn Chồng Đời Ba',
          status: 'ALIVE',
          isAnonymous: false,
          isOwner: false,
          gender: 'MALE',
          generation: 3,
          branchId: 'branch-1',
          branchName: 'Chi Trưởng',
          birthDate: null,
          deathDate: null,
          deathCalendar: null,
          bio: null,
          hasAccount: true,
          contact: { phone: emptyField, address: emptyField },
          relations: {
            parents: [
              {
                id: 'prof-child-1',
                displayName: 'Nguyễn Chi Trưởng',
                status: 'ALIVE',
                isAnonymous: false,
                generation: 2,
                branchName: 'Chi Trưởng',
              },
            ],
            spouses: [
              {
                id: 'prof-gen3-spouse',
                displayName: 'Trần Con Dâu Đời Ba',
                status: 'ALIVE',
                isAnonymous: false,
                generation: 3,
                branchName: 'Chi Trưởng',
              },
            ],
            children: [],
          },
          events: [],
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(latestFlowNodes.some((n) => n.id === 'prof-gen3-spouse')).toBe(false);
    fitViewMock.mockClear();

    await act(async () => {
      findButton('Về chỗ tôi')!.click();
    });
    await flushUi(10);

    expect(detailCalls.slice(0, 2)).toEqual(['prof-gen3-spouse', 'prof-gen3-husband']);
    expect(onSelect).toHaveBeenCalledWith('prof-gen3-spouse');
    expect(latestFlowNodes.some((n) => n.id === 'prof-gen3-spouse')).toBe(true);
    const lastCall = fitViewMock.mock.calls[fitViewMock.mock.calls.length - 1]?.[0] as {
      nodes?: Array<{ id: string }>;
    };
    expect(lastCall?.nodes).toEqual([{ id: 'prof-gen3-spouse' }]);
  });

  it('đổi Cây dọc ↔ Cây ngang cập nhật sourcePosition và targetPosition trên mọi nút', async () => {
    await renderLargeTree();

    expect(latestFlowNodes.length).toBeGreaterThan(0);
    for (const node of latestFlowNodes) {
      expect(node.sourcePosition).toBe('bottom');
      expect(node.targetPosition).toBe('top');
    }

    const menu = await openViewMenu();
    await act(async () => {
      findButton('Cây ngang', menu)!.click();
    });
    await flushUi(3);

    for (const node of latestFlowNodes) {
      expect(node.sourcePosition).toBe('right');
      expect(node.targetPosition).toBe('left');
    }

    await act(async () => {
      findButton('Cây dọc', menu)!.click();
    });
    await flushUi(3);

    for (const node of latestFlowNodes) {
      expect(node.sourcePosition).toBe('bottom');
      expect(node.targetPosition).toBe('top');
    }
  });

  it('"Về chỗ tôi" khi lần xuôi không thấy targetId thì hiện toast và không kẹt pendingFocusMemberId', async () => {
    const onSelect = vi.fn();
    const missingInTreeMe: Me = { ...largeTreeViewerMe, profileId: 'prof-missing-in-children' };
    const emptyField = { state: 'NOT_PROVIDED', value: null, scope: null, hiddenMessage: null };
    const rootWithoutGen3 = {
      ...largeTreeResponse,
      childrenByFamilyId: {
        'prof-root': largeTreeResponse.childrenByFamilyId['prof-root'],
      },
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(missingInTreeMe);
      if (url.includes('/api/tree/prof-child-1/children')) {
        return jsonResponse({ familyId: 'prof-child-1', children: [] });
      }
      if (url.includes('/api/tree')) return jsonResponse(rootWithoutGen3);
      if (url.includes('/api/profiles/prof-missing-in-children/detail')) {
        return jsonResponse({
          id: 'prof-missing-in-children',
          displayName: 'Nguyễn Đứt Nhánh',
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
          contact: { phone: emptyField, address: emptyField },
          relations: {
            parents: [
              {
                id: 'prof-child-1',
                displayName: 'Nguyễn Chi Trưởng',
                status: 'ALIVE',
                isAnonymous: false,
                generation: 2,
                branchName: 'Chi Trưởng',
              },
            ],
            spouses: [],
            children: [],
          },
          events: [],
        });
      }
      return jsonResponse({});
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <MeProvider>
              <MemoryRouter initialEntries={['/tree?view=chart']}>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    await act(async () => {
      findButton('Về chỗ tôi')!.click();
    });
    await flushUi(8);

    expect(onSelect).toHaveBeenCalledWith('prof-missing-in-children');
    expect(container.textContent).toContain(
      'Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.',
    );

    fitViewMock.mockClear();
    const menu = await openViewMenu();
    await act(async () => {
      findButton('Cây ngang', menu)!.click();
    });
    await flushUi(4);

    expect(fitViewMock).toHaveBeenCalled();
  });

  it('hướng dẫn đọc cây tự mở một lần cho mỗi tài khoản và không tự mở lại sau khi đã lưu khóa', async () => {
    localStorage.removeItem(getTreeGuideStorageKey(largeTreeViewerMe.id));
    await renderLargeTree();

    expect(document.body.textContent).toContain('Hướng dẫn đọc cây, bước 1 trên 3');
    expect(document.body.textContent).toContain('Mỗi màu là một chi');
    expect(localStorage.getItem(getTreeGuideStorageKey(largeTreeViewerMe.id))).toBe('1');

    // Đi qua bước 2 và 3 rồi đóng
    await act(async () => {
      findButton('Tiếp theo', document.body)!.click();
    });
    expect(document.body.textContent).toContain('Còn sống hay đã mất');

    await act(async () => {
      findButton('Tiếp theo', document.body)!.click();
    });
    expect(document.body.textContent).toContain('Đôi nhẫn cho biết hôn nhân');

    await act(async () => {
      findButton('Bắt đầu xem cây', document.body)!.click();
    });
    expect(document.body.textContent).not.toContain('Hướng dẫn đọc cây, bước');

    // Mount lại lần hai -> không tự mở
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderLargeTree();
    expect(document.body.textContent).not.toContain('Hướng dẫn đọc cây, bước');
  });

  it('khi localStorage ném lỗi thì không tự mở hướng dẫn và cây vẫn hiện bình thường', async () => {
    localStorage.removeItem(getTreeGuideStorageKey(largeTreeViewerMe.id));
    // happy-dom không cho chặn qua Storage.prototype nên thay hẳn window.localStorage.
    const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const deny = () => {
      throw new Error('SecurityError');
    };
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem: deny, setItem: deny },
    });

    try {
      await renderLargeTree();

      expect(container.textContent).toContain('Nguyễn Thủy Tổ');
      expect(document.body.textContent).not.toContain('Hướng dẫn đọc cây, bước');
    } finally {
      if (original) Object.defineProperty(window, 'localStorage', original);
      else delete (window as { localStorage?: Storage }).localStorage;
    }
  });

  it('gắn nhãn Trưởng chi đúng theo branchHead.profileId, bỏ qua khi null và không lỗi cây khi listBranches lỗi', async () => {
    await renderLargeTree();

    const child1Card = container.querySelector('[data-mock-node-id="prof-child-1"]')!;
    const child2Card = container.querySelector('[data-mock-node-id="prof-child-2"]')!;
    expect(child1Card.textContent).toContain('Trưởng chi');
    expect(child2Card.textContent).not.toContain('Trưởng chi');

    // Khi listBranches trả lỗi -> cây vẫn hiện nhưng không có nhãn Trưởng chi
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderLargeTree(undefined, { branchesError: true });

    expect(container.textContent).toContain('Nguyễn Thủy Tổ');
    const child1Retry = container.querySelector('[data-mock-node-id="prof-child-1"]')!;
    expect(child1Retry.textContent).not.toContain('Trưởng chi');
  });

  it('hiển thị đúng bản tiếng Anh cho thanh công cụ, dạng xem và chú giải', async () => {
    setLanguage('en');
    await renderLargeTree();

    expect(container.textContent).toContain('Chart');
    expect(container.textContent).toContain('List');
    expect(container.textContent).toContain('Whole family');
    expect(container.textContent).toContain('Propose update');
    expect(container.textContent).toContain('Find me');
    expect(container.textContent).toContain('View guide');
  });
});
