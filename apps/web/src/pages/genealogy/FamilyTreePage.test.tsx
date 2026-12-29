import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SendInvitation } from '../../components/Invitations';
import { ToastProvider } from '../../components/ui';
import * as apiModule from '../../lib/api';
import { MeProvider, type Me } from '../../lib/me';
import { FamilyTreePage } from './FamilyTreePage';

const fitViewMock = vi.fn();
const screenToFlowPositionMock = vi.fn(({ x, y }: { x: number; y: number }) => ({ x, y }));
const setCenterMock = vi.fn();
const getZoomMock = vi.fn(() => 0.85);
let latestOnMoveEnd: ((event: unknown, viewport: { zoom: number }) => void) | undefined;
let latestFlowNodes: Array<{
  id: string;
  type?: string;
  sourcePosition?: string;
  targetPosition?: string;
  data: Record<string, unknown>;
}> = [];
let latestNodeTypes: Record<string, (props: { data: Record<string, unknown> }) => ReactNode> = {};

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
      sourcePosition?: string;
      targetPosition?: string;
      data: Record<string, unknown>;
    }>;
    nodeTypes?: Record<string, (props: { data: Record<string, unknown> }) => ReactNode>;
    onMoveEnd?: (event: unknown, viewport: { zoom: number }) => void;
  }) => {
    latestFlowNodes = nodes;
    latestNodeTypes = nodeTypes;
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
  Background: () => null,
  Controls: () => null,
  MiniMap: () => null,
  Handle: () => null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  useReactFlow: () => ({
    fitView: fitViewMock,
    screenToFlowPosition: screenToFlowPositionMock,
    setCenter: setCenterMock,
    getZoom: getZoomMock,
  }),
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

describe('FamilyTreePage & SendInvitation — Chờ xếp vị trí và hộp thoại nối vào cây', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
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
              <MemoryRouter>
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
    expect(container.querySelector('#unplaced-profiles-title')).toBeNull();
  });

  it('Trưởng họ thấy danh sách "Chờ xếp vị trí", nối vào cây qua PlaceProfileDialog và tự làm mới cây + danh sách', async () => {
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
          items: [{ id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 2, branchHead: null }],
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
              <MemoryRouter>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(container.querySelector('#unplaced-profiles-title')?.textContent).toContain(
      'Chờ xếp vị trí',
    );
    expect(container.textContent).toContain('Nguyễn Chờ Xếp');
    const initialTreeCalls = treeCalls;
    const initialUnplacedCalls = unplacedCalls;

    const placeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    expect(placeBtn).toBeDefined();
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    // Chọn người thân Nguyễn Minh Quân và nhập lý do
    const relPicker = container.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const opt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Minh Quân'),
    );
    expect(opt).toBeDefined();
    await act(async () => {
      (opt as HTMLElement).click();
    });
    const reasonArea = container.querySelector('#place-profile-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Xác minh con ruột Trưởng họ');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialogForm = container.querySelector('#place-profile-dialog-form') as HTMLFormElement;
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
          items: [{ id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 2, branchHead: null }],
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
              <MemoryRouter>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const placeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    const relPicker = container.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const options = Array.from(container.querySelectorAll('[role="option"]')).map(
      (el) => el.textContent ?? '',
    );
    expect(options.some((text) => text.includes('Nguyễn Trên Cây'))).toBe(true);
    expect(options.some((text) => text.includes('Nguyễn Người Thân Rời'))).toBe(false);
  });

  it('SendInvitation cảnh báo khi chọn hồ sơ chưa có vị trí, mở được hộp thoại nối và vẫn cho gửi lời mời', async () => {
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
              <MemoryRouter>
                <SendInvitation userId={clanHeadMe.id} />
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

    // Thấy cảnh báo + nút "Nối vào cây"
    expect(container.textContent).toContain('chưa có vị trí trên cây gia phả');
    const placeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    expect(placeBtn).toBeDefined();

    // Vẫn cho gửi lời mời bình thường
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
          items: [{ id: 'branch-1', clanId: 'clan-1', name: 'Chi Trưởng', memberCount: 2, branchHead: null }],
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
              <MemoryRouter>
                <FamilyTreePage />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    const placeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nối vào cây'),
    );
    await act(async () => {
      placeBtn!.click();
    });
    await flushUi();

    const relPicker = container.querySelector('#place-profile-relative') as HTMLInputElement;
    await act(async () => {
      relPicker.focus();
      relPicker.dispatchEvent(new Event('focus', { bubbles: true }));
    });
    await flushUi(2);
    const opt = Array.from(container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Nguyễn Minh Quân'),
    );
    await act(async () => {
      (opt as HTMLElement).click();
    });
    const reasonArea = container.querySelector('#place-profile-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Đề nghị nối vào Chi Trưởng');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialogForm = container.querySelector('#place-profile-dialog-form') as HTMLFormElement;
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

describe('FamilyTreePage — UX cây lớn (6 cải tiến)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv('VITE_USE_MOCK', 'false');
    apiModule.setToken('test-token-tree-large');
    fitViewMock.mockClear();
    screenToFlowPositionMock.mockClear();
    setCenterMock.mockClear();
    getZoomMock.mockClear();
    getZoomMock.mockReturnValue(0.85);
    latestOnMoveEnd = undefined;
    latestFlowNodes = [];
    latestNodeTypes = {};
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  async function renderLargeTree(onSelectProfile?: (id: string | null) => void) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(largeTreeViewerMe);
      if (url.includes('/api/tree')) return jsonResponse(largeTreeResponse);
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
              <MemoryRouter>
                <FamilyTreePage onSelectProfile={onSelectProfile} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();
  }

  function findButton(label: string): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes(label),
    );
  }

  it('chuyển sang Mục lục, mở nhánh, "Xem từ đây" và quay về qua Breadcrumb "Toàn cây"', async () => {
    await renderLargeTree();

    const outlineBtn = findButton('Mục lục');
    expect(outlineBtn).toBeDefined();
    await act(async () => {
      outlineBtn!.click();
    });
    await flushUi(2);

    expect(outlineBtn!.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[role="tree"]')).not.toBeNull();
    expect(container.textContent).toContain('Nguyễn Thủy Tổ');
    expect(container.textContent).toContain('Nguyễn Chi Trưởng');
    expect(container.textContent).toContain('Nguyễn Chi Thứ');
    expect(container.textContent).not.toContain('Nguyễn Đời Ba');

    // Bấm "Xem từ đây" trên nhánh Nguyễn Chi Trưởng -> hiện Breadcrumb và tự mở nhánh con
    const focusBtn = container.querySelector(
      'button[aria-label="Xem nhánh từ Nguyễn Chi Trưởng"]',
    ) as HTMLButtonElement | null;
    expect(focusBtn).not.toBeNull();
    await act(async () => {
      focusBtn!.click();
    });
    await flushUi(2);

    const breadcrumb = container.querySelector('.family-tree-breadcrumb');
    expect(breadcrumb).not.toBeNull();
    expect(breadcrumb!.textContent).toContain('Toàn cây');
    expect(breadcrumb!.textContent).toContain('Nguyễn Chi Trưởng');
    expect(container.textContent).toContain('Nguyễn Đời Ba');

    // Bấm "Toàn cây" trên Breadcrumb -> quay lại gốc thủy tổ
    const backAllBtn = findButton('Toàn cây');
    await act(async () => {
      backAllBtn!.click();
    });
    await flushUi(2);

    expect(container.querySelector('.family-tree-breadcrumb')).toBeNull();
    expect(container.textContent).toContain('Nguyễn Thủy Tổ');
  });

  it('nút "Thu gọn bớt" thu gọn tầng đang mở sâu nhất', async () => {
    await renderLargeTree();

    await act(async () => {
      findButton('Mục lục')!.click();
    });
    await flushUi(2);

    // Mở thêm đời 3 (nhánh Nguyễn Chi Trưởng)
    await act(async () => {
      findButton('Mở thêm đời')!.click();
    });
    await flushUi(2);
    expect(container.textContent).toContain('Nguyễn Đời Ba');

    // Thu gọn bớt -> đóng tầng sâu nhất (đời 2 -> ẩn đời 3) nhưng vẫn giữ đời 2
    await act(async () => {
      findButton('Thu gọn bớt')!.click();
    });
    await flushUi(2);
    expect(container.textContent).not.toContain('Nguyễn Đời Ba');
    expect(container.textContent).toContain('Nguyễn Chi Trưởng');
  });

  it('chuyển chế độ Cây ngang và bật/tắt Thẻ gọn cập nhật aria-pressed đúng', async () => {
    await renderLargeTree();

    const horizontalBtn = findButton('Cây ngang')!;
    const verticalBtn = findButton('Cây dọc')!;
    const compactBtn = findButton('Thẻ gọn')!;

    expect(verticalBtn.getAttribute('aria-pressed')).toBe('true');
    expect(horizontalBtn.getAttribute('aria-pressed')).toBe('false');
    expect(compactBtn.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      horizontalBtn.click();
    });
    await flushUi(2);
    expect(horizontalBtn.getAttribute('aria-pressed')).toBe('true');
    expect(verticalBtn.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      compactBtn.click();
    });
    await flushUi(2);
    expect(compactBtn.getAttribute('aria-pressed')).toBe('true');
  });

  it('tìm nhanh không dấu hiện danh sách gợi ý và chọn gợi ý gọi chọn hồ sơ', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);

    const searchInput = container.querySelector('.family-tree-search-input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      searchInput.focus();
      setter?.call(searchInput, 'chi thu');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(2);

    const dropdown = container.querySelector('#family-tree-search-suggestions');
    expect(dropdown).not.toBeNull();
    const optionBtn = dropdown!.querySelector('button.family-tree-search-option') as HTMLButtonElement;
    expect(optionBtn.textContent).toContain('Nguyễn Chi Thứ');

    await act(async () => {
      optionBtn.click();
    });
    await flushUi(2);

    expect(onSelect).toHaveBeenCalledWith('prof-child-2');
    expect(container.querySelector('#family-tree-search-suggestions')).toBeNull();
  });

  it('hiện nút "Vị trí của tôi" khi người dùng đang nằm trên cây và chọn đúng hồ sơ', async () => {
    const onSelect = vi.fn();
    await renderLargeTree(onSelect);

    const myPosBtn = findButton('Vị trí của tôi');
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

    const searchInput = container.querySelector('.family-tree-search-input') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      searchInput.focus();
      setter?.call(searchInput, 'nguyen');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(4);

    const options = Array.from(
      container.querySelectorAll('#family-tree-search-suggestions button.family-tree-search-option'),
    ) as HTMLButtonElement[];
    expect(options.length).toBeGreaterThanOrEqual(2);
    const pickedBtn = options.find((btn) => btn.textContent?.includes('Nguyễn Chi Thứ'))!;
    expect(pickedBtn).toBeDefined();

    fitViewMock.mockClear();
    await act(async () => {
      pickedBtn.click();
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

    const branchSelect = container.querySelector(
      '.family-tree-branch-select',
    ) as HTMLSelectElement;
    await act(async () => {
      branchSelect.value = 'branch-1';
      branchSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(4);

    expect(fitViewMock).toHaveBeenCalledTimes(1);
    fitViewMock.mockClear();

    expect(latestOnMoveEnd).toBeDefined();
    await act(async () => {
      latestOnMoveEnd?.(null, { zoom: 0.4 });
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

    // Đặt vị trí tâm khung gần nút Nguyễn Chi Thứ (không phải nút đầu tiên)
    const targetNode = latestFlowNodes.find((n) => n.id === 'prof-child-2') as
      | (typeof latestFlowNodes)[number] & { position: { x: number; y: number }; width: number; height: number }
      | undefined;
    expect(targetNode).toBeDefined();
    screenToFlowPositionMock.mockReturnValueOnce({
      x: targetNode!.position.x + targetNode!.width / 2,
      y: targetNode!.position.y + targetNode!.height / 2,
    });

    const compactBtn = findButton('Thẻ gọn')!;
    await act(async () => {
      compactBtn.click();
    });
    await flushUi(4);

    expect(compactBtn.getAttribute('aria-pressed')).toBe('true');
    expect(fitViewMock).not.toHaveBeenCalled();
    expect(setCenterMock).toHaveBeenCalledTimes(1);
    const [cx, cy, opts] = setCenterMock.mock.calls[0] as [
      number,
      number,
      { zoom: number; duration: number },
    ];
    const updatedTarget = latestFlowNodes.find((n) => n.id === 'prof-child-2') as
      | (typeof latestFlowNodes)[number] & { position: { x: number; y: number }; width: number; height: number }
      | undefined;
    expect(updatedTarget).toBeDefined();
    expect(cx).toBeCloseTo(updatedTarget!.position.x + updatedTarget!.width / 2, 1);
    expect(cy).toBeCloseTo(updatedTarget!.position.y + updatedTarget!.height / 2, 1);
    expect(opts.zoom).toBe(0.85);
  });

  it('đang lọc chi rồi bấm "Mở nhánh" không gọi lại fitView', async () => {
    await renderLargeTree();
    fitViewMock.mockClear();

    const branchSelect = container.querySelector(
      '.family-tree-branch-select',
    ) as HTMLSelectElement;
    await act(async () => {
      branchSelect.value = 'branch-1';
      branchSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushUi(4);
    expect(fitViewMock).toHaveBeenCalledTimes(1);

    fitViewMock.mockClear();
    const expandChild1Btn = container.querySelector(
      'button[aria-label="Mở nhánh Nguyễn Chi Trưởng"]',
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

    const searchInput = container.querySelector('.family-tree-search-input') as HTMLInputElement;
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
    expect(container.querySelector('#family-tree-search-suggestions')).toBeNull();

    onSelect.mockClear();
    const targetCard = container.querySelector(
      '[data-mock-node-id="prof-child-2"] .family-tree-node',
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

  it('"Vị trí của tôi" hiển thị và tự mở nhánh khi người xem thuộc đời 3 chưa mở', async () => {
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
              <MemoryRouter>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    expect(latestFlowNodes.some((n) => n.id === 'prof-grandchild-1')).toBe(false);
    const myPosBtn = findButton('Vị trí của tôi');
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

  it('"Vị trí của tôi" đời 3 chưa tải trong cache gọi API lần ngược cha mẹ, mở nhánh và căn đúng người', async () => {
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
              <MemoryRouter>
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
      findButton('Vị trí của tôi')!.click();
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

  it('"Vị trí của tôi" cho dâu/rể đời 3 chưa tải lần qua vợ/chồng lên cha và căn đúng nút', async () => {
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
              <MemoryRouter>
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
      findButton('Vị trí của tôi')!.click();
    });
    await flushUi(10);

    // 2 lần gọi đầu là bước lần ngược của "Vị trí của tôi"; lần sau (nếu có) là của ProfileDetailDrawer.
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

    await act(async () => {
      findButton('Cây ngang')!.click();
    });
    await flushUi(3);

    for (const node of latestFlowNodes) {
      expect(node.sourcePosition).toBe('right');
      expect(node.targetPosition).toBe('left');
    }

    await act(async () => {
      findButton('Cây dọc')!.click();
    });
    await flushUi(3);

    for (const node of latestFlowNodes) {
      expect(node.sourcePosition).toBe('bottom');
      expect(node.targetPosition).toBe('top');
    }
  });

  it('"Vị trí của tôi" khi lần xuôi không thấy targetId thì hiện toast và không kẹt pendingFocusMemberId', async () => {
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
        // Trả về danh sách con không chứa targetId để mô phỏng nhánh không tới được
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
              <MemoryRouter>
                <FamilyTreePage onSelectProfile={onSelect} />
              </MemoryRouter>
            </MeProvider>
          </ToastProvider>
        </QueryClientProvider>,
      );
    });
    await flushUi();

    await act(async () => {
      findButton('Vị trí của tôi')!.click();
    });
    await flushUi(8);

    expect(onSelect).toHaveBeenCalledWith('prof-missing-in-children');
    expect(container.textContent).toContain(
      'Chưa tìm thấy vị trí của bạn trên nhánh đang hiển thị; đã mở hồ sơ chi tiết.',
    );

    // Đổi hướng cây sau đó vẫn kích hoạt được auto-focus fitView (không bị kẹt pendingFocusMemberId)
    fitViewMock.mockClear();
    await act(async () => {
      findButton('Cây ngang')!.click();
    });
    await flushUi(4);

    expect(fitViewMock).toHaveBeenCalled();
  });
});
