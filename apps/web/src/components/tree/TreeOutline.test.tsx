import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import type { TreeBranchSummary, TreeFamilyUnit } from '../../lib/tree-api';
import { scrollToOutlineMember, TreeOutline, type TreeOutlineProps } from './TreeOutline';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const branches: TreeBranchSummary[] = [{ id: 'branch-1', name: 'Chi Trưởng' }];

const rootUnit: TreeFamilyUnit = {
  id: 'fam-root',
  generation: 1,
  branchId: null,
  branchName: null,
  childCount: 1,
  members: [
    {
      id: 'm-root',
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
      id: 'm-spouse',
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
};

const childUnit: TreeFamilyUnit = {
  id: 'fam-child',
  generation: 2,
  branchId: 'branch-1',
  branchName: 'Chi Trưởng',
  childCount: 1,
  members: [
    {
      id: 'm-child',
      displayName: 'Nguyễn Con Trưởng',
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
};

const grandchildUnit: TreeFamilyUnit = {
  id: 'fam-grand',
  generation: 3,
  branchId: 'branch-1',
  branchName: 'Chi Trưởng',
  childCount: 0,
  members: [
    {
      id: 'm-grand',
      displayName: 'Nguyễn Cháu Nội',
      status: 'ALIVE',
      isAnonymous: false,
      isSpouse: false,
      gender: 'MALE',
      generation: 3,
      branchId: 'branch-1',
      branchName: 'Chi Trưởng',
      birthYear: 1980,
      deathYear: null,
      deathCalendar: null,
      hasAccount: false,
    },
  ],
};

const childrenById: Record<string, TreeFamilyUnit[]> = {
  'fam-root': [childUnit],
  'fam-child': [grandchildUnit],
};

describe('TreeOutline — bàn phím, tabIndex chạy theo và nút trong hàng', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    setLanguage('vi');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  function makeProps(overrides: Partial<TreeOutlineProps> = {}): TreeOutlineProps {
    return {
      rootUnit,
      childrenById,
      expandedIds: new Set(['fam-root', 'fam-child']),
      statusById: {},
      selectedId: null,
      viewerProfileId: null,
      branches,
      branchHeadProfileIds: new Set(),
      branchFilter: '',
      normalizedSearch: '',
      toggleBranch: vi.fn(),
      retryBranch: vi.fn(),
      selectProfile: vi.fn(),
      focusSubtree: vi.fn(),
      ...overrides,
    };
  }

  async function renderOutline(props: TreeOutlineProps) {
    await act(async () => {
      root.render(<TreeOutline {...props} />);
    });
  }

  it('chuyển role/tabIndex lên li[role=treeitem], giữ một tabIndex=0 và giữ chỗ khi Tab ra vào', async () => {
    const props = makeProps();
    await renderOutline(props);

    // Không có div.tr-outline-row mang role=button hay tabIndex.
    const rows = Array.from(container.querySelectorAll('.tr-outline-row'));
    expect(rows.length).toBe(4);
    for (const row of rows) {
      expect(row.getAttribute('role')).toBeNull();
      expect(row.getAttribute('tabindex')).toBeNull();
      expect(row.getAttribute('data-outline-member-id')).toBeTruthy();
    }

    const items = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    expect(items.map((el) => el.getAttribute('data-member-id'))).toEqual([
      'm-root',
      'm-spouse',
      'm-child',
      'm-grand',
    ]);
    expect(items.filter((el) => el.tabIndex === 0).map((el) => el.dataset.memberId)).toEqual([
      'm-root',
    ]);

    // Chuyển xuống hai hàng tới m-child, rồi bỏ tiêu điểm (Tab ra ngoài).
    await act(async () => {
      items[0].focus();
      items[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('m-spouse');

    await act(async () => {
      items[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('m-child');

    // Chỉ còn đúng một tabIndex=0, nằm ở m-child kể cả khi blur ra ngoài.
    await act(async () => {
      items[2].blur();
    });
    const tabStops = Array.from(
      container.querySelectorAll<HTMLElement>('[role="treeitem"]'),
    ).filter((el) => el.tabIndex === 0);
    expect(tabStops.map((el) => el.dataset.memberId)).toEqual(['m-child']);

    // Khi nhánh đang giữ tiêu điểm bị thu gọn khỏi danh sách -> tabIndex=0 quay về gốc.
    await renderOutline({ ...props, expandedIds: new Set() });
    const afterCollapse = Array.from(
      container.querySelectorAll<HTMLElement>('[role="treeitem"]'),
    ).filter((el) => el.tabIndex === 0);
    expect(afterCollapse.map((el) => el.dataset.memberId)).toEqual(['m-root']);
  });

  it('mũi tên di chuyển đúng, Enter mở đúng hồ sơ (không nổi lên cha), bấm nút trong hàng không mở hồ sơ', async () => {
    const selectProfile = vi.fn();
    const toggleBranch = vi.fn();
    const focusSubtree = vi.fn();
    await renderOutline(makeProps({ selectProfile, toggleBranch, focusSubtree }));

    const grandItem = container.querySelector<HTMLElement>(
      '[role="treeitem"][data-member-id="m-grand"]',
    )!;
    await act(async () => {
      grandItem.focus();
      grandItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    // Sự kiện từ treeitem con không nổi lên gọi selectProfile của cha.
    expect(selectProfile).toHaveBeenCalledTimes(1);
    expect(selectProfile).toHaveBeenCalledWith('m-grand');

    // ArrowLeft trên lá quay về cha trực tiếp (m-child).
    await act(async () => {
      grandItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('m-child');

    // Home về gốc, End về cuối danh sách.
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true }),
      );
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('m-root');

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      );
    });
    expect(document.activeElement?.getAttribute('data-member-id')).toBe('m-grand');

    // Bấm nút thu gọn hoặc nút "Xem từ đây" trong hàng không mở hồ sơ.
    selectProfile.mockClear();
    const toggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-outline-member-id="m-child"] .tr-outline-toggle',
    )!;
    const focusBtn = container.querySelector<HTMLButtonElement>(
      '[data-outline-member-id="m-child"] .tr-outline-focus-btn',
    )!;
    await act(async () => {
      toggleBtn.click();
      focusBtn.click();
    });
    expect(toggleBranch).toHaveBeenCalledWith('fam-child');
    expect(focusSubtree).toHaveBeenCalledWith('fam-child');
    expect(selectProfile).not.toHaveBeenCalled();

    // Enter khi tiêu điểm đang ở nút bên trong hàng cũng không mở hồ sơ.
    await act(async () => {
      toggleBtn.focus();
      toggleBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(selectProfile).not.toHaveBeenCalled();
  });

  it('scrollToOutlineMember dùng behavior auto khi bật giảm chuyển động', async () => {
    await renderOutline(makeProps());
    const row = container.querySelector<HTMLElement>('[data-outline-member-id="m-child"]')!;
    const scrollIntoView = vi.fn();
    row.scrollIntoView = scrollIntoView;

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as MediaQueryList);

    scrollToOutlineMember('m-child');
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });

    matchMediaSpy.mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as MediaQueryList);

    scrollToOutlineMember('m-child');
    expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center', behavior: 'smooth' });
  });
});
