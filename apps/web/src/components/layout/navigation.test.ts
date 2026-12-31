import { describe, expect, it } from 'vitest';
import type { Me } from '../../lib/me';
import { buildNavigation, isNavItemActive, type NavItem } from './navigation';

const member: Me = {
  id: 'acc-member',
  accountCode: 'ACC00002',
  profileId: 'prof-2',
  clanId: 'clan-1',
  roles: [],
  displayName: 'Nguyễn Minh Đức',
};

const branchHead: Me = {
  ...member,
  id: 'acc-branch',
  accountCode: 'ACC00003',
  profileId: 'prof-3',
  roles: [{ type: 'BRANCH_HEAD', clanId: 'clan-1', branchId: 'branch-1' }],
};

const clanHead: Me = {
  ...member,
  id: 'acc-clan',
  accountCode: 'ACC00001',
  profileId: 'prof-1',
  roles: [{ type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null }],
};

const pureTech: Me = {
  id: 'acc-tech',
  accountCode: 'ACC00004',
  profileId: null,
  clanId: null,
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

const onboardingUser: Me = {
  id: 'acc-new',
  accountCode: 'ACC00099',
  profileId: null,
  clanId: null,
  roles: [],
};

const memberAndTech: Me = {
  ...member,
  id: 'acc-member-tech',
  roles: [{ type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null }],
};

const clanHeadAndTech: Me = {
  ...clanHead,
  id: 'acc-clan-tech',
  roles: [
    { type: 'CLAN_HEAD', clanId: 'clan-1', branchId: null },
    { type: 'TECH_SUPPORT', clanId: 'clan-1', branchId: null },
  ],
};

function assertUniqueTargets(items: NavItem[]) {
  const targets = items.map((item) => item.to);
  expect(new Set(targets).size).toBe(targets.length);
}

describe('buildNavigation', () => {
  it('thành viên thường: 4 tab, đủ mục cá nhân, không có nhóm quản lý', () => {
    const nav = buildNavigation(member);
    expect(nav.tabs.map((i) => i.label)).toEqual(['Bảng tin', 'Cây gia phả', 'Lịch họ', 'Quỹ họ']);
    expect(nav.mobile.map((i) => i.to)).toEqual(nav.tabs.map((i) => i.to));
    expect(nav.mobileOverflow).toEqual([]);
    expect(nav.personal.map((i) => i.label)).toEqual([
      'Thành viên',
      'Chi phái',
      'Quan hệ phả hệ',
      'Đề nghị của tôi',
      'Đóng góp của tôi',
      'Bài đã lưu',
    ]);
    expect(nav.groups).toEqual([]);
    expect(nav.create.map((i) => i.label)).toEqual([
      'Viết bài',
      'Đề nghị thêm người',
      'Đề nghị sửa cây',
      'Khai báo đóng góp',
    ]);
    expect(nav.create.find((i) => i.label === 'Đề nghị thêm người')?.to).toBe(
      '/update-requests/new?type=relative',
    );
    expect(nav.create.find((i) => i.label === 'Đề nghị sửa cây')?.to).toBe(
      '/update-requests?tab=mine&new=1',
    );
    assertUniqueTargets(nav.tabs);
    assertUniqueTargets(nav.personal);
    assertUniqueTargets(nav.create);
  });

  it('Trưởng chi: thêm tab Bàn việc, bỏ Quan hệ phả hệ khỏi personal, có nhóm Quản lý chi không gồm Chi và Trưởng chi', () => {
    const nav = buildNavigation(branchHead);
    expect(nav.tabs.map((i) => i.label)).toEqual([
      'Bảng tin',
      'Cây gia phả',
      'Lịch họ',
      'Quỹ họ',
      'Bàn việc',
    ]);
    expect(nav.mobile.map((i) => i.label)).toEqual(['Bảng tin', 'Cây gia phả', 'Lịch họ', 'Bàn việc']);
    expect(nav.mobileOverflow.map((i) => i.to)).toEqual(['/funds']);
    expect(nav.personal.map((i) => i.label)).toEqual([
      'Thành viên',
      'Chi phái',
      'Đề nghị của tôi',
      'Đóng góp của tôi',
      'Bài đã lưu',
    ]);
    expect(nav.groups).toHaveLength(1);
    expect(nav.groups[0].title).toBe('Quản lý chi');
    expect(nav.groups[0].items.some((i) => i.label === 'Chi và Trưởng chi')).toBe(false);
    expect(nav.groups[0].items.find((i) => i.label === 'Quỹ và đợt góp')?.to).toBe(
      '/funds?tab=contributions&scope=managed',
    );
    expect(nav.groups[0].items.some((i) => i.to === '/audit-logs')).toBe(true);
    expect(nav.create.map((i) => i.label)).toEqual([
      'Viết bài',
      'Đề nghị thêm người',
      'Tạo sự kiện',
      'Lập phiếu chi',
      'Mở đợt vận động',
    ]);
    expect(nav.create.find((i) => i.label === 'Mở đợt vận động')?.to).toBe('/funds/campaigns/new');
    assertUniqueTargets([...nav.personal, ...nav.groups.flatMap((g) => g.items)]);
    assertUniqueTargets(nav.create);
  });

  it('Trưởng họ: bỏ Chi phái và Quan hệ phả hệ khỏi personal, có Quản lý toàn họ và Tạo chi mới', () => {
    const nav = buildNavigation(clanHead);
    expect(nav.tabs.map((i) => i.label)).toEqual([
      'Bảng tin',
      'Cây gia phả',
      'Lịch họ',
      'Quỹ họ',
      'Bàn việc',
    ]);
    expect(nav.mobile.map((i) => i.label)).toEqual(['Bảng tin', 'Cây gia phả', 'Lịch họ', 'Bàn việc']);
    expect(nav.mobileOverflow.map((i) => i.to)).toEqual(['/funds']);
    expect(nav.personal.map((i) => i.label)).toEqual([
      'Thành viên',
      'Đề nghị của tôi',
      'Đóng góp của tôi',
      'Bài đã lưu',
    ]);
    expect(nav.groups).toHaveLength(1);
    expect(nav.groups[0].title).toBe('Quản lý toàn họ');
    expect(nav.groups[0].items[0]?.label).toBe('Chi và Trưởng chi');
    expect(nav.create.map((i) => i.label)).toEqual([
      'Viết bài',
      'Đề nghị thêm người',
      'Tạo sự kiện',
      'Lập phiếu chi',
      'Mở đợt vận động',
      'Tạo chi mới',
    ]);
    expect(nav.create.find((i) => i.label === 'Mở đợt vận động')?.to).toBe('/funds/campaigns/new');
    assertUniqueTargets([...nav.personal, ...nav.groups.flatMap((g) => g.items)]);
    assertUniqueTargets(nav.create);
  });

  it('Kỹ thuật viên không có hồ sơ: 4 tab vận hành, personal/groups/create rỗng', () => {
    const nav = buildNavigation(pureTech);
    expect(nav.tabs.map((i) => i.label)).toEqual([
      'Tổng quan',
      'Hỗ trợ dữ liệu',
      'Chuyển Trưởng họ',
      'Nhật ký',
    ]);
    expect(nav.mobile.map((i) => i.to)).toEqual(nav.tabs.map((i) => i.to));
    expect(nav.personal).toEqual([]);
    expect(nav.groups).toEqual([]);
    expect(nav.create).toEqual([]);
    assertUniqueTargets(nav.tabs);
  });

  it('Tài khoản chưa vào dòng họ: 3 tab Tham gia, Lời mời và Tài khoản, còn lại rỗng', () => {
    const nav = buildNavigation(onboardingUser);
    expect(nav.tabs.map((i) => i.label)).toEqual(['Tham gia', 'Lời mời', 'Tài khoản']);
    expect(nav.tabs[0]?.end).toBe(true);
    expect(nav.mobile.map((i) => i.to)).toEqual([
      '/onboarding',
      '/onboarding/invitations',
      '/account',
    ]);
    expect(nav.personal).toEqual([]);
    expect(nav.groups).toEqual([]);
    expect(nav.create).toEqual([]);
    assertUniqueTargets(nav.tabs);
  });

  it('Người vừa có hồ sơ vừa là kỹ thuật viên: có nhóm Vận hành hệ thống và không trùng Nhật ký', () => {
    const navMemberTech = buildNavigation(memberAndTech);
    expect(navMemberTech.groups).toHaveLength(1);
    expect(navMemberTech.groups[0].title).toBe('Vận hành hệ thống');
    expect(navMemberTech.groups[0].items.map((i) => i.to)).toEqual([
      '/tech',
      '/tech/succession',
      '/audit-logs',
    ]);
    assertUniqueTargets([...navMemberTech.personal, ...navMemberTech.groups.flatMap((g) => g.items)]);

    const navHeadTech = buildNavigation(clanHeadAndTech);
    expect(navHeadTech.groups.map((g) => g.title)).toEqual([
      'Quản lý toàn họ',
      'Vận hành hệ thống',
    ]);
    expect(navHeadTech.groups[1].items.map((i) => i.to)).toEqual(['/tech', '/tech/succession']);
    assertUniqueTargets([...navHeadTech.personal, ...navHeadTech.groups.flatMap((g) => g.items)]);
  });
});

describe('isNavItemActive', () => {
  it('phân biệt query tab=mine và tab=inbox trên /update-requests', () => {
    const mine = { to: '/update-requests?tab=mine' };
    const inbox = { to: '/update-requests?tab=inbox' };

    expect(isNavItemActive(mine, { pathname: '/update-requests', search: '?tab=mine' })).toBe(true);
    expect(isNavItemActive(inbox, { pathname: '/update-requests', search: '?tab=mine' })).toBe(
      false,
    );
    expect(isNavItemActive(inbox, { pathname: '/update-requests', search: '?tab=inbox' })).toBe(
      true,
    );
    expect(isNavItemActive(mine, { pathname: '/update-requests', search: '' })).toBe(false);
  });

  it('khớp chính xác khi có end và khớp tiền tố đường dẫn khi không có end', () => {
    expect(isNavItemActive({ to: '/', end: true }, { pathname: '/', search: '' })).toBe(true);
    expect(isNavItemActive({ to: '/', end: true }, { pathname: '/', search: '?new=1' })).toBe(true);
    expect(isNavItemActive({ to: '/', end: true }, { pathname: '/tree', search: '' })).toBe(false);
    expect(isNavItemActive({ to: '/', end: true }, { pathname: '/profile/abc', search: '' })).toBe(
      false,
    );

    expect(isNavItemActive({ to: '/tree' }, { pathname: '/tree', search: '' })).toBe(true);
    expect(isNavItemActive({ to: '/tree' }, { pathname: '/tree/sub', search: '' })).toBe(true);
    expect(isNavItemActive({ to: '/tree' }, { pathname: '/trees', search: '' })).toBe(false);

    expect(isNavItemActive({ to: '/profiles' }, { pathname: '/profile/abc', search: '' })).toBe(
      false,
    );
    expect(isNavItemActive({ to: '/profile' }, { pathname: '/profile/abc', search: '' })).toBe(
      true,
    );
  });

  it('đánh dấu Quỹ và đợt góp ở cả ba tab quản lý và chỉ giữ Quỹ họ sáng ở trang tổng quan /funds', () => {
    const topFunds = { to: '/funds' };
    const myContributions = { to: '/funds?tab=contributions&scope=mine' };
    const manageFunds = { to: '/funds?tab=contributions&scope=managed' };

    for (const search of ['', '?fundId=f1']) {
      expect(isNavItemActive(topFunds, { pathname: '/funds', search })).toBe(true);
    }

    for (const search of [
      '?tab=contributions&scope=mine',
      '?tab=contributions&scope=managed',
      '?tab=expenses',
      '?tab=campaigns',
    ]) {
      expect(isNavItemActive(topFunds, { pathname: '/funds', search })).toBe(false);
    }

    expect(
      isNavItemActive(manageFunds, {
        pathname: '/funds',
        search: '?tab=contributions&scope=managed',
      }),
    ).toBe(true);
    expect(isNavItemActive(manageFunds, { pathname: '/funds', search: '?tab=expenses' })).toBe(
      true,
    );
    expect(isNavItemActive(manageFunds, { pathname: '/funds', search: '?tab=campaigns' })).toBe(
      true,
    );
    expect(isNavItemActive(topFunds, { pathname: '/funds/campaigns/new', search: '' })).toBe(false);
    expect(isNavItemActive(manageFunds, { pathname: '/funds/campaigns/new', search: '' })).toBe(
      true,
    );
    expect(
      isNavItemActive(manageFunds, { pathname: '/funds/campaigns/camp-1/edit', search: '' }),
    ).toBe(true);
    expect(
      isNavItemActive(manageFunds, { pathname: '/funds', search: '?tab=contributions&scope=mine' }),
    ).toBe(false);
    expect(isNavItemActive(manageFunds, { pathname: '/funds', search: '' })).toBe(false);

    expect(
      isNavItemActive(myContributions, {
        pathname: '/funds',
        search: '?tab=contributions&scope=mine',
      }),
    ).toBe(true);
    expect(
      isNavItemActive(myContributions, {
        pathname: '/funds',
        search: '?tab=contributions&scope=managed',
      }),
    ).toBe(false);
  });
});

describe('Đơn gia nhập và Mời gia nhập', () => {
  it('hai mục cùng trang nhưng không sáng cùng lúc', () => {
    const items = buildNavigation(clanHead).groups[0].items.filter((item) =>
      item.to.startsWith('/join-requests'),
    );
    expect(items.map((item) => item.label)).toEqual(['Đơn gia nhập', 'Mời gia nhập']);
    const activeAt = (search: string) =>
      items
        .filter((item) => isNavItemActive(item, { pathname: '/join-requests', search }))
        .map((item) => item.label);
    expect(activeAt('?tab=requests&request=jr-1')).toEqual(['Đơn gia nhập']);
    expect(activeAt('?tab=invite')).toEqual(['Mời gia nhập']);
  });
});
