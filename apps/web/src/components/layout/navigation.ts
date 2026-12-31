import {
  Activity,
  ArrowLeftRight,
  BarChart3,
  Bookmark,
  Building2,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  ContactRound,
  FilePenLine,
  FolderTree,
  HandCoins,
  Headset,
  History,
  Home,
  Inbox,
  Link2,
  Mail,
  Megaphone,
  Network,
  PenLine,
  PiggyBank,
  Receipt,
  Shield,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { invitationsEnabled } from '../../lib/invitations';
import {
  formatRoleLabel,
  getManagedBranchIds,
  isClanHead,
  isPureTechSupport,
  isTechSupport,
  type Me,
} from '../../lib/me';
import { getInitials } from '../../lib/text';

export type NavItem = {
  to: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  end?: boolean;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export type Navigation = {
  tabs: NavItem[];
  mobile: NavItem[];
  /** Tab không đủ chỗ ở thanh dưới điện thoại, hiện trong trang "Thêm". */
  mobileOverflow: NavItem[];
  personal: NavItem[];
  groups: NavGroup[];
  create: NavItem[];
};

export function buildNavigation(user: Me | null): Navigation {
  if (!user) {
    return {
      tabs: [],
      mobile: [],
      mobileOverflow: [],
      personal: [],
      groups: [],
      create: [],
    };
  }

  const hasProfile = Boolean(user.profileId);
  const clanHead = isClanHead(user);
  const isReviewer = clanHead || getManagedBranchIds(user).length > 0;
  const pureTech = isPureTechSupport(user);
  const tech = isTechSupport(user);

  if (pureTech) {
    const tabs: NavItem[] = [
      { to: '/tech', label: 'Tổng quan', icon: Activity, end: true },
      {
        to: '/support?scope=technical',
        label: 'Hỗ trợ dữ liệu',
        shortLabel: 'Hỗ trợ',
        icon: Headset,
      },
      {
        to: '/tech/succession',
        label: 'Chuyển Trưởng họ',
        shortLabel: 'Trưởng họ',
        icon: ArrowLeftRight,
      },
      { to: '/audit-logs', label: 'Nhật ký', icon: History },
    ];
    return {
      tabs,
      mobile: [...tabs],
      mobileOverflow: [],
      personal: [],
      groups: [],
      create: [],
    };
  }

  if (!hasProfile) {
    const tabs: NavItem[] = [
      { to: '/onboarding', label: 'Tham gia', icon: UserPlus, end: true },
      ...(invitationsEnabled
        ? [{ to: '/onboarding/invitations', label: 'Lời mời', icon: Mail }]
        : []),
      { to: '/account', label: 'Tài khoản', icon: Shield },
    ];
    return {
      tabs,
      mobile: [...tabs],
      mobileOverflow: [],
      personal: [],
      groups: [],
      create: [],
    };
  }

  const tabs: NavItem[] = [
    { to: '/', label: 'Bảng tin', icon: Home, end: true },
    { to: '/tree', label: 'Cây gia phả', shortLabel: 'Cây', icon: Network },
    { to: '/calendar', label: 'Lịch họ', shortLabel: 'Lịch', icon: CalendarDays },
    { to: '/funds', label: 'Quỹ họ', shortLabel: 'Quỹ', icon: PiggyBank },
    ...(isReviewer ? [{ to: '/work', label: 'Bàn việc', shortLabel: 'Việc', icon: Inbox }] : []),
  ];

  const personal: NavItem[] = [
    { to: '/profiles', label: 'Thành viên', icon: Users },
    ...(!clanHead ? [{ to: '/branches', label: 'Chi phái', icon: FolderTree }] : []),
    ...(!isReviewer ? [{ to: '/relationships', label: 'Quan hệ phả hệ', icon: Link2 }] : []),
    { to: '/update-requests?tab=mine', label: 'Đề nghị của tôi', icon: FilePenLine },
    {
      to: '/funds?tab=contributions&scope=mine',
      label: 'Đóng góp của tôi',
      icon: HandCoins,
    },
    { to: '/saved', label: 'Bài đã lưu', icon: Bookmark },
  ];

  const groups: NavGroup[] = [];

  if (isReviewer) {
    const manageItems: NavItem[] = [
      ...(clanHead
        ? [{ to: '/branches', label: 'Chi và Trưởng chi', icon: Building2 }]
        : []),
      { to: '/join-requests?tab=requests', label: 'Đơn gia nhập', icon: UserCheck },
      ...(invitationsEnabled
        ? [{ to: '/join-requests?tab=invite', label: 'Mời gia nhập', icon: UserPlus }]
        : []),
      { to: '/update-requests?tab=inbox', label: 'Duyệt phả hệ', icon: ClipboardCheck },
      { to: '/relationships', label: 'Hồ sơ và quan hệ', icon: ContactRound },
      { to: '/funds?tab=contributions&scope=managed', label: 'Quỹ và đợt góp', icon: Wallet },
      { to: '/reports', label: 'Báo cáo', icon: BarChart3 },
      { to: '/audit-logs', label: 'Nhật ký', icon: History },
    ];
    groups.push({
      title: clanHead ? 'Quản lý toàn họ' : 'Quản lý chi',
      items: manageItems,
    });
  }

  if (tech) {
    const techItems: NavItem[] = [
      { to: '/tech', label: 'Tổng quan', icon: Activity, end: true },
      { to: '/tech/succession', label: 'Chuyển Trưởng họ', icon: ArrowLeftRight },
      ...(!isReviewer ? [{ to: '/audit-logs', label: 'Nhật ký', icon: History }] : []),
    ];
    groups.push({
      title: 'Vận hành hệ thống',
      items: techItems,
    });
  }

  const create: NavItem[] = isReviewer
    ? [
        { to: '/?new=1', label: 'Viết bài', icon: PenLine },
        { to: '/update-requests/new?type=relative', label: 'Đề nghị thêm người', icon: UserPlus },
        { to: '/calendar/new', label: 'Tạo sự kiện', icon: CalendarPlus },
        { to: '/funds?tab=expenses&new=1', label: 'Lập phiếu chi', icon: Receipt },
        { to: '/funds/campaigns/new', label: 'Mở đợt vận động', icon: Megaphone },
        ...(clanHead ? [{ to: '/branches?new=1', label: 'Tạo chi mới', icon: Building2 }] : []),
      ]
    : [
        { to: '/?new=1', label: 'Viết bài', icon: PenLine },
        { to: '/update-requests/new?type=relative', label: 'Đề nghị thêm người', icon: UserPlus },
        { to: '/update-requests?tab=mine&new=1', label: 'Đề nghị sửa cây', icon: FilePenLine },
        {
          to: '/funds?tab=contributions&scope=mine&new=1',
          label: 'Khai báo đóng góp',
          icon: HandCoins,
        },
      ];

  // Thanh dưới có tối đa 5 ô gồm cả "Thêm".
  const isOverflow = (item: NavItem) => isReviewer && item.to === '/funds';

  return {
    tabs,
    mobile: tabs.filter((item) => !isOverflow(item)),
    mobileOverflow: tabs.filter(isOverflow),
    personal,
    groups,
    create,
  };
}

export function isNavItemActive(
  item: Pick<NavItem, 'to' | 'end'>,
  location: { pathname: string; search: string },
): boolean {
  const [itemPath, itemQuery] = item.to.split('?');
  const pathMatched = item.end
    ? location.pathname === itemPath
    : location.pathname === itemPath ||
      location.pathname.startsWith(itemPath === '/' ? '/' : `${itemPath}/`);

  if (!pathMatched) return false;
  if (item.to === '/funds') {
    if (location.pathname !== '/funds') return false;
    const actualTab = new URLSearchParams(location.search).get('tab');
    return !actualTab;
  }
  if (!itemQuery) return true;

  const actual = new URLSearchParams(location.search);
  if (item.to === '/funds?tab=contributions&scope=managed') {
    if (location.pathname.startsWith('/funds/campaigns')) return true;
    const actualTab = actual.get('tab');
    const actualScope = actual.get('scope');
    return (
      (actualTab === 'contributions' && actualScope === 'managed') ||
      actualTab === 'expenses' ||
      actualTab === 'campaigns'
    );
  }

  const expected = new URLSearchParams(itemQuery);
  for (const [key, value] of expected.entries()) {
    if (actual.get(key) !== value) return false;
  }
  return true;
}

export function getRoleTranslationKey(user: Me | null): string {
  const raw = formatRoleLabel(user);
  return raw === 'Thành viên' ? 'Thành viên dòng họ' : raw;
}

export function getUserAvatarTone(user: Me | null): 'lam' | 'hoe' {
  return isPureTechSupport(user) ? 'lam' : 'hoe';
}

export function getUserDisplayName(
  user: Me | null,
  t: (text: string, params?: Record<string, string | number>) => string,
  profileDisplayName?: string | null,
): string {
  const knownName = user?.displayName?.trim() || profileDisplayName?.trim() || null;
  if (knownName) return knownName;
  if (isPureTechSupport(user)) return t('Kỹ thuật viên');
  return user?.phone ?? user?.email ?? user?.accountCode ?? t('Thành viên dòng họ');
}

export function getUserAvatarText(
  user: Me | null,
  profileDisplayName?: string | null,
): string {
  const knownName = user?.displayName?.trim() || profileDisplayName?.trim() || null;
  if (knownName) return getInitials(knownName);
  if (isPureTechSupport(user)) return 'KT';
  return getInitials(user?.email ?? user?.phone, 'TV', { person: false });
}

export function formatProfileSubtitle(
  user: Me | null,
  profile: { generation?: number | null; branchName?: string | null } | null | undefined,
  t: (text: string, params?: Record<string, string | number>) => string,
): string {
  const roleLabel = t(getRoleTranslationKey(user));
  if (!user?.profileId) return roleLabel;

  const isHead = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const genText =
    profile?.generation != null ? t('Đời {generation}', { generation: profile.generation }) : null;

  if (isHead) {
    return [genText, roleLabel].filter(Boolean).join(', ');
  }

  const branchName = profile?.branchName?.trim() || null;
  const parts = [genText, branchName].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : roleLabel;
}
