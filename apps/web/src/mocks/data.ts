import type { Me } from '../lib/me';
import type { Clan, JoinRequestRecord, MemberProfile, Relationship } from '../lib/genealogy-api';
import type {
  CampaignView,
  ContributionView,
  FundTransactionView,
  FundView,
} from '../lib/funds-api';
import type { NotificationItem } from '../lib/notifications-api';
import type { VisibilityScope } from '../lib/profile-detail-api';
import type { SupportTicketView } from '../lib/support-api';

export type MockTableRow = { id: number; name: string; status: string };
export const mockRows: MockTableRow[] = [
  { id: 1, name: 'Gia đình Nguyễn', status: 'Hoạt động' },
  { id: 2, name: 'Gia đình Trần', status: 'Chờ duyệt' },
];

export interface MockAccount extends Me {
  password: string;
  label: string;
}

export interface MockBranchRecord {
  id: string;
  clanId: string;
  name: string;
  headAccountId: string | null;
}

export interface MockProfileContact {
  phone: string | null;
  address: string | null;
  phoneScope: VisibilityScope;
  addressScope: VisibilityScope;
}

export interface MockNotificationRecord extends NotificationItem {
  accountId: string;
}

export interface MockFundRecord extends Omit<FundView, 'canManage'> {
  clanId: string;
}

export interface MockCampaignRecord extends Omit<CampaignView, 'canManage'> {
  clanId: string;
}

export interface MockContributionRecord extends Omit<ContributionView, 'canReview'> {
  clanId: string;
  branchId: string | null;
  requesterId: string;
  approverId: string | null;
}

export interface MockFundTransactionRecord extends FundTransactionView {
  clanId: string;
  reason?: string | null;
}

export interface MockSupportTicketRecord
  extends Omit<SupportTicketView, 'availableActions' | 'correctableProfile'> {
  clanId: string;
  branchId: string | null;
  requesterId: string;
  confirmedById: string | null;
  assigneeId: string | null;
}

export const DEMO_CLAN_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_BRANCH_TRUONG_ID = '22222222-2222-4222-8222-222222222201';
export const DEMO_BRANCH_THU_ID = '22222222-2222-4222-8222-222222222202';

export function createInitialMockState(): {
  clan: Clan | null;
  branches: MockBranchRecord[];
  profiles: MemberProfile[];
  relationships: Relationship[];
  accounts: MockAccount[];
  joinRequests: JoinRequestRecord[];
  profileContacts: Record<string, MockProfileContact>;
  notifications: MockNotificationRecord[];
  funds: MockFundRecord[];
  campaigns: MockCampaignRecord[];
  contributions: MockContributionRecord[];
  fundTransactions: MockFundTransactionRecord[];
  supportTickets: MockSupportTicketRecord[];
} {
  const now = '2026-10-25T08:00:00.000Z';

  const clan: Clan = {
    id: DEMO_CLAN_ID,
    clanCode: 'CLAN-NGUYEN-DG',
    name: 'Dòng họ Nguyễn Tộc Đặng Giang',
    rootProfileId: '33333333-3333-4333-8333-333333333301',
    createdAt: now,
  };

  const branches: MockBranchRecord[] = [
    {
      id: DEMO_BRANCH_TRUONG_ID,
      clanId: DEMO_CLAN_ID,
      name: 'Chi Trưởng',
      headAccountId: 'acc-truong-chi',
    },
    {
      id: DEMO_BRANCH_THU_ID,
      clanId: DEMO_CLAN_ID,
      name: 'Chi Thứ',
      headAccountId: null,
    },
  ];

  const profiles: MemberProfile[] = [
    {
      id: '33333333-3333-4333-8333-333333333301',
      clanId: DEMO_CLAN_ID,
      branchId: null,
      accountId: null,
      fullName: 'Nguyễn Phúc Khang',
      gender: 'MALE',
      bio: 'Thủy tổ dòng họ Nguyễn Tộc Đặng Giang.',
      birthDate: '1910-01-01T00:00:00.000Z',
      deathDate: '1985-08-15T00:00:00.000Z',
      deathCalendar: 'LUNAR',
      status: 'DECEASED',
      generation: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333302',
      clanId: DEMO_CLAN_ID,
      branchId: null,
      accountId: null,
      fullName: 'Trần Thị Mơ',
      gender: 'FEMALE',
      bio: 'Phu nhân Thủy tổ.',
      birthDate: '1915-03-10T00:00:00.000Z',
      deathDate: '1992-04-20T00:00:00.000Z',
      deathCalendar: 'LUNAR',
      status: 'DECEASED',
      generation: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333303',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: null,
      fullName: 'Nguyễn Phúc Thịnh',
      gender: 'MALE',
      bio: 'Trưởng nam đời 2, khai lập Chi Trưởng.',
      birthDate: '1938-05-12T00:00:00.000Z',
      deathDate: '2012-11-02T00:00:00.000Z',
      deathCalendar: 'LUNAR',
      status: 'DECEASED',
      generation: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333304',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      accountId: null,
      fullName: 'Nguyễn Phúc Khải',
      gender: 'MALE',
      bio: 'Thứ nam đời 2, khai lập Chi Thứ.',
      birthDate: '1942-09-18T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333305',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: 'acc-truong-ho',
      fullName: 'Nguyễn Minh Quân',
      gender: 'MALE',
      bio: 'Trưởng họ đương nhiệm.',
      birthDate: '1970-06-20T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333306',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: 'acc-truong-chi',
      fullName: 'Nguyễn Quốc Hưng',
      gender: 'MALE',
      bio: 'Trưởng Chi Trưởng.',
      birthDate: '1974-02-14T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333307',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      accountId: 'acc-thanh-vien',
      fullName: 'Nguyễn Minh An',
      gender: 'MALE',
      bio: 'Thành viên Chi Thứ.',
      birthDate: '1998-08-22T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333308',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: null,
      fullName: 'Nguyễn Gia Bảo',
      gender: 'MALE',
      bio: 'Thế hệ trẻ đời 4.',
      birthDate: '2003-04-11T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 4,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333309',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: null,
      fullName: 'Lê Thị Hoa',
      gender: 'FEMALE',
      bio: 'Phu nhân cụ Nguyễn Phúc Thịnh.',
      birthDate: '1940-07-15T00:00:00.000Z',
      deathDate: '2016-09-10T00:00:00.000Z',
      deathCalendar: 'LUNAR',
      status: 'DECEASED',
      generation: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333310',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      accountId: null,
      fullName: 'Hoàng Thị Cúc',
      gender: 'FEMALE',
      bio: 'Vợ Trưởng họ Nguyễn Minh Quân.',
      birthDate: '1973-03-08T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333311',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      accountId: null,
      fullName: 'Hồ sơ đã ẩn danh',
      gender: 'MALE',
      bio: 'Hồ sơ trung gian đã xóa mềm.',
      birthDate: '1975-01-01T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'REMOVED',
      generation: 3,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: '33333333-3333-4333-8333-333333333312',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      accountId: null,
      fullName: 'Nguyễn Hoàng Anh',
      gender: 'MALE',
      bio: 'Hậu duệ đời 4 Chi Thứ.',
      birthDate: '2005-11-20T00:00:00.000Z',
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: 4,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const relationships: Relationship[] = [
    {
      id: '44444444-4444-4444-8444-444444444401',
      type: 'SPOUSE',
      fromId: profiles[0].id,
      toId: profiles[1].id,
      startDate: '1935-01-01T00:00:00.000Z',
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444402',
      type: 'PARENT_CHILD',
      fromId: profiles[0].id,
      toId: profiles[2].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444403',
      type: 'PARENT_CHILD',
      fromId: profiles[0].id,
      toId: profiles[3].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444404',
      type: 'PARENT_CHILD',
      fromId: profiles[2].id,
      toId: profiles[4].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444405',
      type: 'PARENT_CHILD',
      fromId: profiles[2].id,
      toId: profiles[5].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444406',
      type: 'PARENT_CHILD',
      fromId: profiles[3].id,
      toId: profiles[6].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444407',
      type: 'PARENT_CHILD',
      fromId: profiles[4].id,
      toId: profiles[7].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444408',
      type: 'SPOUSE',
      fromId: profiles[2].id,
      toId: profiles[8].id,
      startDate: '1960-01-01T00:00:00.000Z',
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444409',
      type: 'SPOUSE',
      fromId: profiles[4].id,
      toId: profiles[9].id,
      startDate: '1996-01-01T00:00:00.000Z',
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444410',
      type: 'PARENT_CHILD',
      fromId: profiles[3].id,
      toId: profiles[10].id,
      startDate: null,
      active: true,
    },
    {
      id: '44444444-4444-4444-8444-444444444411',
      type: 'PARENT_CHILD',
      fromId: profiles[10].id,
      toId: profiles[11].id,
      startDate: null,
      active: true,
    },
  ];

  const accounts: MockAccount[] = [
    {
      id: 'acc-truong-ho',
      accountCode: 'ACC00001',
      phone: '0901000001',
      email: 'truongho@giapha.vn',
      password: 'Dev@123456',
      label: 'Trưởng họ (toàn quyền)',
      displayName: profiles[4].fullName,
      personalInfo: {
        displayName: profiles[4].fullName,
        gender: profiles[4].gender,
        birthDate: profiles[4].birthDate ?? null,
      },
      status: 'ACTIVE',
      profileId: profiles[4].id,
      clanId: DEMO_CLAN_ID,
      profileLinks: [{ clanId: DEMO_CLAN_ID, profileId: profiles[4].id }],
      roles: [{ type: 'CLAN_HEAD', clanId: DEMO_CLAN_ID, branchId: null }],
    },
    {
      id: 'acc-truong-chi',
      accountCode: 'ACC00002',
      phone: '0901000002',
      email: 'truongchi@giapha.vn',
      password: 'Dev@123456',
      label: 'Trưởng Chi Trưởng',
      displayName: profiles[5].fullName,
      personalInfo: {
        displayName: profiles[5].fullName,
        gender: profiles[5].gender,
        birthDate: profiles[5].birthDate ?? null,
      },
      status: 'ACTIVE',
      profileId: profiles[5].id,
      clanId: DEMO_CLAN_ID,
      profileLinks: [{ clanId: DEMO_CLAN_ID, profileId: profiles[5].id }],
      roles: [{ type: 'BRANCH_HEAD', clanId: DEMO_CLAN_ID, branchId: DEMO_BRANCH_TRUONG_ID }],
    },
    {
      id: 'acc-thanh-vien',
      accountCode: 'ACC00003',
      phone: '0901000003',
      email: 'thanhvien@giapha.vn',
      password: 'Dev@123456',
      label: 'Thành viên Chi Thứ',
      displayName: profiles[6].fullName,
      personalInfo: {
        displayName: profiles[6].fullName,
        gender: profiles[6].gender,
        birthDate: profiles[6].birthDate ?? null,
      },
      status: 'ACTIVE',
      profileId: profiles[6].id,
      clanId: DEMO_CLAN_ID,
      profileLinks: [{ clanId: DEMO_CLAN_ID, profileId: profiles[6].id }],
      roles: [],
    },
    {
      id: 'acc-ky-thuat-vien',
      accountCode: 'ACC00004',
      phone: '0901000004',
      email: 'kythuatvien@giapha.vn',
      password: 'Dev@123456',
      label: 'Kỹ thuật viên hệ thống',
      displayName: 'Kỹ thuật viên Hệ thống',
      personalInfo: {
        displayName: 'Kỹ thuật viên Hệ thống',
        gender: 'OTHER',
        birthDate: null,
      },
      status: 'ACTIVE',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [{ type: 'TECH_SUPPORT', clanId: DEMO_CLAN_ID, branchId: null }],
    },
    {
      id: 'acc-moi',
      accountCode: 'ACC00099',
      phone: '0901000099',
      email: 'nguoidungmoi@giapha.vn',
      password: 'Dev@123456',
      label: 'Tài khoản mới (chưa vào dòng họ)',
      displayName: 'Nguyễn Minh An',
      personalInfo: {
        displayName: 'Nguyễn Minh An',
        gender: 'MALE',
        birthDate: '1998-05-20',
      },
      status: 'ACTIVE',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    },
  ];

  const profileContacts: Record<string, MockProfileContact> = {
    [profiles[4].id]: {
      phone: '0901000001',
      address: '12 Nguyễn Huệ, Quận 1, TP.HCM',
      phoneScope: 'CLAN',
      addressScope: 'BRANCH',
    },
    [profiles[5].id]: {
      phone: '0901000002',
      address: '45 Lê Lợi, Hải Phòng',
      phoneScope: 'BRANCH',
      addressScope: 'PRIVATE',
    },
    [profiles[6].id]: {
      phone: '0901000003',
      address: '88 Trần Phú, Đà Nẵng',
      phoneScope: 'PRIVATE',
      addressScope: 'BRANCH',
    },
    // Dữ liệu nhạy cảm giả lập cho hồ sơ REMOVED để kiểm chứng tuyệt đối không rò rỉ ra API/UI.
    [profiles[10].id]: {
      phone: '0999888777',
      address: 'Địa chỉ bí mật',
      phoneScope: 'CLAN',
      addressScope: 'CLAN',
    },
  };

  const notifications: MockNotificationRecord[] = [
    {
      id: '77777777-7777-4777-8777-777777777701',
      accountId: 'acc-truong-ho',
      type: 'JOIN_REQUEST_CREATED',
      content: 'Có yêu cầu gia nhập mới (#A1B2C3D4) đang chờ duyệt.',
      refType: 'JOIN_REQUEST',
      refId: 'a1b2c3d4-1111-4111-8111-111111111101',
      read: false,
      createdAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777702',
      accountId: 'acc-truong-ho',
      type: 'PROFILE_REQUEST_ESCALATED',
      content: 'Yêu cầu phả hệ (chỉnh sửa hồ sơ) (#B2C3D4E5) đã được chuyển cấp lên Trưởng họ chờ duyệt.',
      refType: 'PROFILE_UPDATE_REQUEST',
      refId: 'b2c3d4e5-1111-4111-8111-111111111102',
      read: false,
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777703',
      accountId: 'acc-truong-ho',
      type: 'EVENT_REMINDER',
      content: 'Sự kiện Giỗ tổ dòng họ sắp diễn ra sau 7 ngày.',
      refType: 'EVENT',
      refId: 'c3d4e5f6-1111-4111-8111-111111111103',
      read: true,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777704',
      accountId: 'acc-truong-chi',
      type: 'PROFILE_REQUEST_CREATED',
      content: 'Có yêu cầu phả hệ (thêm con) (#D4E5F6A7) đang chờ duyệt.',
      refType: 'PROFILE_UPDATE_REQUEST',
      refId: 'd4e5f6a7-1111-4111-8111-111111111104',
      read: false,
      createdAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777705',
      accountId: 'acc-truong-chi',
      type: 'INVITATION_ACCEPTED',
      content: 'Lời mời gia nhập (#E5F6A7B8) đã được chấp nhận.',
      refType: 'INVITATION',
      refId: 'e5f6a7b8-1111-4111-8111-111111111105',
      read: true,
      createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777706',
      accountId: 'acc-thanh-vien',
      type: 'PROFILE_REQUEST_APPROVED',
      content: 'Yêu cầu phả hệ (chỉnh sửa hồ sơ) (#F6A7B8C9) của bạn đã được phê duyệt.',
      refType: 'PROFILE_UPDATE_REQUEST',
      refId: 'f6a7b8c9-1111-4111-8111-111111111106',
      read: false,
      createdAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777707',
      accountId: 'acc-thanh-vien',
      type: 'POST_COMMENTED',
      content: 'Có bình luận mới trong bài viết của bạn trên bảng tin.',
      refType: 'POST',
      refId: 'a7b8c9d0-1111-4111-8111-111111111107',
      read: false,
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777708',
      accountId: 'acc-moi',
      type: 'INVITATION_RECEIVED',
      content: 'Bạn có lời mời gia nhập dòng họ (#B8C9D0E1) đang chờ xác nhận.',
      refType: 'INVITATION',
      refId: 'b8c9d0e1-1111-4111-8111-111111111108',
      read: false,
      createdAt: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777709',
      accountId: 'acc-truong-ho',
      type: 'JOIN_REQUEST_ESCALATED',
      content: 'Yêu cầu gia nhập (#C9D0E1F2) đã được chuyển cấp lên Trưởng họ chờ duyệt.',
      refType: 'JOIN_REQUEST',
      refId: 'c9d0e1f2-1111-4111-8111-111111111109',
      read: false,
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777710',
      accountId: 'acc-truong-ho',
      type: 'CONTRIBUTION_CREATED',
      content: 'Có đề nghị ghi nhận đóng góp mới (#D0E1F2A3) đang chờ đối chiếu.',
      refType: 'CONTRIBUTION_REQUEST',
      refId: 'd0e1f2a3-1111-4111-8111-111111111110',
      read: false,
      createdAt: new Date(Date.now() - 50 * 60 * 1000).toISOString(),
    },
    {
      id: '77777777-7777-4777-8777-777777777711',
      accountId: 'acc-ky-thuat-vien',
      type: 'SUPPORT_TICKET_CREATED',
      content: 'Có phiếu hỗ trợ xử lý dữ liệu mới (#E1F2A3B4) cần kiểm tra.',
      refType: 'SUPPORT_TICKET',
      refId: 'e1f2a3b4-1111-4111-8111-111111111111',
      read: false,
      createdAt: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
    },
  ];

  const funds: MockFundRecord[] = [
    {
      id: '88888888-8888-4888-8888-888888888801',
      clanId: DEMO_CLAN_ID,
      code: 'KHUYEN-HOC',
      name: 'Quỹ Khuyến học dòng họ',
      purpose: 'Khen thưởng con cháu đạt thành tích học tập tốt hằng năm.',
      scope: 'CLAN',
      branchId: null,
      branchName: null,
      currency: 'VND',
      openingBalance: 0,
      totalIncome: 15000000,
      totalExpense: 3000000,
      balance: 12000000,
      version: 1,
    },
    {
      id: '88888888-8888-4888-8888-888888888802',
      clanId: DEMO_CLAN_ID,
      code: 'CHI-TRUONG',
      name: 'Quỹ sinh hoạt Chi Trưởng',
      purpose: 'Phục vụ lễ giỗ và hoạt động gắn kết trong Chi Trưởng.',
      scope: 'BRANCH',
      branchId: DEMO_BRANCH_TRUONG_ID,
      branchName: 'Chi Trưởng',
      currency: 'VND',
      openingBalance: 0,
      totalIncome: 5000000,
      totalExpense: 1500000,
      balance: 3500000,
      version: 1,
    },
    {
      id: '88888888-8888-4888-8888-888888888803',
      clanId: DEMO_CLAN_ID,
      code: 'CHI-THU',
      name: 'Quỹ sinh hoạt Chi Thứ',
      purpose: 'Quỹ hương khói và thăm hỏi trong Chi Thứ.',
      scope: 'BRANCH',
      branchId: DEMO_BRANCH_THU_ID,
      branchName: 'Chi Thứ',
      currency: 'VND',
      openingBalance: 0,
      totalIncome: 2000000,
      totalExpense: 0,
      balance: 2000000,
      version: 1,
    },
  ];

  const campaigns: MockCampaignRecord[] = [
    {
      id: '88888888-8888-4888-8888-888888889901',
      clanId: DEMO_CLAN_ID,
      fundId: funds[0].id,
      fundName: funds[0].name,
      branchId: null,
      name: 'Vận động khuyến học năm 2027',
      purpose: 'Chuẩn bị học bổng cho các cháu năm học mới.',
      audience: 'Con cháu trong dòng họ đang công tác',
      currency: 'VND',
      targetAmount: 50000000,
      raisedAmount: 15000000,
      contributionCount: 6,
      startDate: '2026-12-01',
      endDate: '2027-06-30',
      status: 'OPEN',
      closedAt: null,
      version: 1,
    },
    {
      id: '88888888-8888-4888-8888-888888889902',
      clanId: DEMO_CLAN_ID,
      fundId: funds[1].id,
      fundName: funds[1].name,
      branchId: DEMO_BRANCH_TRUONG_ID,
      name: 'Chuẩn bị lễ giỗ đầu năm Chi Trưởng',
      purpose: 'Chi phí lễ vật và họp mặt con cháu Chi Trưởng.',
      audience: 'Thành viên Chi Trưởng',
      currency: 'VND',
      targetAmount: 10000000,
      raisedAmount: 5000000,
      contributionCount: 4,
      startDate: '2027-01-10',
      endDate: '2027-02-20',
      status: 'UPCOMING',
      closedAt: null,
      version: 1,
    },
    {
      id: '88888888-8888-4888-8888-888888889903',
      clanId: DEMO_CLAN_ID,
      fundId: funds[0].id,
      fundName: funds[0].name,
      branchId: null,
      name: 'Học bổng hè 2026',
      purpose: 'Đã hoàn tất phát thưởng cho các cháu xuất sắc.',
      audience: 'Toàn dòng họ',
      currency: 'VND',
      targetAmount: 20000000,
      raisedAmount: 20000000,
      contributionCount: 12,
      startDate: '2026-05-01',
      endDate: '2026-07-31',
      status: 'CLOSED',
      closedAt: '2026-08-01T08:00:00.000Z',
      version: 2,
    },
  ];

  const fundTransactions: MockFundTransactionRecord[] = [
    {
      id: '99999999-9999-4999-8999-999999990001',
      clanId: DEMO_CLAN_ID,
      fundId: funds[0].id,
      fundName: funds[0].name,
      branchId: null,
      type: 'INCOME',
      currency: 'VND',
      amount: 1000000,
      occurredDate: '2026-12-10',
      description: 'Đóng góp cho đợt "Vận động khuyến học năm 2027"',
      beneficiaryName: null,
      contributionRequestId: '99999999-9999-4999-8999-999999991002',
      reversesId: null,
      reversedById: null,
      adjustmentOfId: null,
      adjustedById: null,
      isReversed: false,
      isReversal: false,
      createdById: 'acc-truong-ho',
      createdByName: profiles[4].fullName ?? 'Trưởng họ',
      createdAt: '2026-12-10T09:30:00.000Z',
      vouchers: [],
    },
    {
      id: '99999999-9999-4999-8999-999999990002',
      clanId: DEMO_CLAN_ID,
      fundId: funds[0].id,
      fundName: funds[0].name,
      branchId: null,
      type: 'EXPENSE',
      currency: 'VND',
      amount: 500000,
      occurredDate: '2026-12-12',
      description: 'Mua vở khen thưởng học sinh giỏi năm học 2026',
      beneficiaryName: 'Nhà sách Fahasa',
      contributionRequestId: null,
      reversesId: null,
      reversedById: null,
      adjustmentOfId: null,
      adjustedById: null,
      isReversed: false,
      isReversal: false,
      createdById: 'acc-truong-ho',
      createdByName: profiles[4].fullName ?? 'Trưởng họ',
      createdAt: '2026-12-12T10:15:00.000Z',
      vouchers: [
        {
          mediaId: 'mock-voucher-demo-expense-1',
          fileName: 'hoa-don-fahasa.png',
          mimeType: 'image/png',
          sizeBytes: 184320,
        },
      ],
    },
  ];

  const contributions: MockContributionRecord[] = [
    {
      id: '99999999-9999-4999-8999-999999991001',
      clanId: DEMO_CLAN_ID,
      branchId: null,
      requesterId: 'acc-thanh-vien',
      approverId: null,
      campaignId: campaigns[0].id,
      campaignName: campaigns[0].name,
      fundId: funds[0].id,
      fundName: funds[0].name,
      contributorName: profiles[6].fullName ?? 'Thành viên',
      currency: 'VND',
      amount: 500000,
      transferredDate: '2026-12-15',
      transferContent: 'Thanh vien ung ho khuyen hoc 2027',
      honorConsent: true,
      status: 'PENDING',
      createdAt: '2026-12-15T08:30:00.000Z',
      receipts: [
        {
          mediaId: 'mock-voucher-demo-receipt-1',
          fileName: 'bien-lai-chuyen-khoan.png',
          mimeType: 'image/png',
          sizeBytes: 142000,
        },
      ],
      decision: null,
      transactionId: null,
    },
    {
      id: '99999999-9999-4999-8999-999999991002',
      clanId: DEMO_CLAN_ID,
      branchId: null,
      requesterId: 'acc-truong-chi',
      approverId: 'acc-truong-ho',
      campaignId: campaigns[0].id,
      campaignName: campaigns[0].name,
      fundId: funds[0].id,
      fundName: funds[0].name,
      contributorName: profiles[5].fullName ?? 'Trưởng Chi Trưởng',
      currency: 'VND',
      amount: 1000000,
      transferredDate: '2026-12-10',
      transferContent: 'Truong Chi Truong ung ho khuyen hoc',
      honorConsent: true,
      status: 'APPROVED',
      createdAt: '2026-12-10T08:00:00.000Z',
      receipts: [
        {
          mediaId: 'mock-voucher-demo-receipt-2',
          fileName: 'unc-1tr.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 215040,
        },
      ],
      decision: {
        approved: true,
        reason: null,
        decidedAt: '2026-12-10T09:30:00.000Z',
        decidedByName: profiles[4].fullName ?? 'Trưởng họ',
      },
      transactionId: fundTransactions[0].id,
    },
    {
      id: '99999999-9999-4999-8999-999999991003',
      clanId: DEMO_CLAN_ID,
      branchId: null,
      requesterId: 'acc-thanh-vien',
      approverId: 'acc-truong-ho',
      campaignId: campaigns[0].id,
      campaignName: campaigns[0].name,
      fundId: funds[0].id,
      fundName: funds[0].name,
      contributorName: profiles[6].fullName ?? 'Thành viên',
      currency: 'VND',
      amount: 300000,
      transferredDate: '2026-12-08',
      transferContent: 'Ung ho quy khuyen hoc (nham tai khoan)',
      honorConsent: false,
      status: 'REJECTED',
      createdAt: '2026-12-08T10:00:00.000Z',
      receipts: [
        {
          mediaId: 'mock-voucher-demo-receipt-1',
          fileName: 'bien-lai-mo.png',
          mimeType: 'image/png',
          sizeBytes: 98000,
        },
      ],
      decision: {
        approved: false,
        reason: 'Không tìm thấy khoản tiền tương ứng trong sao kê.',
        decidedAt: '2026-12-08T15:00:00.000Z',
        decidedByName: profiles[4].fullName ?? 'Trưởng họ',
      },
      transactionId: null,
    },
  ];

  const supportTickets: MockSupportTicketRecord[] = [
    {
      id: 'aaaa1111-1111-4111-8111-111111111001',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      requesterId: 'acc-thanh-vien',
      confirmedById: null,
      assigneeId: null,
      category: 'PROFILE_DATA',
      title: 'Đính chính ngày mất của cụ tổ đời 1',
      description: 'Ngày mất trên hồ sơ ghi 15/08 Âm lịch nhưng bia mộ ghi 16/08 Âm lịch.',
      reason: 'Hồ sơ Đã mất không tự đề nghị sửa bằng luồng thông thường.',
      status: 'PENDING',
      requesterName: profiles[6].fullName ?? 'Thành viên',
      targetProfileId: profiles[0].id,
      targetProfileName: profiles[0].fullName,
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
      entries: [
        {
          id: 'st-entry-1',
          action: 'CREATED',
          actorName: profiles[6].fullName ?? 'Thành viên',
          note: null,
          createdAt: '2026-12-20T08:00:00.000Z',
        },
      ],
    },
    {
      id: 'aaaa1111-1111-4111-8111-111111111002',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_TRUONG_ID,
      requesterId: 'acc-truong-chi',
      confirmedById: 'acc-truong-ho',
      assigneeId: null,
      category: 'PROFILE_DATA',
      title: 'Cập nhật lại năm sinh cụ tổ Chi Trưởng',
      description: 'Cần sửa năm sinh từ 1938 sang 1937 theo gia phả giấy cũ.',
      reason: 'Hồ sơ Đã mất cần Kỹ thuật viên điều chỉnh kèm nhật ký.',
      status: 'CONFIRMED',
      requesterName: profiles[5].fullName ?? 'Trưởng Chi Trưởng',
      targetProfileId: profiles[2].id,
      targetProfileName: profiles[2].fullName,
      createdAt: '2026-12-19T09:00:00.000Z',
      updatedAt: '2026-12-19T14:00:00.000Z',
      entries: [
        {
          id: 'st-entry-2',
          action: 'CREATED',
          actorName: profiles[5].fullName ?? 'Trưởng Chi Trưởng',
          note: null,
          createdAt: '2026-12-19T09:00:00.000Z',
        },
        {
          id: 'st-entry-3',
          action: 'CONFIRMED',
          actorName: profiles[4].fullName ?? 'Trưởng họ',
          note: null,
          createdAt: '2026-12-19T14:00:00.000Z',
        },
      ],
    },
    {
      id: 'aaaa1111-1111-4111-8111-111111111003',
      clanId: DEMO_CLAN_ID,
      branchId: DEMO_BRANCH_THU_ID,
      requesterId: 'acc-thanh-vien',
      confirmedById: 'acc-truong-ho',
      assigneeId: 'acc-ky-thuat-vien',
      category: 'PROFILE_DATA',
      title: 'Hiệu chỉnh ngày mất cụ bà đời 1',
      description: 'Sửa ngày mất theo giấy chứng tử gia đình lưu trữ.',
      reason: 'Hồ sơ Đã mất không sửa qua luồng thông thường.',
      status: 'IN_PROGRESS',
      requesterName: profiles[6].fullName ?? 'Thành viên',
      targetProfileId: profiles[1].id,
      targetProfileName: profiles[1].fullName,
      createdAt: '2026-12-18T08:00:00.000Z',
      updatedAt: '2026-12-18T11:00:00.000Z',
      entries: [
        {
          id: 'st-entry-4',
          action: 'CREATED',
          actorName: profiles[6].fullName ?? 'Thành viên',
          note: null,
          createdAt: '2026-12-18T08:00:00.000Z',
        },
        {
          id: 'st-entry-5',
          action: 'CONFIRMED',
          actorName: profiles[4].fullName ?? 'Trưởng họ',
          note: null,
          createdAt: '2026-12-18T09:30:00.000Z',
        },
        {
          id: 'st-entry-6',
          action: 'ACCEPTED',
          actorName: 'Kỹ thuật viên',
          note: null,
          createdAt: '2026-12-18T11:00:00.000Z',
        },
      ],
    },
  ];

  return {
    clan,
    branches,
    profiles,
    relationships,
    accounts,
    joinRequests: [],
    profileContacts,
    notifications,
    funds,
    campaigns,
    contributions,
    fundTransactions,
    supportTickets,
  };
}
