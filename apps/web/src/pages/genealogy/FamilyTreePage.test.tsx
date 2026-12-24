// @vitest-environment happy-dom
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

vi.mock('@xyflow/react', () => ({
  ReactFlowProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ReactFlow: ({ children }: { children?: ReactNode }) => (
    <div data-testid="react-flow-mock">{children}</div>
  ),
  Background: () => null,
  Controls: () => null,
  MiniMap: () => null,
  Handle: () => null,
  Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' },
  useReactFlow: () => ({ fitView: vi.fn() }),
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

  it('PlaceProfileDialog báo vẫn chờ xếp vị trí khi DIRECT trả placed = false', async () => {
    let treeCalls = 0;
    let unplacedCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/api/auth/me')) return jsonResponse(clanHeadMe);
      if (url.includes('/api/tree/unplaced')) {
        unplacedCalls += 1;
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
          ],
          nextCursor: null,
        });
      }
      if (url.includes('/api/tree')) {
        treeCalls += 1;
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
        return jsonResponse({ mode: 'DIRECT', relationship: { id: 'rel-2' }, placed: false });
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

    const initialTreeCalls = treeCalls;
    const initialUnplacedCalls = unplacedCalls;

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
      el.textContent?.includes('Nguyễn Người Thân Rời'),
    );
    expect(opt).toBeDefined();
    await act(async () => {
      (opt as HTMLElement).click();
    });
    const reasonArea = container.querySelector('#place-profile-reason') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(reasonArea, 'Nối tạm với người thân chưa có vị trí');
      reasonArea.dispatchEvent(new Event('input', { bubbles: true }));
      reasonArea.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const dialogForm = container.querySelector('#place-profile-dialog-form') as HTMLFormElement;
    await act(async () => {
      dialogForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushUi();

    expect(container.textContent).toContain(
      'Đã nối quan hệ cho Nguyễn Chờ Xếp, nhưng hồ sơ vẫn chờ xếp vị trí vì người thân được chọn chưa có vị trí trên cây.',
    );
    expect(treeCalls).toBeGreaterThan(initialTreeCalls);
    expect(unplacedCalls).toBeGreaterThan(initialUnplacedCalls);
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
