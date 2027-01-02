import type { Invitation, InviteTarget } from '../lib/invitations';
import { ApiError } from '../lib/api';
import { isDeathBeforeBirth } from '../lib/death-date';
import {
  computeExpectedGeneration,
  type ApproveJoinRequestPayload,
  type BranchView,
  type ClanStats,
  type CreateClanPayload,
  type CreateJoinRequestPayload,
  type CreateProfilePayload,
  type CreateRelationshipPayload,
  type JoinRelationKind,
  type JoinRequestInboxItem,
  type JoinRequestRecord,
  type MemberProfile,
  type PlaceProfilePayload,
  type PlacementRelation,
  type RequestStatus,
  type UpdateProfilePayload,
} from '../lib/genealogy-api';
import { clearMockMediaRegistry, getMockMediaMeta, getMockMediaUrl } from '../lib/media-api';
import { ANONYMOUS_MEMBER_NAME } from '../lib/member-name';
import {
  getTodayVietnamDateKey,
  MAX_MONEY_AMOUNT,
  validateAdjustExpenseForm,
  validateCampaignForm,
  validateContributionForm,
  validateExpenseForm,
  validateFundForm,
  validateReverseForm,
  type CampaignStatus,
  type CampaignView,
  type ContributionStatus,
  type ContributionView,
  type FundScope,
  type FundTransactionHistoryEntry,
  type FundTransactionView,
  type FundsSummaryView,
  type FundView,
} from '../lib/funds-api';
import type {
  ContributionReportItem,
  ContributionReportResponse,
  ContributorTotalItem,
  FinancialReportResponse,
  FundFinancialReportItem,
} from '../lib/reports-api';
import type { FeedPostMediaItem } from '../lib/feed-api';
import type { NotificationItem } from '../lib/notifications-api';
import type { SupportTicketStatus, SupportTicketView, TicketAction } from '../lib/support-api';
import type { SuccessionContext } from '../lib/succession-api';
import { buildProfileDetailView } from '../lib/profile-detail-api';
import {
  buildClanTreeIndex,
  sliceTreeRootFromIndex,
  type UnplacedProfileItem,
} from '../lib/tree-api';
import { createInitialMockState, type MockAccount } from './data';
import { handleMockEvents } from './events';
import { applyMarriageRequest, prepareMarriageRequest } from './marriage';
import { buildMockFundLedger, buildMockFundSummary } from './fund-ledger';

function paginate<R extends { id: string }>(rows: R[], url: URL) {
  const cursor = url.searchParams.get('cursor');
  const start = cursor ? rows.findIndex((row) => row.id === cursor) + 1 : 0;
  const limit = Number(url.searchParams.get('limit') || 20);
  if ((cursor && !start) || !Number.isInteger(limit) || limit < 1)
    throw new ApiError('Thông tin phân trang không hợp lệ.', 400);
  const items = rows.slice(start, start + limit);
  return { items, nextCursor: start + limit < rows.length ? items[items.length - 1].id : null };
}

function mockMemberName(
  db: Pick<ReturnType<typeof createInitialMockState>, 'accounts' | 'profiles'>,
  accountId: string,
): string {
  const account = db.accounts.find((a) => a.id === accountId);
  const profile =
    db.profiles.find((p) => p.accountId === accountId) ??
    (account?.profileId ? db.profiles.find((p) => p.id === account.profileId) : undefined);
  return profile && profile.status !== 'REMOVED' ? profile.fullName : ANONYMOUS_MEMBER_NAME;
}

let db = createInitialMockState();
let idCounter = 100;
const invites: Invitation[] = [];
let revokedTokens = new Set<string>();
const joinDecisions = new Map<
  string,
  { approved: boolean; reason: string | null; decidedAt: string }
>();
const joinRequestMeta = new Map<
  string,
  {
    targetClanId: string;
    targetBranchId: string | null;
    relativeProfileId: string | null;
  }
>();
const VALID_JOIN_RELATIONS = new Set<string>(['CHILD_OF', 'PARENT_OF', 'SPOUSE_OF', 'OTHER']);
const VALID_PLACEMENT_RELATIONS = new Set<string>(['CHILD_OF', 'PARENT_OF', 'SPOUSE_OF']);
const mockTotpSecrets = new Map<string, { secret: string; verified: boolean }>();
const RECOVERY_FAILED_MESSAGE =
  'Thông tin tài khoản hoặc mã xác thực không chính xác. Nếu chưa kích hoạt Google Authenticator, hãy nhận liên kết qua email.';
const mockResetTokens = new Map<string, { accountId: string; expiresAt: number }>();
const mockRegisterChallenges = new Map<
  string,
  {
    displayName: string | null;
    phone: string;
    email: string | null;
    password: string;
    personalInfo: {
      displayName: string | null;
      gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
      birthDate: string | null;
    };
    otp: string;
    attempts: number;
    expiresAt: number;
  }
>();

const mockExpenseIdempotency = new Map<
  string,
  { fingerprint: string; response: FundTransactionView }
>();

function seedDemoTotp() {
  mockTotpSecrets.set('acc-thanh-vien', { secret: 'JBSWY3DPEHPK3PXP', verified: true });
}
seedDemoTotp();

export function resetMockDb(options?: { emptyClan?: boolean; lockedAccountId?: string }) {
  db = createInitialMockState();
  idCounter = 100;
  revokedTokens = new Set<string>();
  joinDecisions.clear();
  joinRequestMeta.clear();
  invites.length = 0;
  mockTotpSecrets.clear();
  mockExpenseIdempotency.clear();
  clearMockMediaRegistry();
  seedDemoTotp();
  const locked = db.accounts.find((a) => a.id === options?.lockedAccountId);
  if (locked) locked.status = 'LOCKED';
  mockResetTokens.clear();
  mockRegisterChallenges.clear();
  if (options?.emptyClan) {
    db.clan = null;
    db.branches = [];
    db.profiles = [];
    db.relationships = [];
    db.joinRequests = [];
    db.profileContacts = {};
    db.notifications = [];
    db.funds = [];
    db.campaigns = [];
    db.accounts = db.accounts.map((acc) => ({
      ...acc,
      clanId: null,
      profileId: null,
      profileLinks: [],
      roles: [],
    }));
  }
}

function nextUuid(): string {
  idCounter += 1;
  return `99999999-9999-4999-8999-${String(idCounter).padStart(12, '0')}`;
}

/** Kiểm tra thông tin cá nhân tự khai giống PersonalInfoDto phía API. */
function validateMockPersonalInfo(
  body: { displayName?: string; gender?: string; birthDate?: string | null },
  { required }: { required: boolean },
): {
  displayName: string | null;
  gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
  birthDate: string | null;
} {
  const displayName = (body.displayName ?? '').trim().replace(/\s+/g, ' ') || null;
  if (required && !displayName) throw new ApiError('Vui lòng nhập họ và tên', 400);
  if (displayName && displayName.length < 2) {
    throw new ApiError('Họ và tên phải có ít nhất 2 ký tự', 400);
  }
  if (displayName && displayName.length > 120) {
    throw new ApiError('Họ và tên không được vượt quá 120 ký tự', 400);
  }
  const gender = body.gender || null;
  if (required && !gender) throw new ApiError('Vui lòng chọn giới tính', 400);
  if (gender !== null && gender !== 'MALE' && gender !== 'FEMALE' && gender !== 'OTHER') {
    throw new ApiError('Giới tính không hợp lệ', 400);
  }
  const birthDate = body.birthDate?.trim() || null;
  if (birthDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
      throw new ApiError('Ngày sinh phải có định dạng YYYY-MM-DD', 400);
    }
    if (new Date(`${birthDate}T00:00:00Z`).getTime() > Date.now()) {
      throw new ApiError('Ngày sinh không được ở tương lai', 400);
    }
  }
  return { displayName, gender, birthDate };
}

function parseBody<T>(init?: RequestInit): T {
  if (!init?.body || typeof init.body !== 'string') return {} as T;
  return JSON.parse(init.body) as T;
}

function getCurrentAccount(token: string | null): MockAccount {
  if (!token) {
    throw new ApiError('Vui lòng đăng nhập để tiếp tục', 401);
  }
  if (revokedTokens.has(token)) {
    throw new ApiError('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại', 401);
  }
  const accId = token.replace(/^mock-token:/, '').split(':')[0];
  const account = db.accounts.find((a) => a.id === accId);
  if (!account) {
    throw new ApiError('Phiên đăng nhập không hợp lệ', 401);
  }
  return account;
}

function isClanHeadAccount(acc: MockAccount): boolean {
  return acc.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === acc.clanId);
}

function canManageBranchAccount(acc: MockAccount, branchId: string | null): boolean {
  if (isClanHeadAccount(acc)) return true;
  if (!branchId) return false;
  return acc.roles.some((r) => r.type === 'BRANCH_HEAD' && r.branchId === branchId);
}

function getJoinRequestScope(
  request: JoinRequestRecord,
): { clanId: string; branchId: string | null } | null {
  const stored = joinRequestMeta.get(request.id);
  if (stored) {
    return { clanId: stored.targetClanId, branchId: stored.targetBranchId };
  }

  const targetProfile = request.targetProfileId
    ? db.profiles.find((profile) => profile.id === request.targetProfileId)
    : null;
  if (targetProfile) {
    return { clanId: targetProfile.clanId, branchId: targetProfile.branchId };
  }

  if (request.kind === 'BY_CLAN_CODE') {
    const clan =
      db.clan?.clanCode.toUpperCase() === request.referenceCode.toUpperCase() ? db.clan : null;
    return clan ? { clanId: clan.id, branchId: null } : null;
  }

  const relative = db.accounts.find(
    (account) => account.accountCode?.toUpperCase() === request.referenceCode.toUpperCase(),
  );
  const relativeProfile = relative?.profileId
    ? db.profiles.find((profile) => profile.id === relative.profileId)
    : null;
  return relative?.clanId
    ? { clanId: relative.clanId, branchId: relativeProfile?.branchId ?? null }
    : null;
}

function buildAutoDeclaredRelationMock(
  relationKind: JoinRelationKind,
  kind: 'BY_CLAN_CODE' | 'BY_ACCOUNT_CODE',
  relativeName: string | null,
  refCode: string,
): string {
  const targetLabel =
    kind === 'BY_CLAN_CODE' && relativeName ? relativeName : `người thân (${refCode})`;
  switch (relationKind) {
    case 'CHILD_OF':
      return `Là con của ${targetLabel}`;
    case 'PARENT_OF':
      return `Là cha/mẹ của ${targetLabel}`;
    case 'SPOUSE_OF':
      return `Là vợ/chồng của ${targetLabel}`;
    default:
      return targetLabel;
  }
}

function mapPlacementRelationToEdgeMock(
  profileId: string,
  relation: PlacementRelation,
  relativeProfileId: string,
): { type: 'PARENT_CHILD' | 'SPOUSE'; fromId: string; toId: string } {
  switch (relation) {
    case 'CHILD_OF':
      return { type: 'PARENT_CHILD', fromId: relativeProfileId, toId: profileId };
    case 'PARENT_OF':
      return { type: 'PARENT_CHILD', fromId: profileId, toId: relativeProfileId };
    case 'SPOUSE_OF':
      return { type: 'SPOUSE', fromId: relativeProfileId, toId: profileId };
  }
}

function resolveClanRootIdMock(clanId: string): string | null {
  const clanProfiles = db.profiles.filter((p) => p.clanId === clanId);
  if (clanProfiles.length === 0) return null;
  if (db.clan?.id === clanId && db.clan.rootProfileId) {
    if (clanProfiles.some((p) => p.id === db.clan!.rootProfileId)) {
      return db.clan.rootProfileId;
    }
  }
  const clanProfileIds = new Set(clanProfiles.map((p) => p.id));
  const clanRels = db.relationships.filter(
    (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
  );
  const clanBranches = db.branches.filter((b) => b.clanId === clanId);
  return buildClanTreeIndex(clanProfiles, clanRels, clanBranches, clanId).rootId;
}

/** Tập ID hồ sơ đi tới được gốc cây qua quan hệ active (không xét chiều). */
function getConnectedProfileIdsMock(clanId: string, rootId: string | null): Set<string> {
  if (!rootId) return new Set();
  const clanProfileIds = new Set(db.profiles.filter((p) => p.clanId === clanId).map((p) => p.id));
  if (!clanProfileIds.has(rootId)) return new Set();
  const adj = new Map<string, Set<string>>();
  for (const rel of db.relationships) {
    if (!rel.active) continue;
    if (!clanProfileIds.has(rel.fromId) || !clanProfileIds.has(rel.toId)) continue;
    if (!adj.has(rel.fromId)) adj.set(rel.fromId, new Set());
    if (!adj.has(rel.toId)) adj.set(rel.toId, new Set());
    adj.get(rel.fromId)!.add(rel.toId);
    adj.get(rel.toId)!.add(rel.fromId);
  }
  const visited = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of adj.get(cur) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

function assertValidRelationshipEdgeMock(
  type: 'PARENT_CHILD' | 'SPOUSE',
  fromId: string,
  toId: string,
) {
  if (fromId === toId) {
    throw new ApiError('Không thể tạo quan hệ với chính mình', 400);
  }
  if (type === 'PARENT_CHILD') {
    if (
      db.relationships.some(
        (r) => r.type === 'PARENT_CHILD' && r.fromId === fromId && r.toId === toId,
      )
    ) {
      throw new ApiError('Quan hệ cha/mẹ - con này đã tồn tại', 409);
    }
    if (
      db.relationships.some(
        (r) =>
          r.active &&
          r.type === 'SPOUSE' &&
          ((r.fromId === fromId && r.toId === toId) || (r.fromId === toId && r.toId === fromId)),
      )
    ) {
      throw new ApiError(
        'Hai hồ sơ đang có quan hệ vợ/chồng, không thể tạo quan hệ cha/mẹ - con',
        400,
      );
    }
    if (
      db.relationships.some(
        (r) => r.active && r.type === 'PARENT_CHILD' && r.fromId === toId && r.toId === fromId,
      ) ||
      isAncestor(toId, fromId)
    ) {
      throw new ApiError('Quan hệ tạo vòng lặp tổ tiên', 400);
    }
  } else {
    if (
      db.relationships.some(
        (r) =>
          r.type === 'SPOUSE' &&
          ((r.fromId === fromId && r.toId === toId) || (r.fromId === toId && r.toId === fromId)),
      )
    ) {
      throw new ApiError('Quan hệ vợ/chồng này đã tồn tại', 409);
    }
    if (
      db.relationships.some(
        (r) =>
          r.active &&
          r.type === 'PARENT_CHILD' &&
          ((r.fromId === fromId && r.toId === toId) || (r.fromId === toId && r.toId === fromId)),
      ) ||
      isAncestor(fromId, toId) ||
      isAncestor(toId, fromId)
    ) {
      throw new ApiError(
        'Không thể tạo quan hệ vợ/chồng giữa hai người có quan hệ huyết thống trực hệ',
        400,
      );
    }
  }
}

function applyCreateRelationshipMock(
  clanId: string,
  edge: { type: 'PARENT_CHILD' | 'SPOUSE'; fromId: string; toId: string; startDate?: string },
) {
  assertValidRelationshipEdgeMock(edge.type, edge.fromId, edge.toId);
  const created = {
    id: nextUuid(),
    type: edge.type,
    fromId: edge.fromId,
    toId: edge.toId,
    startDate: edge.startDate ?? null,
    active: true,
  };
  db.relationships.push(created);
  // Khi thêm cha/mẹ cho hồ sơ đang là gốc cây -> chuyển gốc sang người cha/mẹ
  if (edge.type === 'PARENT_CHILD' && db.clan?.id === clanId && db.clan.rootProfileId === edge.toId) {
    db.clan.rootProfileId = edge.fromId;
    if (db.profiles.find((p) => p.id === edge.toId)?.generation === 1) {
      for (const profile of db.profiles) {
        if (profile.id === edge.fromId) profile.generation = 1;
        else if (profile.clanId === clanId && profile.generation != null) profile.generation += 1;
      }
    }
  }
  return created;
}

function toBranchView(branch: (typeof db.branches)[number]): BranchView {
  const memberCount = db.profiles.filter(
    (p) => p.branchId === branch.id && p.status !== 'REMOVED',
  ).length;
  const headProfile = branch.headAccountId
    ? (db.profiles.find((p) => p.accountId === branch.headAccountId) ?? null)
    : null;
  return {
    id: branch.id,
    clanId: branch.clanId,
    name: branch.name,
    memberCount,
    branchHead: branch.headAccountId
      ? {
          accountId: branch.headAccountId,
          profileId: headProfile?.id ?? null,
          fullName: headProfile?.fullName ?? null,
        }
      : null,
  };
}

function isAncestor(ancestorId: string, descendantId: string): boolean {
  const parentsOf = new Map<string, string[]>();
  for (const rel of db.relationships) {
    if (rel.type !== 'PARENT_CHILD' || !rel.active) continue;
    const list = parentsOf.get(rel.toId) ?? [];
    list.push(rel.fromId);
    parentsOf.set(rel.toId, list);
  }
  const visited = new Set<string>();
  const queue = [...(parentsOf.get(descendantId) ?? [])];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur === ancestorId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const p of parentsOf.get(cur) ?? []) queue.push(p);
  }
  return false;
}

export async function mockApi<T>(
  pathWithQuery: string,
  init: RequestInit = {},
  token: string | null = null,
): Promise<T> {
  const result = await executeMockApi(pathWithQuery, init, token);
  return structuredClone(result) as T;
}

async function executeMockApi<T>(
  pathWithQuery: string,
  init: RequestInit = {},
  token: string | null = null,
): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const url = new URL(pathWithQuery, 'http://mock.local');
  const pathname = url.pathname;

  if (pathname === '/health' && method === 'GET') {
    return { status: 'ok (mock)' } as T;
  }

  if (pathname === '/auth/login' && method === 'POST') {
    const body = parseBody<{ identifier?: string; phone?: string; password?: string }>(init);
    const key = (body.identifier ?? body.phone ?? '').trim().toLowerCase();
    const account = db.accounts.find(
      (a) => a.phone?.toLowerCase() === key || a.email?.toLowerCase() === key,
    );
    if (!account || account.password !== body.password) {
      throw new ApiError('Sai số điện thoại/email hoặc mật khẩu', 401);
    }
    return { accessToken: `mock-token:${account.id}:${++idCounter}`, user: account } as T;
  }

  if (pathname === '/auth/google' && method === 'POST') {
    const body = parseBody<{ idToken?: string; phone?: string }>(init);
    if (!body.idToken?.trim()) {
      throw new ApiError('Vui lòng cung cấp Google ID Token', 400);
    }
    const parts = body.idToken.split('_');
    const googleSub = parts[4] || 'mock-google-sub-demo';
    const googleEmail = (parts[5] || 'googleuser@gmail.com').toLowerCase();
    let account = db.accounts.find((a) => a.email?.toLowerCase() === googleEmail);
    if (account) {
      if (account.status === 'LOCKED') {
        throw new ApiError('Tài khoản đã bị khóa', 401);
      }
      return {
        accessToken: `mock-token:${account.id}:${++idCounter}`,
        user: {
          id: account.id,
          accountCode: account.accountCode,
          phone: account.phone,
          email: account.email,
        },
      } as T;
    }
    if (!body.phone?.trim()) {
      return {
        needPhone: true,
        email: googleEmail,
        googleSub,
        message: 'Tài khoản Google mới cần cung cấp số điện thoại để hoàn tất đăng ký.',
      } as T;
    }
    const phone = body.phone.trim();
    if (db.accounts.some((a) => a.phone === phone)) {
      throw new ApiError('Số điện thoại này đã được đăng ký cho một tài khoản khác', 409);
    }
    const newId = `acc-google-${++idCounter}`;
    const createdAccount = {
      id: newId,
      accountCode: `GP${String(idCounter).padStart(6, '0')}`,
      label: 'Thành viên Google',
      displayName: 'Thành viên Google',
      phone,
      email: googleEmail,
      password: '',
      status: 'ACTIVE',
      clanId: null,
      profileId: null,
      profileLinks: [],
      roles: [],
    };
    db.accounts.push(createdAccount);
    return {
      accessToken: `mock-token:${createdAccount.id}:${++idCounter}`,
      user: {
        id: createdAccount.id,
        accountCode: createdAccount.accountCode,
        phone: createdAccount.phone,
        email: createdAccount.email,
      },
    } as T;
  }

  function validateMockRegisterBody(body: {
    displayName?: string;
    phone?: string;
    email?: string;
    password?: string;
    gender?: 'MALE' | 'FEMALE' | 'OTHER';
    birthDate?: string;
  }) {
    const personal = validateMockPersonalInfo(body, { required: false });
    const phone = (body.phone ?? '').trim();
    if (!phone) throw new ApiError('Vui lòng nhập số điện thoại', 400);
    if (!body.password || body.password.length < 8) {
      throw new ApiError('Mật khẩu phải từ 8 ký tự trở lên', 400);
    }
    if (!body.password.trim()) {
      throw new ApiError('Mật khẩu không được chỉ chứa khoảng trắng', 400);
    }
    const email = body.email?.trim().toLowerCase() || null;
    if (db.accounts.some((a) => a.phone === phone || (email && a.email?.toLowerCase() === email))) {
      throw new ApiError('Số điện thoại hoặc email đã được đăng ký', 409);
    }
    return {
      phone,
      email,
      displayName: personal.displayName,
      password: body.password,
      personalInfo: personal,
    };
  }

  function createMockAccount(input: {
    displayName: string | null;
    phone: string;
    email: string | null;
    password: string;
    personalInfo: {
      displayName: string | null;
      gender: 'MALE' | 'FEMALE' | 'OTHER' | null;
      birthDate: string | null;
    };
  }) {
    if (
      db.accounts.some(
        (a) => a.phone === input.phone || (input.email && a.email?.toLowerCase() === input.email),
      )
    ) {
      throw new ApiError('Số điện thoại hoặc email đã được đăng ký', 409);
    }
    const newAcc: MockAccount = {
      id: `acc-${++idCounter}`,
      accountCode: `ACC${String(idCounter).padStart(5, '0')}`,
      displayName: input.displayName,
      phone: input.phone,
      email: input.email,
      password: input.password,
      label: input.displayName ?? 'Tài khoản mới đăng ký',
      personalInfo: input.personalInfo,
      status: 'ACTIVE',
      profileId: null,
      clanId: null,
      profileLinks: [],
      roles: [],
    };
    db.accounts.push(newAcc);
    return {
      id: newAcc.id,
      accountCode: newAcc.accountCode,
      displayName: newAcc.displayName ?? null,
      phone: newAcc.phone,
    };
  }

  if (pathname === '/auth/register/request-otp' && method === 'POST') {
    const body = parseBody<{
      displayName?: string;
      phone?: string;
      email?: string;
      password?: string;
    }>(init);
    const validated = validateMockRegisterBody(body);
    const otp = String(100000 + ((++idCounter * 7919) % 900000));
    const challengeToken = `mock-reg-otp:${idCounter}`;
    mockRegisterChallenges.set(challengeToken, {
      ...validated,
      otp,
      attempts: 0,
      expiresAt: Date.now() + 5 * 60_000,
    });
    const maskedTarget = validated.email
      ? `${validated.email.slice(0, 2)}***@${validated.email.split('@')[1] ?? ''}`
      : `${validated.phone.slice(0, 3)}****${validated.phone.slice(-3)}`;
    return {
      challengeToken,
      channel: validated.email ? 'EMAIL' : 'PHONE',
      maskedTarget,
      expiresInSeconds: 300,
      resendAfterSeconds: 60,
      devOtp: otp,
    } as T;
  }

  if (pathname === '/auth/register/verify-otp' && method === 'POST') {
    const body = parseBody<{ challengeToken?: string; code?: string }>(init);
    const entry = body.challengeToken ? mockRegisterChallenges.get(body.challengeToken) : undefined;
    if (!entry || entry.expiresAt < Date.now()) {
      throw new ApiError(
        'Mã xác minh đã hết hạn hoặc không hợp lệ. Vui lòng yêu cầu gửi lại mã mới.',
        400,
      );
    }
    entry.attempts += 1;
    if (entry.attempts > 5) {
      mockRegisterChallenges.delete(body.challengeToken!);
      throw new ApiError(
        'Bạn đã nhập sai mã xác minh quá 5 lần. Vui lòng yêu cầu gửi lại mã mới.',
        429,
      );
    }
    if ((body.code ?? '').trim() !== entry.otp) {
      throw new ApiError('Mã xác minh 6 số không đúng. Vui lòng kiểm tra lại.', 400);
    }
    mockRegisterChallenges.delete(body.challengeToken!);
    return createMockAccount(entry) as T;
  }

  if (pathname === '/auth/register' && method === 'POST') {
    const body = parseBody<{
      displayName?: string;
      phone?: string;
      email?: string;
      password?: string;
    }>(init);
    const validated = validateMockRegisterBody(body);
    return createMockAccount(validated) as T;
  }

  if (pathname === '/auth/forgot-password/verify-totp' && method === 'POST') {
    const body = parseBody<{ identifier?: string; code?: string }>(init);
    const key = (body.identifier ?? '').trim().toLowerCase();
    const account = db.accounts.find(
      (a) => a.phone?.toLowerCase() === key || a.email?.toLowerCase() === key,
    );
    if (!account || account.status === 'LOCKED') {
      throw new ApiError(RECOVERY_FAILED_MESSAGE, 400);
    }
    const totp = mockTotpSecrets.get(account.id);
    if (!totp || !totp.verified) {
      throw new ApiError(RECOVERY_FAILED_MESSAGE, 400);
    }
    if (!/^[0-9]{6}$/.test(body.code ?? '') || body.code === '000000') {
      throw new ApiError(RECOVERY_FAILED_MESSAGE, 400);
    }
    for (const [key, entry] of mockResetTokens) {
      if (entry.accountId === account.id) mockResetTokens.delete(key);
    }
    const resetToken = `mock-reset-${++idCounter}`;
    mockResetTokens.set(resetToken, {
      accountId: account.id,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    return {
      resetToken,
      expiresInMinutes: 15,
      message:
        'Xác thực Google Authenticator thành công. Vui lòng đặt mật khẩu mới với token này trong vòng 15 phút.',
    } as T;
  }

  if (pathname === '/auth/forgot-password/request-email' && method === 'POST') {
    throw new ApiError(
      'Bản demo không gửi email. Vui lòng khôi phục bằng Google Authenticator.',
      503,
    );
  }

  if (pathname === '/auth/reset-password' && method === 'POST') {
    const body = parseBody<{ resetToken?: string; newPassword?: string }>(init);
    if (!body.newPassword || body.newPassword.length < 8) {
      throw new ApiError('Mật khẩu phải từ 8 ký tự trở lên', 400);
    }
    const tokenEntry = body.resetToken ? mockResetTokens.get(body.resetToken.trim()) : undefined;
    if (!tokenEntry || tokenEntry.expiresAt < Date.now()) {
      throw new ApiError('Mã khôi phục không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại.', 400);
    }
    const account = db.accounts.find((a) => a.id === tokenEntry.accountId);
    if (!account || account.status === 'LOCKED') {
      throw new ApiError('Tài khoản đã bị khóa', 400);
    }
    account.password = body.newPassword;
    mockResetTokens.delete(body.resetToken!.trim());
    return {
      success: true,
      message: 'Đặt lại mật khẩu mới thành công! Bạn có thể dùng mật khẩu mới để đăng nhập.',
    } as T;
  }

  if (pathname === '/auth/me' && method === 'GET') {
    const account = getCurrentAccount(token);
    const linkedProfile = account.profileId
      ? db.profiles.find((p) => p.id === account.profileId)
      : null;
    const { password: _password, label: _label, ...publicMe } = account;
    return {
      ...publicMe,
      displayName: linkedProfile?.fullName ?? account.displayName ?? null,
    } as T;
  }

  if (pathname === '/auth/me/personal-info' && method === 'PATCH') {
    const account = getCurrentAccount(token);
    const personal = validateMockPersonalInfo(parseBody(init), { required: true });
    account.personalInfo = personal;
    if (!account.profileId) account.displayName = personal.displayName;
    return {
      success: true,
      message: 'Đã cập nhật thông tin cá nhân',
      data: personal,
    } as T;
  }

  const mediaUrlMatch = pathname.match(/^\/media\/([^/]+)\/url$/);
  if (mediaUrlMatch && method === 'GET') {
    const mediaId = decodeURIComponent(mediaUrlMatch[1]);
    let resolvedUrl = getMockMediaUrl(mediaId);
    if (!resolvedUrl && mediaId.startsWith('mock-voucher-demo-')) {
      resolvedUrl =
        'data:image/svg+xml;utf8,' +
        encodeURIComponent(
          `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="360"><rect width="100%" height="100%" fill="#eef5f0"/><text x="50%" y="50%" font-family="sans-serif" font-size="20" fill="#175c43" text-anchor="middle">Chứng từ minh họa (${mediaId})</text></svg>`,
        );
    }
    if (!resolvedUrl) {
      throw new ApiError('Không tìm thấy tệp media', 404);
    }
    const referencedByRemovedProfile = db.profiles.some(
      (p) => p.status === 'REMOVED' && p.portraitMediaId === mediaId,
    );
    if (referencedByRemovedProfile) {
      throw new ApiError('Không tìm thấy tệp media', 404);
    }
    const variant = url.searchParams.get('variant');
    return {
      url: resolvedUrl,
      expiresInSeconds: 1800,
      mimeType: variant === 'thumb' ? 'image/webp' : 'image/png',
    } as T;
  }

  if (pathname === '/auth/me/avatar' && method === 'PATCH') {
    const account = getCurrentAccount(token);
    const body = parseBody<{ mediaId?: string | null }>(init);
    if (body.mediaId === undefined) {
      throw new ApiError('Thiếu trường mediaId (UUID hợp lệ hoặc null để gỡ ảnh)', 400);
    }
    if (body.mediaId === null) {
      account.avatarUrl = null;
      return {
        success: true,
        message: 'Đã gỡ ảnh đại diện tài khoản',
        data: { avatarMediaId: null, avatarUrl: null },
      } as T;
    }
    const resolvedUrl = getMockMediaUrl(body.mediaId);
    if (!resolvedUrl) {
      throw new ApiError('Tệp ảnh chưa sẵn sàng hoặc không tồn tại', 400);
    }
    account.avatarUrl = resolvedUrl;
    return {
      success: true,
      message: 'Đã cập nhật ảnh đại diện tài khoản',
      data: { avatarMediaId: body.mediaId, avatarUrl: resolvedUrl },
    } as T;
  }

  if (pathname === '/auth/logout' && method === 'POST') {
    getCurrentAccount(token);
    if (token) revokedTokens.add(token);
    return { success: true, message: 'Đăng xuất thành công' } as T;
  }

  const user = getCurrentAccount(token);
  if (
    user.status !== 'ACTIVE' &&
    ['/auth/change-password', '/auth/totp/setup', '/auth/totp/verify-setup'].includes(pathname)
  ) {
    throw new ApiError('Tài khoản không hợp lệ hoặc đã bị khóa', 401);
  }

  if (pathname === '/notifications' && method === 'GET') {
    const rawUnread = url.searchParams.get('unread');
    let unreadOnly = false;
    if (rawUnread !== null && rawUnread !== '') {
      const normalized = rawUnread.trim().toLowerCase();
      if (normalized === 'true') unreadOnly = true;
      else if (normalized === 'false') unreadOnly = false;
      else throw new ApiError('Tham số unread phải là true hoặc false', 400);
    }

    const mine = db.notifications
      .filter((row) => row.accountId === user.id && (!unreadOnly || !row.read))
      .sort((a, b) => {
        const tDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
        if (tDiff !== 0) return tDiff;
        return b.id.localeCompare(a.id);
      });

    const page = paginate(mine, url);
    const items: NotificationItem[] = page.items.map(
      ({ accountId: _accountId, ...rest }) => rest,
    );
    return { items, nextCursor: page.nextCursor } as T;
  }

  if (pathname === '/notifications/unread-count' && method === 'GET') {
    const count = db.notifications.filter((row) => row.accountId === user.id && !row.read).length;
    return { count } as T;
  }

  const readNotifMatch = pathname.match(/^\/notifications\/([^/]+)\/read$/);
  if (readNotifMatch && method === 'PATCH') {
    const id = decodeURIComponent(readNotifMatch[1]);
    const found = db.notifications.find((row) => row.id === id && row.accountId === user.id);
    if (!found) throw new ApiError('Không tìm thấy thông báo', 404);
    found.read = true;
    const { accountId: _accountId, ...item } = found;
    return item as T;
  }

  if (pathname === '/notifications/read-all' && method === 'POST') {
    let updated = 0;
    for (const row of db.notifications) {
      if (row.accountId === user.id && !row.read) {
        row.read = true;
        updated += 1;
      }
    }
    return { updated } as T;
  }

  // Reports (UC-34, UC-35) — chỉ người quản lý quỹ (CLAN_HEAD hoặc BRANCH_HEAD) được truy cập.
  if (pathname.startsWith('/reports/')) {
    if (!user.clanId || !user.profileId) {
      throw new ApiError('Bạn cần thuộc một dòng họ để xem báo cáo quỹ', 403);
    }
    const isReportClanHead = user.roles.some(
      (r) => r.type === 'CLAN_HEAD' && r.clanId === user.clanId,
    );
    const reportManagedBranches = new Set(
      user.roles
        .filter((r) => r.type === 'BRANCH_HEAD' && r.clanId === user.clanId && r.branchId)
        .map((r) => r.branchId as string),
    );
    const viewerReportProfile = db.profiles.find((p) => p.id === user.profileId);
    const canViewReportBranch = (branchId: string | null) =>
      branchId === null ||
      isReportClanHead ||
      reportManagedBranches.has(branchId) ||
      viewerReportProfile?.branchId === branchId;
    const canManageReportBranch = (branchId: string | null) =>
      isReportClanHead || (branchId !== null && reportManagedBranches.has(branchId));

    const escapeMockCsvCell = (value: unknown): string => {
      let text = String(value ?? '');
      if (/^\s*[=+\-@]/.test(text)) {
        text = `'${text}`;
      }
      if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
      }
      return text;
    };

    const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
    const resolveManagedFundsForReport = (fundIdParam: string | null) => {
      if (!fundIdParam) {
        if (!isReportClanHead && reportManagedBranches.size === 0) {
          throw new ApiError('Bạn không có quyền quản lý quỹ nào để xem báo cáo.', 403);
        }
        return db.funds.filter(
          (f) => f.clanId === user.clanId && canManageReportBranch(f.branchId),
        );
      }
      const target = db.funds.find((f) => f.id === fundIdParam && f.clanId === user.clanId);
      if (!target || !canViewReportBranch(target.branchId)) {
        throw new ApiError('Không tìm thấy quỹ hoặc quỹ nằm ngoài phạm vi được xem.', 404);
      }
      if (!canManageReportBranch(target.branchId)) {
        throw new ApiError('Bạn không có quyền quản lý quỹ này để xem báo cáo.', 403);
      }
      return [target];
    };

    const buildFinancialReport = (): FinancialReportResponse => {
      const from = url.searchParams.get('from')?.trim() ?? '';
      const to = url.searchParams.get('to')?.trim() ?? '';
      const fundIdParam = url.searchParams.get('fundId')?.trim() || null;
      if (!DATE_KEY_PATTERN.test(from)) {
        throw new ApiError('Ngày đầu kỳ phải có dạng YYYY-MM-DD', 400);
      }
      if (!DATE_KEY_PATTERN.test(to)) {
        throw new ApiError('Ngày cuối kỳ phải có dạng YYYY-MM-DD', 400);
      }
      if (from > to) {
        throw new ApiError('Ngày đầu kỳ không được lớn hơn ngày cuối kỳ', 400);
      }
      const targetFunds = resolveManagedFundsForReport(fundIdParam);
      const funds: FundFinancialReportItem[] = targetFunds.map((fund) => {
        const fundTxs = db.fundTransactions.filter(
          (tx) => tx.clanId === user.clanId && tx.fundId === fund.id,
        );
        // Suy diễn số dư gốc trước tất cả transaction mock để openingBalance + in - out khớp số dư quỹ.
        const totalNetAll = fundTxs.reduce(
          (sum, tx) => sum + (tx.type === 'INCOME' ? tx.amount : -tx.amount),
          0,
        );
        const baselineBeforeTxs = fund.balance - totalNetAll;
        const beforePeriodNet = fundTxs
          .filter((tx) => tx.occurredDate < from)
          .reduce((sum, tx) => sum + (tx.type === 'INCOME' ? tx.amount : -tx.amount), 0);
        const inPeriod = fundTxs.filter(
          (tx) => tx.occurredDate >= from && tx.occurredDate <= to,
        );
        const totalIncome = inPeriod
          .filter((tx) => tx.type === 'INCOME')
          .reduce((sum, tx) => sum + tx.amount, 0);
        const incomeFromReversals = inPeriod
          .filter((tx) => tx.type === 'INCOME' && tx.isReversal)
          .reduce((sum, tx) => sum + tx.amount, 0);
        const totalExpense = inPeriod
          .filter((tx) => tx.type === 'EXPENSE')
          .reduce((sum, tx) => sum + tx.amount, 0);
        const expenseFromReversals = inPeriod
          .filter((tx) => tx.type === 'EXPENSE' && tx.isReversal)
          .reduce((sum, tx) => sum + tx.amount, 0);
        const openingBalance = baselineBeforeTxs + beforePeriodNet;
        return {
          fundId: fund.id,
          code: fund.code,
          name: fund.name,
          scope: fund.scope,
          branchName: fund.branchName,
          openingBalance,
          totalIncome,
          incomeFromReversals,
          totalExpense,
          expenseFromReversals,
          closingBalance: openingBalance + totalIncome - totalExpense,
          transactionCount: inPeriod.length,
        };
      });
      return {
        from,
        to,
        generatedAt: new Date().toISOString(),
        currency: 'VND',
        funds,
      };
    };

    const resolveContributionRows = () => {
      const groupBy = url.searchParams.get('groupBy') ?? 'person';
      if (groupBy !== 'person') {
        throw new ApiError(
          'Chỉ hỗ trợ báo cáo theo cá nhân (person); báo cáo theo hộ gia đình chưa được hỗ trợ',
          400,
        );
      }
      const from = url.searchParams.get('from')?.trim() || null;
      const to = url.searchParams.get('to')?.trim() || null;
      if (from && !DATE_KEY_PATTERN.test(from)) {
        throw new ApiError('Ngày đầu kỳ phải có dạng YYYY-MM-DD', 400);
      }
      if (to && !DATE_KEY_PATTERN.test(to)) {
        throw new ApiError('Ngày cuối kỳ phải có dạng YYYY-MM-DD', 400);
      }
      if (from && to && from > to) {
        throw new ApiError('Ngày đầu kỳ không được lớn hơn ngày cuối kỳ', 400);
      }
      const fundIdParam = url.searchParams.get('fundId')?.trim() || null;
      const campaignIdParam = url.searchParams.get('campaignId')?.trim() || null;
      const contributorIdParam = url.searchParams.get('contributorId')?.trim() || null;

      const allowedFunds = new Set(resolveManagedFundsForReport(fundIdParam).map((f) => f.id));
      if (campaignIdParam) {
        const campaign = db.campaigns.find(
          (c) => c.id === campaignIdParam && c.clanId === user.clanId,
        );
        if (!campaign || !canViewReportBranch(campaign.branchId)) {
          throw new ApiError('Không tìm thấy đợt huy động hoặc ngoài phạm vi được xem.', 404);
        }
        if (!allowedFunds.has(campaign.fundId)) {
          throw new ApiError('Bạn không có quyền xem báo cáo của đợt huy động này.', 403);
        }
      }

      const branchMap = new Map(db.branches.map((b) => [b.id, b.name]));
      const txByContrib = new Map<string, (typeof db.fundTransactions)[number]>();
      for (const tx of db.fundTransactions) {
        if (tx.clanId === user.clanId && tx.contributionRequestId && tx.type === 'INCOME') {
          txByContrib.set(tx.contributionRequestId, tx);
        }
      }

      const matched = db.contributions
        .filter((c) => c.clanId === user.clanId && c.status === 'APPROVED')
        .filter((c) => allowedFunds.has(c.fundId))
        .filter((c) => !campaignIdParam || c.campaignId === campaignIdParam)
        .filter((c) => !from || c.transferredDate >= from)
        .filter((c) => !to || c.transferredDate <= to)
        .map((c) => {
          const tx = txByContrib.get(c.id);
          // Bỏ khoản đã bị đảo khỏi báo cáo đóng góp (docs/reports.md).
          if (tx?.isReversed) return null;
          const acc = db.accounts.find((a) => a.id === c.requesterId);
          const profile = acc?.profileId
            ? db.profiles.find((p) => p.id === acc.profileId)
            : undefined;
          const isRemoved = profile?.status === 'REMOVED';
          const contributorId = profile?.id ?? c.requesterId;
          if (contributorIdParam && contributorId !== contributorIdParam) return null;
          return {
            contributionId: c.id,
            transactionId: c.transactionId ?? tx?.id ?? c.id,
            contributorId,
            contributorName: isRemoved ? 'Khuyết danh' : (profile?.fullName ?? c.contributorName),
            branchName: isRemoved || !profile?.branchId ? null : (branchMap.get(profile.branchId) ?? null),
            generation: isRemoved ? null : (profile?.generation ?? null),
            fundId: c.fundId,
            fundName: c.fundName,
            campaignId: c.campaignId,
            campaignName: c.campaignName,
            transferredDate: c.transferredDate,
            amount: c.amount,
          };
        })
        .filter((row): row is NonNullable<typeof row> => row !== null);

      return { from, to, matched };
    };

    if (pathname === '/reports/financial' && method === 'GET') {
      return buildFinancialReport() as T;
    }

    if (pathname === '/reports/financial/export' && method === 'GET') {
      const report = buildFinancialReport();
      const header = [
        ['Báo cáo tài chính theo quỹ'],
        ['Kỳ báo cáo', `${report.from} đến ${report.to}`],
        ['Thời điểm xuất', report.generatedAt],
        [],
        [
          'Mã quỹ',
          'Tên quỹ',
          'Phạm vi',
          'Số dư đầu kỳ',
          'Tổng thu',
          'Thu từ bút toán đảo',
          'Tổng chi',
          'Chi từ bút toán đảo',
          'Số dư cuối kỳ',
          'Số giao dịch',
        ],
        ...report.funds.map((f) => [
          f.code,
          f.name,
          f.scope === 'CLAN' ? 'Toàn họ' : (f.branchName ?? 'Chi phái'),
          f.openingBalance,
          f.totalIncome,
          f.incomeFromReversals,
          f.totalExpense,
          f.expenseFromReversals,
          f.closingBalance,
          f.transactionCount,
        ]),
      ];
      const csv = '\uFEFF' + header.map((row) => row.map(escapeMockCsvCell).join(',')).join('\r\n');
      return {
        fileName: `bao-cao-tai-chinh-${report.from}-${report.to}.csv`,
        content: csv,
      } as T;
    }

    if (pathname === '/reports/contributions' && method === 'GET') {
      const { matched } = resolveContributionRows();
      const grouped = new Map<string, ContributorTotalItem>();
      let totalAmount = 0;
      for (const row of matched) {
        totalAmount += row.amount;
        const existing = grouped.get(row.contributorId);
        if (existing) {
          existing.totalAmount += row.amount;
          existing.contributionCount += 1;
        } else {
          grouped.set(row.contributorId, {
            contributorId: row.contributorId,
            contributorName: row.contributorName,
            branchName: row.branchName,
            generation: row.generation,
            totalAmount: row.amount,
            contributionCount: 1,
          });
        }
      }
      const contributors = Array.from(grouped.values()).sort((a, b) =>
        a.contributorName.localeCompare(b.contributorName, 'vi'),
      );
      const response: ContributionReportResponse = {
        groupBy: 'person',
        generatedAt: new Date().toISOString(),
        currency: 'VND',
        totalAmount,
        contributionCount: matched.length,
        contributors,
      };
      return response as T;
    }

    if (pathname === '/reports/contributions/items' && method === 'GET') {
      const { matched } = resolveContributionRows();
      const items: ContributionReportItem[] = matched
        .sort((a, b) => b.transferredDate.localeCompare(a.transferredDate))
        .map(({ branchName: _b, generation: _g, ...rest }) => rest);
      const cursor = url.searchParams.get('cursor');
      const limit = Number(url.searchParams.get('limit') || 20);
      const start = cursor ? items.findIndex((item) => item.contributionId === cursor) + 1 : 0;
      if ((cursor && !start) || !Number.isInteger(limit) || limit < 1) {
        throw new ApiError('Thông tin phân trang không hợp lệ.', 400);
      }
      const sliced = items.slice(start, start + limit);
      return {
        items: sliced,
        nextCursor:
          start + limit < items.length ? sliced[sliced.length - 1].contributionId : null,
      } as T;
    }

    if (pathname === '/reports/contributions/export' && method === 'GET') {
      const { from, to, matched } = resolveContributionRows();
      const lines = [
        ['Báo cáo đóng góp theo cá nhân'],
        ['Kỳ lọc', from || to ? `${from ?? '—'} đến ${to ?? '—'}` : 'Tất cả thời gian'],
        [],
        ['Ngày chuyển', 'Người đóng góp', 'Quỹ', 'Đợt huy động', 'Số tiền', 'Mã đóng góp', 'Mã giao dịch'],
        ...matched.map((r) => [
          r.transferredDate,
          r.contributorName,
          r.fundName,
          r.campaignName,
          r.amount,
          r.contributionId,
          r.transactionId,
        ]),
      ];
      const csv = '\uFEFF' + lines.map((row) => row.map(escapeMockCsvCell).join(',')).join('\r\n');
      return {
        fileName: `bao-cao-dong-gop-${getTodayVietnamDateKey()}.csv`,
        content: csv,
      } as T;
    }

    if (pathname === '/reports/engagement' && method === 'GET') {
      const todayKey = getTodayVietnamDateKey();
      const yearParam = Number(url.searchParams.get('year')) || Number(todayKey.slice(0, 4));
      const scopeParam = (url.searchParams.get('scope') ?? 'ALL') as 'ALL' | 'TOAN_HO' | 'TRONG_CHI';
      const branchIdParam = url.searchParams.get('branchId');
      const months = Array.from({ length: 12 }, (_, idx) => {
        const m = String(idx + 1).padStart(2, '0');
        const month = `${yearParam}-${m}`;
        const postCount = idx === 11 ? 3 : 0;
        const commentCount = idx === 11 ? 5 : 0;
        const reactionCount = idx === 11 ? 8 : 0;
        return {
          month,
          label: `${m}/${yearParam}`,
          postCount,
          commentCount,
          reactionCount,
          totalInteractions: commentCount + reactionCount,
        };
      });
      const totals = months.reduce(
        (acc, p) => ({
          postCount: acc.postCount + p.postCount,
          commentCount: acc.commentCount + p.commentCount,
          reactionCount: acc.reactionCount + p.reactionCount,
          totalInteractions: acc.totalInteractions + p.totalInteractions,
        }),
        { postCount: 0, commentCount: 0, reactionCount: 0, totalInteractions: 0 },
      );
      return {
        clanId: user.clanId,
        scope: scopeParam,
        branchId: branchIdParam,
        branchName: branchIdParam
          ? (db.branches.find((b) => b.id === branchIdParam)?.name ?? null)
          : null,
        fromMonth: `${yearParam}-01`,
        toMonth: `${yearParam}-12`,
        totals,
        months,
        byCategory: [
          {
            category: 'KY_NIEM_GIA_DINH',
            categoryLabel: 'Kỷ niệm gia đình',
            ...totals,
          },
        ],
        countingRule:
          'Chỉ tính bài viết đang xuất bản (PUBLISHED), bình luận đang hiển thị (PUBLISHED) và cảm xúc trên các bài viết đó; loại trừ HIDDEN/DELETED.',
        note: 'Số liệu mô tả trung lập để hiển thị bảng/biểu đồ; hệ thống không chấm điểm hay xếp hạng mức độ gắn kết dòng họ (BR-11).',
        generatedAt: new Date().toISOString(),
      } as T;
    }

    if (
      (pathname === '/reports/demographics' || pathname === '/reports/demographics/export') &&
      method === 'GET'
    ) {
      const todayKey = getTodayVietnamDateKey();
      const yearParam = Number(url.searchParams.get('year')) || Number(todayKey.slice(0, 4));
      const scopeParam = (url.searchParams.get('scope') ??
        (isReportClanHead ? 'CLAN' : 'BRANCH')) as 'CLAN' | 'BRANCH';
      const branchIdParam = url.searchParams.get('branchId');
      const statusParam = (url.searchParams.get('status') ?? 'ALL') as
        | 'ALL'
        | 'ALIVE'
        | 'DECEASED';

      if (scopeParam === 'BRANCH' && isReportClanHead && !branchIdParam) {
        throw new ApiError('Vui lòng chọn branchId khi lọc phạm vi theo chi (BRANCH)', 400);
      }

      const targetBranchId =
        scopeParam === 'BRANCH'
          ? (branchIdParam ?? Array.from(reportManagedBranches)[0] ?? null)
          : null;
      const targetBranch = targetBranchId
        ? db.branches.find((b) => b.id === targetBranchId && b.clanId === user.clanId) ?? null
        : null;

      const scopedAll = db.profiles.filter(
        (p) =>
          p.clanId === user.clanId &&
          (scopeParam === 'CLAN' || !targetBranchId || p.branchId === targetBranchId),
      );
      const removedCount = scopedAll.filter((p) => p.status === 'REMOVED').length;
      const official = scopedAll.filter((p) => p.status === 'ALIVE' || p.status === 'DECEASED');
      const aliveTotal = official.filter((p) => p.status === 'ALIVE').length;
      const deceasedTotal = official.filter((p) => p.status === 'DECEASED').length;
      const filtered =
        statusParam === 'ALL' ? official : official.filter((p) => p.status === statusParam);

      const linkedAccountCount = filtered.filter((p) => Boolean(p.accountId)).length;
      const unlinkedProfileCount = filtered.length - linkedAccountCount;
      const maxGeneration = filtered.reduce(
        (max, p) => (typeof p.generation === 'number' && p.generation > max ? p.generation : max),
        0,
      );
      const unknownGenerationCount = filtered.filter((p) => p.generation == null).length;

      const genderLabels: Record<'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN', string> = {
        MALE: 'Nam',
        FEMALE: 'Nữ',
        OTHER: 'Khác',
        UNKNOWN: 'Chưa rõ',
      };
      const byGender = (['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'] as const)
        .map((gender) => {
          const rows = filtered.filter((p) => {
            if (gender === 'UNKNOWN') return !p.gender;
            return p.gender === gender;
          });
          return {
            gender,
            label: genderLabels[gender],
            count: rows.length,
            aliveCount: rows.filter((p) => p.status === 'ALIVE').length,
            deceasedCount: rows.filter((p) => p.status === 'DECEASED').length,
            percentage: filtered.length ? Math.round((rows.length / filtered.length) * 1000) / 10 : 0,
          };
        })
        .filter((g) => g.count > 0 || g.gender === 'MALE' || g.gender === 'FEMALE');

      const genSet = new Set<number | null>(filtered.map((p) => p.generation ?? null));
      const byGeneration = Array.from(genSet)
        .sort((a, b) => (a ?? 999) - (b ?? 999))
        .map((gen) => {
          const rows = filtered.filter((p) => (p.generation ?? null) === gen);
          return {
            generation: gen,
            label: gen != null ? `Đời ${gen}` : 'Chưa rõ đời',
            count: rows.length,
            maleCount: rows.filter((p) => p.gender === 'MALE').length,
            femaleCount: rows.filter((p) => p.gender === 'FEMALE').length,
            otherCount: rows.filter((p) => p.gender !== 'MALE' && p.gender !== 'FEMALE').length,
            aliveCount: rows.filter((p) => p.status === 'ALIVE').length,
            deceasedCount: rows.filter((p) => p.status === 'DECEASED').length,
          };
        });

      const clanBranches = db.branches.filter(
        (b) => b.clanId === user.clanId && (scopeParam === 'CLAN' || b.id === targetBranchId),
      );
      const byBranch = clanBranches.map((br) => {
        const rows = filtered.filter((p) => p.branchId === br.id);
        const linked = rows.filter((p) => Boolean(p.accountId)).length;
        return {
          branchId: br.id,
          branchName: br.name,
          count: rows.length,
          maleCount: rows.filter((p) => p.gender === 'MALE').length,
          femaleCount: rows.filter((p) => p.gender === 'FEMALE').length,
          otherCount: rows.filter((p) => p.gender !== 'MALE' && p.gender !== 'FEMALE').length,
          aliveCount: rows.filter((p) => p.status === 'ALIVE').length,
          deceasedCount: rows.filter((p) => p.status === 'DECEASED').length,
          linkedAccountCount: linked,
          unlinkedProfileCount: rows.length - linked,
        };
      });

      const births = filtered
        .filter((p) => p.birthDate && p.birthDate.startsWith(`${yearParam}-`))
        .map((p) => ({
          profileId: p.id,
          fullName: p.fullName,
          gender: p.gender ?? 'UNKNOWN',
          birthDate: p.birthDate!.slice(0, 10),
          generation: p.generation ?? null,
          branchId: p.branchId ?? null,
          branchName: db.branches.find((b) => b.id === p.branchId)?.name ?? null,
          status: p.status,
          hasAccount: Boolean(p.accountId),
        }));

      const byMonth = Array.from({ length: 12 }, (_, idx) => {
        const m = String(idx + 1).padStart(2, '0');
        const prefix = `${yearParam}-${m}`;
        return {
          month: prefix,
          label: `${m}/${yearParam}`,
          birthCount: births.filter((b) => b.birthDate.startsWith(prefix)).length,
          marriageCount: 0,
        };
      });

      if (pathname === '/reports/demographics/export') {
        const lines: unknown[][] = [
          ['Hạng mục', 'Số lượng'],
          ['Hồ sơ chính thức', filtered.length],
          ['Còn sống', filtered.filter((p) => p.status === 'ALIVE').length],
          ['Đã mất', filtered.filter((p) => p.status === 'DECEASED').length],
          ['Khuyết danh (BR-13)', removedCount],
          ['Mới sinh trong năm', births.length],
        ];
        const csv = '\uFEFF' + lines.map((row) => row.map(escapeMockCsvCell).join(',')).join('\r\n');
        return {
          fileName: `bao-cao-nhan-khau-${yearParam}.csv`,
          content: csv,
        } as T;
      }

      return {
        clanId: user.clanId,
        scope: scopeParam,
        scopeLabel: scopeParam === 'CLAN' ? 'Toàn họ' : (targetBranch?.name ?? 'Theo chi'),
        branchId: targetBranchId,
        branchName: targetBranch?.name ?? null,
        managedBranchIds: Array.from(reportManagedBranches),
        statusFilter: statusParam,
        year: yearParam,
        yearDefaulted: !url.searchParams.get('year'),
        scopeTotals: {
          totalOfficial: official.length,
          aliveCount: aliveTotal,
          deceasedCount: deceasedTotal,
          removedCount,
        },
        summary: {
          totalProfiles: filtered.length,
          aliveCount: filtered.filter((p) => p.status === 'ALIVE').length,
          deceasedCount: filtered.filter((p) => p.status === 'DECEASED').length,
          removedCount,
          linkedAccountCount,
          unlinkedProfileCount,
          branchCount: byBranch.length,
          maxGeneration,
          unknownGenerationCount,
        },
        byGender,
        byGeneration,
        byBranch,
        changes: {
          year: yearParam,
          yearDefaulted: !url.searchParams.get('year'),
          birthCount: births.length,
          hiddenBirthCount: 0,
          marriageCount: 0,
          deathCount: filtered.filter(
            (p) => p.deathDate && p.deathDate.startsWith(`${yearParam}-`),
          ).length,
          missingBirthDateCount: filtered.filter((p) => !p.birthDate).length,
          missingMarriageDateCount: 0,
          missingDeathDateCount: filtered.filter((p) => p.status === 'DECEASED' && !p.deathDate)
            .length,
          birthsTruncated: false,
          marriagesTruncated: false,
          byMonth,
          births,
          marriages: [],
        },
        countingRule:
          'Chỉ tính hồ sơ chính thức (ALIVE/DECEASED); hồ sơ khuyết danh (REMOVED theo BR-13) được tách riêng.',
        generatedAt: new Date().toISOString(),
      } as T;
    }
  }

  if (pathname === '/events' || pathname.startsWith('/events/')) {
    return handleMockEvents(db, user, { method, url, body: parseBody(init), nextId: nextUuid }) as T;
  }

  // Funds, Campaigns, Contributions & Fund Transactions (F1-14, F1-15)
  const isFundRoute =
    pathname === '/funds' ||
    pathname.startsWith('/funds/') ||
    pathname === '/campaigns' ||
    pathname.startsWith('/campaigns/') ||
    pathname === '/contributions' ||
    pathname.startsWith('/contributions/') ||
    pathname === '/fund-transactions' ||
    pathname.startsWith('/fund-transactions/');

  if (isFundRoute) {
    if (!user.clanId || !user.profileId) {
      throw new ApiError('Bạn cần thuộc một dòng họ để xem hoặc quản lý quỹ', 403);
    }
    const isHead = user.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === user.clanId);
    const managedBranchIds = new Set(
      user.roles
        .filter((r) => r.type === 'BRANCH_HEAD' && r.clanId === user.clanId && r.branchId)
        .map((r) => r.branchId as string),
    );
    const viewerProfile = db.profiles.find((p) => p.id === user.profileId);
    const canViewBranch = (branchId: string | null) =>
      branchId === null ||
      isHead ||
      managedBranchIds.has(branchId) ||
      viewerProfile?.branchId === branchId;
    const canManageBranch = (branchId: string | null) =>
      isHead || (branchId !== null && managedBranchIds.has(branchId));

    const toFundView = (fund: (typeof db.funds)[number]): FundView => {
      const { clanId: _clanId, ...rest } = fund;
      return { ...rest, canManage: canManageBranch(fund.branchId) };
    };

    const computeCampaignStatus = (c: (typeof db.campaigns)[number]): CampaignStatus => {
      if (c.closedAt) return 'CLOSED';
      const today = getTodayVietnamDateKey();
      if (c.startDate && today < c.startDate) return 'UPCOMING';
      if (c.endDate && today > c.endDate) return 'ENDED';
      return 'OPEN';
    };

    const toCampaignView = (c: (typeof db.campaigns)[number]): CampaignView => {
      const { clanId: _clanId, ...rest } = c;
      return {
        ...rest,
        status: computeCampaignStatus(c),
        canManage: canManageBranch(c.branchId),
      };
    };

    if (pathname === '/funds' && method === 'GET') {
      const scopeParam = url.searchParams.get('scope') as FundScope | null;
      const branchParam = url.searchParams.get('branchId');
      const filtered = db.funds
        .filter((f) => f.clanId === user.clanId && canViewBranch(f.branchId))
        .filter((f) => !scopeParam || f.scope === scopeParam)
        .filter((f) => !branchParam || f.branchId === branchParam);
      const page = paginate(filtered, url);
      return { items: page.items.map(toFundView), nextCursor: page.nextCursor } as T;
    }

    if (pathname === '/funds/summary' && method === 'GET') {
      const scopeParam = url.searchParams.get('scope') as FundScope | null;
      const branchParam = url.searchParams.get('branchId');
      const filtered = db.funds
        .filter((f) => f.clanId === user.clanId && canViewBranch(f.branchId))
        .filter((f) => !scopeParam || f.scope === scopeParam)
        .filter((f) => !branchParam || f.branchId === branchParam)
        .map(toFundView);
      const summary: FundsSummaryView = filtered.reduce<FundsSummaryView>(
        (acc, f) => ({
          fundCount: acc.fundCount + 1,
          currency: 'VND',
          openingBalance: acc.openingBalance + f.openingBalance,
          totalIncome: acc.totalIncome + f.totalIncome,
          totalExpense: acc.totalExpense + f.totalExpense,
          balance: acc.balance + f.balance,
        }),
        { fundCount: 0, currency: 'VND', openingBalance: 0, totalIncome: 0, totalExpense: 0, balance: 0 },
      );
      return summary as T;
    }

    if (pathname === '/funds' && method === 'POST') {
      const body = parseBody<{
        code?: string;
        name?: string;
        purpose?: string;
        scope?: FundScope;
        branchId?: string | null;
        balance?: unknown;
        openingBalance?: unknown;
      }>(init);
      if (body.balance !== undefined || body.openingBalance !== undefined) {
        throw new ApiError('Không được nhập số dư thủ công', 400);
      }
      const scope: FundScope = body.scope === 'BRANCH' ? 'BRANCH' : 'CLAN';
      const branchId = scope === 'BRANCH' ? (body.branchId ?? '') : '';
      const check = validateFundForm(
        {
          code: body.code ?? '',
          name: body.name ?? '',
          purpose: body.purpose ?? '',
          scope,
          branchId,
        },
        { isEdit: false },
      );
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu quỹ không hợp lệ', 400);
      }
      if (!canManageBranch(scope === 'BRANCH' ? branchId : null)) {
        throw new ApiError('Bạn không có quyền tạo quỹ ở phạm vi này', 403);
      }
      if (db.funds.some((f) => f.clanId === user.clanId && f.code === check.normalizedCode)) {
        throw new ApiError('Mã quỹ đã được sử dụng trong dòng họ', 409);
      }
      const branch =
        scope === 'BRANCH' ? db.branches.find((b) => b.id === branchId && b.clanId === user.clanId) : null;
      if (scope === 'BRANCH' && !branch) {
        throw new ApiError('Không tìm thấy chi phái', 404);
      }
      const created: (typeof db.funds)[number] = {
        id: nextUuid(),
        clanId: user.clanId,
        code: check.normalizedCode,
        name: (body.name ?? '').trim(),
        purpose: (body.purpose ?? '').trim(),
        scope,
        branchId: scope === 'BRANCH' ? branchId : null,
        branchName: scope === 'BRANCH' ? (branch?.name ?? null) : null,
        currency: 'VND',
        openingBalance: 0,
        totalIncome: 0,
        totalExpense: 0,
        balance: 0,
        version: 1,
      };
      db.funds.unshift(created);
      return toFundView(created) as T;
    }

    const fundLedgerSubMatch = pathname.match(/^\/funds\/([^/]+)\/(summary|ledger)$/);
    if (fundLedgerSubMatch && method === 'GET') {
      const id = decodeURIComponent(fundLedgerSubMatch[1]);
      const found = db.funds.find(
        (f) => f.id === id && f.clanId === user.clanId && canViewBranch(f.branchId),
      );
      if (!found) throw new ApiError('Không tìm thấy quỹ', 404);
      const fundTxs = db.fundTransactions.filter(
        (t) => t.fundId === found.id && t.clanId === user.clanId,
      );
      if (fundLedgerSubMatch[2] === 'summary') {
        return buildMockFundSummary(toFundView(found), fundTxs, url.searchParams) as T;
      }
      return buildMockFundLedger(toFundView(found), fundTxs, db.contributions, url.searchParams) as T;
    }

    const fundByIdMatch = pathname.match(/^\/funds\/([^/]+)$/);
    if (fundByIdMatch && method === 'GET') {
      const id = decodeURIComponent(fundByIdMatch[1]);
      const found = db.funds.find((f) => f.id === id && f.clanId === user.clanId && canViewBranch(f.branchId));
      if (!found) throw new ApiError('Không tìm thấy quỹ', 404);
      return toFundView(found) as T;
    }

    if (fundByIdMatch && method === 'PATCH') {
      const id = decodeURIComponent(fundByIdMatch[1]);
      const found = db.funds.find((f) => f.id === id && f.clanId === user.clanId && canViewBranch(f.branchId));
      if (!found) throw new ApiError('Không tìm thấy quỹ', 404);
      if (!canManageBranch(found.branchId)) {
        throw new ApiError('Bạn không có quyền chỉnh sửa quỹ này', 403);
      }
      const body = parseBody<{
        code?: string;
        name?: string;
        purpose?: string;
        expectedVersion?: number;
        balance?: unknown;
        openingBalance?: unknown;
      }>(init);
      if (body.balance !== undefined || body.openingBalance !== undefined) {
        throw new ApiError('Không được nhập số dư thủ công', 400);
      }
      if (body.expectedVersion !== found.version) {
        throw new ApiError('Quỹ đã được cập nhật bởi người khác', 409);
      }
      const nextCode = body.code !== undefined ? body.code.trim().toUpperCase() : found.code;
      const nextName = body.name !== undefined ? body.name : found.name;
      const nextPurpose = body.purpose !== undefined ? body.purpose : (found.purpose ?? '');
      const check = validateFundForm(
        {
          code: nextCode,
          name: nextName,
          purpose: nextPurpose,
          scope: found.scope,
          branchId: found.branchId ?? '',
        },
        { isEdit: true },
      );
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu quỹ không hợp lệ', 400);
      }
      if (
        check.normalizedCode !== found.code &&
        db.funds.some(
          (f) => f.clanId === user.clanId && f.id !== found.id && f.code === check.normalizedCode,
        )
      ) {
        throw new ApiError('Mã quỹ đã được sử dụng trong dòng họ', 409);
      }
      found.code = check.normalizedCode;
      found.name = nextName.trim();
      found.purpose = nextPurpose.trim();
      found.version += 1;
      for (const c of db.campaigns) {
        if (c.fundId === found.id) c.fundName = found.name;
      }
      return toFundView(found) as T;
    }

    if (pathname === '/campaigns' && method === 'GET') {
      const fundParam = url.searchParams.get('fundId');
      const statusParam = url.searchParams.get('status') as CampaignStatus | null;
      const filtered = db.campaigns
        .filter((c) => c.clanId === user.clanId && canViewBranch(c.branchId))
        .filter((c) => !fundParam || c.fundId === fundParam)
        .filter((c) => !statusParam || computeCampaignStatus(c) === statusParam);
      const page = paginate(filtered, url);
      return { items: page.items.map(toCampaignView), nextCursor: page.nextCursor } as T;
    }

    if (pathname === '/campaigns' && method === 'POST') {
      const body = parseBody<{
        fundId?: string;
        name?: string;
        purpose?: string | null;
        audience?: string | null;
        targetAmount?: number;
        startDate?: string;
        endDate?: string;
      }>(init);
      const fund = db.funds.find((f) => f.id === body.fundId && f.clanId === user.clanId);
      if (!fund) throw new ApiError('Không tìm thấy quỹ', 404);
      if (!canManageBranch(fund.branchId)) {
        throw new ApiError('Bạn không có quyền tạo đợt huy động cho quỹ này', 403);
      }
      const check = validateCampaignForm(
        {
          fundId: body.fundId ?? '',
          name: body.name ?? '',
          purpose: body.purpose ?? '',
          audience: body.audience ?? '',
          targetAmount: body.targetAmount != null ? String(body.targetAmount) : '',
          startDate: body.startDate ?? '',
          endDate: body.endDate ?? '',
        },
        { isEdit: false },
      );
      if (!check.valid || check.parsedTargetAmount > MAX_MONEY_AMOUNT) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu đợt huy động không hợp lệ', 400);
      }
      const created: (typeof db.campaigns)[number] = {
        id: nextUuid(),
        clanId: user.clanId,
        fundId: fund.id,
        fundName: fund.name,
        branchId: fund.branchId,
        name: (body.name ?? '').trim(),
        purpose: body.purpose?.trim() || null,
        audience: body.audience?.trim() || null,
        currency: 'VND',
        targetAmount: check.parsedTargetAmount,
        raisedAmount: 0,
        contributionCount: 0,
        startDate: body.startDate ?? null,
        endDate: body.endDate ?? null,
        status: 'OPEN',
        closedAt: null,
        version: 1,
      };
      db.campaigns.unshift(created);
      return toCampaignView(created) as T;
    }

    const campaignByIdMatch = pathname.match(/^\/campaigns\/([^/]+)$/);
    if (campaignByIdMatch && method === 'GET') {
      const id = decodeURIComponent(campaignByIdMatch[1]);
      const found = db.campaigns.find(
        (c) => c.id === id && c.clanId === user.clanId && canViewBranch(c.branchId),
      );
      if (!found) throw new ApiError('Không tìm thấy đợt huy động', 404);
      return toCampaignView(found) as T;
    }

    if (campaignByIdMatch && method === 'PATCH') {
      const id = decodeURIComponent(campaignByIdMatch[1]);
      const found = db.campaigns.find(
        (c) => c.id === id && c.clanId === user.clanId && canViewBranch(c.branchId),
      );
      if (!found) throw new ApiError('Không tìm thấy đợt huy động', 404);
      if (!canManageBranch(found.branchId)) {
        throw new ApiError('Bạn không có quyền chỉnh sửa đợt huy động này', 403);
      }
      if (found.closedAt) {
        throw new ApiError('Đợt huy động đã đóng, không thể chỉnh sửa', 409);
      }
      const body = parseBody<{
        name?: string;
        purpose?: string | null;
        audience?: string | null;
        targetAmount?: number;
        startDate?: string;
        endDate?: string;
        expectedVersion?: number;
      }>(init);
      if (body.expectedVersion !== found.version) {
        throw new ApiError('Đợt huy động đã được cập nhật bởi người khác', 409);
      }
      const nextName = body.name !== undefined ? body.name : found.name;
      const nextPurpose = body.purpose !== undefined ? (body.purpose ?? '') : (found.purpose ?? '');
      const nextAudience =
        body.audience !== undefined ? (body.audience ?? '') : (found.audience ?? '');
      const nextTargetAmount =
        body.targetAmount !== undefined
          ? String(body.targetAmount)
          : found.targetAmount != null
            ? String(found.targetAmount)
            : '';
      const nextStartDate = body.startDate !== undefined ? body.startDate : (found.startDate ?? '');
      const nextEndDate = body.endDate !== undefined ? body.endDate : (found.endDate ?? '');
      const check = validateCampaignForm(
        {
          fundId: found.fundId,
          name: nextName,
          purpose: nextPurpose,
          audience: nextAudience,
          targetAmount: nextTargetAmount,
          startDate: nextStartDate,
          endDate: nextEndDate,
        },
        { isEdit: true, originalEndDate: found.endDate },
      );
      if (!check.valid || check.parsedTargetAmount > MAX_MONEY_AMOUNT) {
        throw new ApiError(
          Object.values(check.errors)[0] ?? 'Dữ liệu đợt huy động không hợp lệ',
          400,
        );
      }
      found.name = nextName.trim();
      found.purpose = nextPurpose.trim() || null;
      found.audience = nextAudience.trim() || null;
      found.targetAmount = check.parsedTargetAmount;
      found.startDate = nextStartDate.trim();
      found.endDate = nextEndDate.trim();
      found.version += 1;
      return toCampaignView(found) as T;
    }

    const closeCampaignMatch = pathname.match(/^\/campaigns\/([^/]+)\/close$/);
    if (closeCampaignMatch && method === 'POST') {
      const id = decodeURIComponent(closeCampaignMatch[1]);
      const found = db.campaigns.find(
        (c) => c.id === id && c.clanId === user.clanId && canViewBranch(c.branchId),
      );
      if (!found) throw new ApiError('Không tìm thấy đợt huy động', 404);
      if (!canManageBranch(found.branchId)) {
        throw new ApiError('Bạn không có quyền đóng đợt huy động này', 403);
      }
      if (found.closedAt) {
        throw new ApiError('Đợt huy động đã được đóng trước đó', 409);
      }
      const body = parseBody<{ reason?: string }>(init);
      if (!body.reason?.trim() && computeCampaignStatus(found) !== 'ENDED') {
        throw new ApiError('Vui lòng nhập lý do khi đóng đợt trước ngày kết thúc', 400);
      }
      found.closedAt = new Date().toISOString();
      found.status = 'CLOSED';
      found.version += 1;
      return toCampaignView(found) as T;
    }

    // --- Contributions ---
    const isProxyEligible = (c: (typeof db.contributions)[number]) => {
      if (c.branchId !== null || isHead || managedBranchIds.size === 0) return false;
      const requester = db.accounts.find((a) => a.id === c.requesterId);
      const reqIsHead = requester?.roles.some(
        (r) => r.type === 'CLAN_HEAD' && r.clanId === user.clanId,
      );
      return Boolean(reqIsHead && c.requesterId !== user.id);
    };

    const toContributionView = (c: (typeof db.contributions)[number]): ContributionView => {
      const {
        clanId: _clanId,
        branchId: _branchId,
        requesterId,
        approverId: _approverId,
        ...rest
      } = c;
      const canReview =
        c.status === 'PENDING' &&
        requesterId !== user.id &&
        (canManageBranch(c.branchId) || isProxyEligible(c));
      return { ...rest, canReview };
    };

    if (pathname === '/contributions/honors' && method === 'GET') {
      const campaignParam = url.searchParams.get('campaignId');
      const filtered = db.contributions.filter(
        (c) =>
          c.clanId === user.clanId &&
          c.status === 'APPROVED' &&
          c.honorConsent &&
          canViewBranch(c.branchId) &&
          (!campaignParam || c.campaignId === campaignParam),
      );
      const page = paginate(filtered, url);
      return {
        items: page.items.map((c) => ({
          contributionId: c.id,
          contributorName: c.contributorName,
          campaignId: c.campaignId,
          campaignName: c.campaignName,
          transferredDate: c.transferredDate,
        })),
        nextCursor: page.nextCursor,
      } as T;
    }

    if (pathname === '/contributions' && method === 'GET') {
      const scopeParam = url.searchParams.get('scope') ?? 'mine';
      const statusParam = url.searchParams.get('status') as ContributionStatus | null;
      const fundParam = url.searchParams.get('fundId');
      const campaignParam = url.searchParams.get('campaignId');
      if (scopeParam === 'managed' && !isHead && managedBranchIds.size === 0) {
        throw new ApiError('Bạn không quản lý quỹ nào', 403);
      }
      const filtered = db.contributions
        .filter((c) => {
          if (c.clanId !== user.clanId) return false;
          if (scopeParam === 'managed') {
            return (
              canManageBranch(c.branchId) ||
              (c.status === 'PENDING' && isProxyEligible(c)) ||
              c.approverId === user.id
            );
          }
          return c.requesterId === user.id;
        })
        .filter((c) => !statusParam || c.status === statusParam)
        .filter((c) => !fundParam || c.fundId === fundParam)
        .filter((c) => !campaignParam || c.campaignId === campaignParam);
      const page = paginate(filtered, url);
      return { items: page.items.map(toContributionView), nextCursor: page.nextCursor } as T;
    }

    if (pathname === '/contributions' && method === 'POST') {
      const body = parseBody<{
        campaignId?: string;
        amount?: number;
        transferredDate?: string;
        transferContent?: string;
        receiptMediaIds?: string[];
        honorConsent?: boolean;
      }>(init);
      const campaign = db.campaigns.find(
        (c) => c.id === body.campaignId && c.clanId === user.clanId && canViewBranch(c.branchId),
      );
      if (!campaign) throw new ApiError('Không tìm thấy đợt huy động', 404);
      if (campaign.closedAt) {
        throw new ApiError('Đợt huy động đã đóng, không nhận thêm đóng góp', 409);
      }
      const check = validateContributionForm(
        {
          campaignId: body.campaignId ?? '',
          amount: body.amount != null ? String(body.amount) : '',
          transferredDate: body.transferredDate ?? '',
          transferContent: body.transferContent ?? '',
          receiptMediaIds: body.receiptMediaIds ?? [],
        },
        { campaignStartDate: campaign.startDate, campaignEndDate: campaign.endDate },
      );
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu đóng góp không hợp lệ', 400);
      }
      const created = {
        id: `99999999-9999-4999-8999-${Date.now().toString().slice(-12).padStart(12, '0')}`,
        clanId: user.clanId,
        branchId: campaign.branchId,
        requesterId: user.id,
        approverId: null,
        campaignId: campaign.id,
        campaignName: campaign.name,
        fundId: campaign.fundId,
        fundName: campaign.fundName,
        contributorName: user.displayName ?? user.email ?? 'Thành viên',
        currency: 'VND' as const,
        amount: check.parsedAmount,
        transferredDate: body.transferredDate!.trim(),
        transferContent: body.transferContent!.trim(),
        honorConsent: Boolean(body.honorConsent),
        status: 'PENDING' as const,
        createdAt: new Date().toISOString(),
        receipts: (body.receiptMediaIds ?? []).map((mediaId) => {
          const meta = getMockMediaMeta(mediaId);
          return {
            mediaId,
            fileName: meta?.fileName ?? 'bien-lai.png',
            mimeType: meta?.mimeType ?? 'image/png',
            sizeBytes: meta?.sizeBytes ?? 120000,
          };
        }),
        decision: null,
        transactionId: null,
      };
      db.contributions.unshift(created);
      return toContributionView(created) as T;
    }

    const contribApproveMatch = pathname.match(/^\/contributions\/([^/]+)\/approve$/);
    if (contribApproveMatch && method === 'POST') {
      const id = decodeURIComponent(contribApproveMatch[1]);
      const found = db.contributions.find((c) => c.id === id && c.clanId === user.clanId);
      if (!found) throw new ApiError('Không tìm thấy yêu cầu đóng góp', 404);
      if (!canManageBranch(found.branchId) && !isProxyEligible(found)) {
        throw new ApiError('Bạn không có quyền xử lý yêu cầu này', 403);
      }
      if (found.requesterId === user.id) {
        throw new ApiError('Bạn không được tự xử lý yêu cầu đóng góp của chính mình', 403);
      }
      if (found.status !== 'PENDING') {
        throw new ApiError('Yêu cầu đóng góp đã được xử lý trước đó', 409);
      }
      const fund = db.funds.find((f) => f.id === found.fundId);
      const campaign = db.campaigns.find((c) => c.id === found.campaignId);
      const txId = `99999999-9999-4999-8998-${Date.now().toString().slice(-12).padStart(12, '0')}`;
      const incomeTx = {
        id: txId,
        clanId: user.clanId,
        fundId: found.fundId,
        fundName: found.fundName,
        branchId: found.branchId,
        type: 'INCOME' as const,
        currency: 'VND' as const,
        amount: found.amount,
        occurredDate: found.transferredDate,
        description: `Đóng góp cho đợt "${found.campaignName}"`,
        beneficiaryName: null,
        contributionRequestId: found.id,
        reversesId: null,
        reversedById: null,
        adjustmentOfId: null,
        adjustedById: null,
        isReversed: false,
        isReversal: false,
        createdById: user.id,
        createdByName: user.displayName ?? user.email ?? 'Quản lý',
        createdAt: new Date().toISOString(),
        vouchers: [],
      };
      db.fundTransactions.unshift(incomeTx);
      if (fund) {
        fund.totalIncome += found.amount;
        fund.balance += found.amount;
        fund.version += 1;
      }
      if (campaign) {
        campaign.raisedAmount += found.amount;
        campaign.contributionCount += 1;
        campaign.version += 1;
      }
      found.status = 'APPROVED';
      found.approverId = user.id;
      found.transactionId = txId;
      found.decision = {
        approved: true,
        reason: null,
        decidedAt: new Date().toISOString(),
        decidedByName: user.displayName ?? user.email ?? 'Quản lý',
      };
      return toContributionView(found) as T;
    }

    const contribRejectMatch = pathname.match(/^\/contributions\/([^/]+)\/reject$/);
    if (contribRejectMatch && method === 'POST') {
      const id = decodeURIComponent(contribRejectMatch[1]);
      const found = db.contributions.find((c) => c.id === id && c.clanId === user.clanId);
      if (!found) throw new ApiError('Không tìm thấy yêu cầu đóng góp', 404);
      if (!canManageBranch(found.branchId) && !isProxyEligible(found)) {
        throw new ApiError('Bạn không có quyền xử lý yêu cầu này', 403);
      }
      if (found.requesterId === user.id) {
        throw new ApiError('Bạn không được tự xử lý yêu cầu đóng góp của chính mình', 403);
      }
      if (found.status !== 'PENDING') {
        throw new ApiError('Yêu cầu đóng góp đã được xử lý trước đó', 409);
      }
      const body = parseBody<{ reason?: string }>(init);
      if (!body.reason?.trim()) {
        throw new ApiError('Vui lòng nhập lý do từ chối', 400);
      }
      found.status = 'REJECTED';
      found.approverId = user.id;
      found.decision = {
        approved: false,
        reason: body.reason.trim(),
        decidedAt: new Date().toISOString(),
        decidedByName: user.displayName ?? user.email ?? 'Quản lý',
      };
      return toContributionView(found) as T;
    }

    const contribConsentMatch = pathname.match(/^\/contributions\/([^/]+)\/honor-consent$/);
    if (contribConsentMatch && method === 'PATCH') {
      const id = decodeURIComponent(contribConsentMatch[1]);
      const found = db.contributions.find(
        (c) => c.id === id && c.clanId === user.clanId && c.requesterId === user.id,
      );
      if (!found) throw new ApiError('Không tìm thấy yêu cầu đóng góp', 404);
      if (found.status === 'REJECTED') {
        throw new ApiError('Yêu cầu đã bị từ chối, không đổi được lựa chọn hiện tên', 409);
      }
      const body = parseBody<{ honorConsent?: boolean }>(init);
      found.honorConsent = Boolean(body.honorConsent);
      return toContributionView(found) as T;
    }

    const contribByIdMatch = pathname.match(/^\/contributions\/([^/]+)$/);
    if (contribByIdMatch && method === 'GET') {
      const id = decodeURIComponent(contribByIdMatch[1]);
      const found = db.contributions.find((c) => c.id === id && c.clanId === user.clanId);
      if (!found) throw new ApiError('Không tìm thấy yêu cầu đóng góp', 404);
      const allowed =
        found.requesterId === user.id ||
        canManageBranch(found.branchId) ||
        (found.status === 'PENDING' && isProxyEligible(found)) ||
        found.approverId === user.id;
      if (!allowed) throw new ApiError('Không tìm thấy yêu cầu đóng góp', 404);
      return toContributionView(found) as T;
    }

    // --- Fund Transactions (Expense, Reverse, Adjust) ---
    const toTxView = (t: (typeof db.fundTransactions)[number]): FundTransactionView => {
      const { clanId: _clanId, reason: _reason, ...rest } = t;
      return rest;
    };

    if (pathname === '/fund-transactions/expenses' && method === 'POST') {
      const body = parseBody<{
        fundId?: string;
        amount?: number;
        occurredDate?: string;
        beneficiaryName?: string;
        description?: string;
        voucherMediaIds?: string[];
        idempotencyKey?: string;
      }>(init);
      const headerKey = new Headers(init?.headers).get('idempotency-key')?.trim() || null;
      const bodyKey = body.idempotencyKey?.trim() || null;
      if (headerKey && bodyKey && headerKey !== bodyKey) {
        throw new ApiError('idempotencyKey trong body không khớp header Idempotency-Key', 400);
      }
      const effectiveKey = headerKey ?? bodyKey;
      const idempCacheKey = effectiveKey ? `${user.id}:${effectiveKey}` : null;
      const payloadFingerprint = JSON.stringify({
        fundId: body.fundId ?? '',
        amount: body.amount ?? 0,
        occurredDate: body.occurredDate?.trim() ?? '',
        beneficiaryName: body.beneficiaryName?.trim() ?? '',
        description: body.description?.trim() ?? '',
        voucherMediaIds: [...(body.voucherMediaIds ?? [])].sort(),
      });
      if (idempCacheKey) {
        const existing = mockExpenseIdempotency.get(idempCacheKey);
        if (existing) {
          if (existing.fingerprint !== payloadFingerprint) {
            throw new ApiError(
              'Khóa chống gửi lặp đã được dùng cho một giao dịch chi khác',
              409,
            );
          }
          return existing.response as T;
        }
      }
      const fund = db.funds.find((f) => f.id === body.fundId && f.clanId === user.clanId);
      if (!fund) throw new ApiError('Không tìm thấy quỹ', 404);
      if (!canManageBranch(fund.branchId)) {
        throw new ApiError('Bạn không có quyền quản lý quỹ này', 403);
      }
      const check = validateExpenseForm({
        fundId: body.fundId ?? '',
        amount: body.amount != null ? String(body.amount) : '',
        occurredDate: body.occurredDate ?? '',
        beneficiaryName: body.beneficiaryName ?? '',
        description: body.description ?? '',
        voucherMediaIds: body.voucherMediaIds ?? [],
      });
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu khoản chi không hợp lệ', 400);
      }
      if (fund.balance < check.parsedAmount) {
        throw new ApiError('Số dư quỹ không đủ để ghi nhận khoản chi này', 409);
      }
      fund.totalExpense += check.parsedAmount;
      fund.balance -= check.parsedAmount;
      fund.version += 1;
      const created = {
        id: `99999999-9999-4999-8997-${Date.now().toString().slice(-12).padStart(12, '0')}`,
        clanId: user.clanId,
        fundId: fund.id,
        fundName: fund.name,
        branchId: fund.branchId,
        type: 'EXPENSE' as const,
        currency: 'VND' as const,
        amount: check.parsedAmount,
        occurredDate: body.occurredDate!.trim(),
        description: body.description!.trim(),
        beneficiaryName: body.beneficiaryName!.trim(),
        contributionRequestId: null,
        reversesId: null,
        reversedById: null,
        adjustmentOfId: null,
        adjustedById: null,
        isReversed: false,
        isReversal: false,
        createdById: user.id,
        createdByName: user.displayName ?? user.email ?? 'Quản lý',
        createdAt: new Date().toISOString(),
        vouchers: (body.voucherMediaIds ?? []).map((mediaId) => {
          const meta = getMockMediaMeta(mediaId);
          return {
            mediaId,
            fileName: meta?.fileName ?? 'chung-tu.png',
            mimeType: meta?.mimeType ?? 'image/png',
            sizeBytes: meta?.sizeBytes ?? 120000,
          };
        }),
      };
      db.fundTransactions.unshift(created);
      const response: FundTransactionView = { ...toTxView(created), balanceAfter: fund.balance };
      if (idempCacheKey) {
        mockExpenseIdempotency.set(idempCacheKey, { fingerprint: payloadFingerprint, response });
      }
      return response as T;
    }

    const txHistoryMatch = pathname.match(/^\/fund-transactions\/([^/]+)\/history$/);
    if (txHistoryMatch && method === 'GET') {
      const id = decodeURIComponent(txHistoryMatch[1]);
      const start = db.fundTransactions.find(
        (t) => t.id === id && t.clanId === user.clanId && canViewBranch(t.branchId),
      );
      if (!start) throw new ApiError('Không tìm thấy giao dịch quỹ', 404);
      let root = start;
      while (root.adjustmentOfId || root.reversesId) {
        const parent = db.fundTransactions.find(
          (t) => t.id === (root.adjustmentOfId ?? root.reversesId),
        );
        if (!parent) break;
        root = parent;
      }
      const entries: FundTransactionHistoryEntry[] = [];
      let current: (typeof db.fundTransactions)[number] | undefined = root;
      const seen = new Set<string>();
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        entries.push({
          transaction: toTxView(current),
          stepType: current.id === root.id ? 'ORIGINAL' : 'REPLACEMENT',
          reason: current.reason ?? null,
          actorName: current.createdByName,
        });
        if (current.reversedById) {
          const rev = db.fundTransactions.find((t) => t.id === current!.reversedById);
          if (rev && !seen.has(rev.id)) {
            seen.add(rev.id);
            entries.push({
              transaction: toTxView(rev),
              stepType: 'REVERSAL',
              reason: rev.reason ?? null,
              actorName: rev.createdByName,
            });
          }
        }
        current = current.adjustedById
          ? db.fundTransactions.find((t) => t.id === current!.adjustedById)
          : undefined;
      }
      const lastActive = [...entries]
        .reverse()
        .find((e) => e.stepType !== 'REVERSAL' && !e.transaction.isReversed);
      return {
        rootTransactionId: root.id,
        currentTransactionId: lastActive?.transaction.id ?? null,
        entries,
      } as T;
    }

    const txReverseMatch = pathname.match(/^\/fund-transactions\/([^/]+)\/reverse$/);
    if (txReverseMatch && method === 'POST') {
      const id = decodeURIComponent(txReverseMatch[1]);
      const original = db.fundTransactions.find((t) => t.id === id && t.clanId === user.clanId);
      if (!original) throw new ApiError('Không tìm thấy giao dịch quỹ', 404);
      if (!canManageBranch(original.branchId)) {
        throw new ApiError('Bạn không có quyền quản lý quỹ này', 403);
      }
      if (original.isReversal) {
        throw new ApiError('Không được lập bút toán đảo cho một bút toán đảo', 400);
      }
      if (original.isReversed) {
        throw new ApiError('Giao dịch này đã được đảo trước đó', 409);
      }
      const body = parseBody<{ reason?: string; voucherMediaIds?: string[] }>(init);
      const check = validateReverseForm({
        reason: body.reason ?? '',
        voucherMediaIds: body.voucherMediaIds ?? [],
      });
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Lý do không hợp lệ', 400);
      }
      const fund = db.funds.find((f) => f.id === original.fundId)!;
      if (original.type === 'INCOME' && fund.balance < original.amount) {
        throw new ApiError('Không thể đảo khoản thu vì sẽ làm số dư quỹ bị âm', 409);
      }
      const reversalType = original.type === 'INCOME' ? 'EXPENSE' : 'INCOME';
      if (original.type === 'INCOME') {
        fund.balance -= original.amount;
        fund.totalExpense += original.amount;
      } else {
        fund.balance += original.amount;
        fund.totalIncome += original.amount;
      }
      const revId = `99999999-9999-4999-8996-${Date.now().toString().slice(-12).padStart(12, '0')}`;
      const reversal = {
        id: revId,
        clanId: user.clanId,
        fundId: original.fundId,
        fundName: original.fundName,
        branchId: original.branchId,
        type: reversalType as 'INCOME' | 'EXPENSE',
        currency: 'VND' as const,
        amount: original.amount,
        occurredDate: getTodayVietnamDateKey(),
        description: `Đảo giao dịch #${original.id.slice(0, 8)}: ${body.reason!.trim()}`,
        beneficiaryName: null,
        contributionRequestId: null,
        reversesId: original.id,
        reversedById: null,
        adjustmentOfId: null,
        adjustedById: null,
        isReversed: false,
        isReversal: true,
        createdById: user.id,
        createdByName: user.displayName ?? user.email ?? 'Quản lý',
        createdAt: new Date().toISOString(),
        vouchers: [],
        reason: body.reason!.trim(),
      };
      original.isReversed = true;
      original.reversedById = revId;
      db.fundTransactions.unshift(reversal);
      return { ...toTxView(reversal), balanceAfter: fund.balance } as T;
    }

    const txAdjustMatch = pathname.match(/^\/fund-transactions\/([^/]+)\/adjust$/);
    if (txAdjustMatch && method === 'POST') {
      const id = decodeURIComponent(txAdjustMatch[1]);
      const original = db.fundTransactions.find((t) => t.id === id && t.clanId === user.clanId);
      if (!original) throw new ApiError('Không tìm thấy giao dịch quỹ', 404);
      if (!canManageBranch(original.branchId)) {
        throw new ApiError('Bạn không có quyền quản lý quỹ này', 403);
      }
      if (original.type !== 'EXPENSE' || original.isReversal) {
        throw new ApiError('Chỉ hỗ trợ điều chỉnh một bước cho khoản chi', 400);
      }
      if (original.isReversed || original.adjustedById) {
        throw new ApiError('Khoản chi này đã được đảo hoặc điều chỉnh trước đó', 409);
      }
      const body = parseBody<{
        reason?: string;
        amount?: number;
        occurredDate?: string;
        beneficiaryName?: string;
        description?: string;
        voucherMediaIds?: string[];
      }>(init);
      const check = validateAdjustExpenseForm({
        reason: body.reason ?? '',
        amount: body.amount != null ? String(body.amount) : '',
        occurredDate: body.occurredDate ?? '',
        beneficiaryName: body.beneficiaryName ?? '',
        description: body.description ?? '',
        voucherMediaIds: body.voucherMediaIds ?? [],
      });
      if (!check.valid) {
        throw new ApiError(Object.values(check.errors)[0] ?? 'Dữ liệu điều chỉnh không hợp lệ', 400);
      }
      const fund = db.funds.find((f) => f.id === original.fundId)!;
      const nextBalance = fund.balance + original.amount - check.parsedAmount;
      if (nextBalance < 0) {
        throw new ApiError('Số dư quỹ không đủ sau khi điều chỉnh khoản chi', 409);
      }
      fund.balance = nextBalance;
      fund.totalExpense = fund.totalExpense - original.amount + check.parsedAmount;
      const ts = Date.now().toString().slice(-11).padStart(11, '0');
      const revId = `99999999-9999-4999-8995-1${ts}`;
      const repId = `99999999-9999-4999-8995-2${ts}`;
      const reversal = {
        id: revId,
        clanId: user.clanId,
        fundId: original.fundId,
        fundName: original.fundName,
        branchId: original.branchId,
        type: 'INCOME' as const,
        currency: 'VND' as const,
        amount: original.amount,
        occurredDate: getTodayVietnamDateKey(),
        description: `Đảo khoản chi #${original.id.slice(0, 8)} để điều chỉnh: ${body.reason!.trim()}`,
        beneficiaryName: null,
        contributionRequestId: null,
        reversesId: original.id,
        reversedById: null,
        adjustmentOfId: null,
        adjustedById: null,
        isReversed: false,
        isReversal: true,
        createdById: user.id,
        createdByName: user.displayName ?? user.email ?? 'Quản lý',
        createdAt: new Date().toISOString(),
        vouchers: [],
        reason: body.reason!.trim(),
      };
      const replacement = {
        id: repId,
        clanId: user.clanId,
        fundId: original.fundId,
        fundName: original.fundName,
        branchId: original.branchId,
        type: 'EXPENSE' as const,
        currency: 'VND' as const,
        amount: check.parsedAmount,
        occurredDate: body.occurredDate!.trim(),
        description: body.description!.trim(),
        beneficiaryName: body.beneficiaryName!.trim(),
        contributionRequestId: null,
        reversesId: null,
        reversedById: null,
        adjustmentOfId: original.id,
        adjustedById: null,
        isReversed: false,
        isReversal: false,
        createdById: user.id,
        createdByName: user.displayName ?? user.email ?? 'Quản lý',
        createdAt: new Date().toISOString(),
        vouchers: (body.voucherMediaIds ?? []).map((mediaId) => {
          const reused = original.vouchers.find((v) => v.mediaId === mediaId);
          if (reused) return reused;
          const meta = getMockMediaMeta(mediaId);
          return {
            mediaId,
            fileName: meta?.fileName ?? 'chung-tu.png',
            mimeType: meta?.mimeType ?? 'image/png',
            sizeBytes: meta?.sizeBytes ?? 120000,
          };
        }),
        reason: body.reason!.trim(),
      };
      original.isReversed = true;
      original.reversedById = revId;
      original.adjustedById = repId;
      db.fundTransactions.unshift(replacement, reversal);
      return {
        originalTransactionId: original.id,
        reversalTransaction: { ...toTxView(reversal), balanceAfter: nextBalance },
        replacementTransaction: { ...toTxView(replacement), balanceAfter: nextBalance },
        fundBalance: nextBalance,
      } as T;
    }

    const txByIdMatch = pathname.match(/^\/fund-transactions\/([^/]+)$/);
    if (txByIdMatch && method === 'GET') {
      const id = decodeURIComponent(txByIdMatch[1]);
      const found = db.fundTransactions.find(
        (t) => t.id === id && t.clanId === user.clanId && canViewBranch(t.branchId),
      );
      if (!found) throw new ApiError('Không tìm thấy giao dịch quỹ', 404);
      return toTxView(found) as T;
    }
  }

  // --- Support Tickets (F1-16 / UC-39) ---
  if (pathname === '/support-tickets' || pathname.startsWith('/support-tickets/')) {
    const TECH_STATUSES: SupportTicketStatus[] = [
      'CONFIRMED',
      'IN_PROGRESS',
      'NEEDS_FURTHER',
      'RESOLVED',
    ];
    const isTechForClan = (clanId: string) =>
      user.roles.some((r) => r.type === 'TECH_SUPPORT' && r.clanId === clanId);
    const canConfirmTicket = (clanId: string, branchId: string | null) =>
      user.roles.some(
        (r) =>
          r.clanId === clanId &&
          (r.type === 'CLAN_HEAD' || (r.type === 'BRANCH_HEAD' && r.branchId === branchId)),
      );
    const computeTicketActions = (t: (typeof db.supportTickets)[number]): TicketAction[] => {
      const isReq = t.requesterId === user.id;
      const canConfirm = !isReq && canConfirmTicket(t.clanId, t.branchId);
      const canHandle = !isReq && t.confirmedById !== user.id && isTechForClan(t.clanId);
      switch (t.status) {
        case 'PENDING':
          return [...(canConfirm ? (['confirm', 'reject'] as const) : []), ...(isReq ? (['cancel'] as const) : [])];
        case 'CONFIRMED':
          return [...(canHandle ? (['accept'] as const) : []), ...(isReq ? (['cancel'] as const) : [])];
        case 'NEEDS_FURTHER':
          return [...(canHandle ? (['accept'] as const) : []), ...(isReq ? (['supplement'] as const) : [])];
        case 'IN_PROGRESS': {
          if (!canHandle || t.assigneeId !== user.id) return [];
          const profile = t.targetProfileId
            ? db.profiles.find((p) => p.id === t.targetProfileId)
            : null;
          return [
            ...(t.category === 'PROFILE_DATA' && profile?.status === 'DECEASED'
              ? (['profile-correction'] as const)
              : []),
            'resolve',
            'needs-further',
            'reject',
          ];
        }
        default:
          return [];
      }
    };
    const toTicketView = (t: (typeof db.supportTickets)[number]): SupportTicketView => {
      const {
        clanId: _clanId,
        branchId: _branchId,
        requesterId: _reqId,
        confirmedById: _confId,
        assigneeId: _assId,
        ...rest
      } = t;
      const availableActions = computeTicketActions(t);
      const profile = t.targetProfileId
        ? db.profiles.find((p) => p.id === t.targetProfileId)
        : null;
      return {
        ...rest,
        availableActions,
        correctableProfile:
          profile && availableActions.includes('profile-correction')
            ? {
                id: profile.id,
                status: profile.status,
                fullName: profile.fullName,
                birthDate: profile.birthDate ? profile.birthDate.slice(0, 10) : null,
                deathDate: profile.deathDate ? profile.deathDate.slice(0, 10) : null,
                deathCalendar: profile.deathCalendar ?? null,
                updatedAt: profile.updatedAt ?? t.updatedAt,
              }
            : null,
      };
    };

    if (pathname === '/support-tickets' && method === 'GET') {
      const scope = url.searchParams.get('scope') ?? 'mine';
      const statusParam = url.searchParams.get('status') as SupportTicketStatus | null;
      const filtered = db.supportTickets
        .filter((t) => {
          if (scope === 'mine') return t.requesterId === user.id;
          if (scope === 'technical') {
            return (
              isTechForClan(t.clanId) &&
              (TECH_STATUSES.includes(t.status) ||
                (t.status === 'REJECTED' && t.assigneeId === user.id))
            );
          }
          return canConfirmTicket(t.clanId, t.branchId);
        })
        .filter((t) => !statusParam || t.status === statusParam);
      const page = paginate(filtered, url);
      return { items: page.items.map(toTicketView), nextCursor: page.nextCursor } as T;
    }

    if (pathname === '/support-tickets' && method === 'POST') {
      if (!user.clanId || !user.profileId) {
        throw new ApiError('Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ', 403);
      }
      const body = parseBody<{
        category?: SupportTicketView['category'];
        title?: string;
        description?: string;
        reason?: string;
        targetProfileId?: string | null;
      }>(init);
      const targetProfile = body.targetProfileId
        ? db.profiles.find((p) => p.id === body.targetProfileId && p.clanId === user.clanId)
        : db.profiles.find((p) => p.id === user.profileId);
      if (!targetProfile) throw new ApiError('Hồ sơ liên quan không tồn tại trong dòng họ', 400);
      const isHead = user.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === user.clanId);
      const nowIso = new Date().toISOString();
      const created = {
        id: nextUuid(),
        clanId: user.clanId,
        branchId: targetProfile.branchId ?? null,
        requesterId: user.id,
        confirmedById: isHead ? user.id : null,
        assigneeId: null,
        category: body.category ?? 'OTHER',
        title: (body.title ?? '').trim(),
        description: (body.description ?? '').trim(),
        reason: (body.reason ?? '').trim(),
        status: (isHead ? 'CONFIRMED' : 'PENDING') as SupportTicketStatus,
        requesterName: user.displayName ?? user.email ?? 'Thành viên',
        targetProfileId: body.targetProfileId ?? null,
        targetProfileName: body.targetProfileId ? targetProfile.fullName : null,
        createdAt: nowIso,
        updatedAt: nowIso,
        entries: [
          {
            id: nextUuid(),
            action: 'CREATED',
            actorName: user.displayName ?? user.email ?? 'Thành viên',
            note: null,
            createdAt: nowIso,
          },
        ],
      };
      db.supportTickets.unshift(created);
      return toTicketView(created) as T;
    }

    const ticketActionMatch = pathname.match(
      /^\/support-tickets\/([^/]+)\/(confirm|reject|cancel|accept|needs-further|supplement|resolve|profile-correction)$/,
    );
    if (ticketActionMatch && method === 'POST') {
      const id = decodeURIComponent(ticketActionMatch[1]);
      const action = ticketActionMatch[2] as TicketAction;
      const ticket = db.supportTickets.find((t) => t.id === id);
      if (!ticket) throw new ApiError('Không tìm thấy phiếu hỗ trợ', 404);
      if (!computeTicketActions(ticket).includes(action)) {
        throw new ApiError('Bạn không được thực hiện thao tác này ở trạng thái hiện tại', 403);
      }
      const body = parseBody<{
        note?: string;
        expectedUpdatedAt?: string;
        fullName?: string;
        birthDate?: string;
        deathDate?: string;
        deathCalendar?: 'SOLAR' | 'LUNAR';
      }>(init);
      const nowIso = new Date().toISOString();
      const actorName = user.roles.some((r) => r.type === 'TECH_SUPPORT')
        ? 'Kỹ thuật viên'
        : (user.displayName ?? user.email ?? 'Thành viên');
      if (action === 'profile-correction') {
        const profile = db.profiles.find((p) => p.id === ticket.targetProfileId);
        if (!profile || profile.status !== 'DECEASED') {
          throw new ApiError('Chỉ sửa được hồ sơ Đã mất qua phiếu hỗ trợ', 409);
        }
        if (body.expectedUpdatedAt && profile.updatedAt && body.expectedUpdatedAt !== profile.updatedAt) {
          throw new ApiError('Hồ sơ vừa được người khác cập nhật, vui lòng tải lại phiếu', 409);
        }
        if (body.fullName) profile.fullName = body.fullName.trim();
        if (body.birthDate) profile.birthDate = `${body.birthDate}T00:00:00.000Z`;
        if (body.deathDate) profile.deathDate = `${body.deathDate}T00:00:00.000Z`;
        if (body.deathCalendar) profile.deathCalendar = body.deathCalendar;
        profile.updatedAt = nowIso;
        ticket.targetProfileName = profile.fullName;
        ticket.updatedAt = nowIso;
        ticket.entries.push({
          id: nextUuid(),
          action: 'PROFILE_CORRECTED',
          actorName,
          note: body.note?.trim() ?? null,
          createdAt: nowIso,
        });
        return toTicketView(ticket) as T;
      }
      const map: Record<string, { status: SupportTicketStatus; entry: string }> = {
        confirm: { status: 'CONFIRMED', entry: 'CONFIRMED' },
        reject: { status: 'REJECTED', entry: 'REJECTED' },
        cancel: { status: 'CANCELLED', entry: 'CANCELLED' },
        accept: { status: 'IN_PROGRESS', entry: 'ACCEPTED' },
        'needs-further': { status: 'NEEDS_FURTHER', entry: 'NEEDS_FURTHER' },
        supplement: { status: 'NEEDS_FURTHER', entry: 'SUPPLEMENTED' },
        resolve: { status: 'RESOLVED', entry: 'RESOLVED' },
      };
      const step = map[action];
      ticket.status = step.status;
      if (action === 'confirm') ticket.confirmedById = user.id;
      if (action === 'accept') ticket.assigneeId = user.id;
      ticket.updatedAt = nowIso;
      ticket.entries.push({
        id: nextUuid(),
        action: step.entry,
        actorName,
        note: body.note?.trim() ?? null,
        createdAt: nowIso,
      });
      return toTicketView(ticket) as T;
    }

    const ticketByIdMatch = pathname.match(/^\/support-tickets\/([^/]+)$/);
    if (ticketByIdMatch && method === 'GET') {
      const id = decodeURIComponent(ticketByIdMatch[1]);
      const ticket = db.supportTickets.find((t) => t.id === id);
      const visible =
        ticket &&
        (ticket.requesterId === user.id ||
          canConfirmTicket(ticket.clanId, ticket.branchId) ||
          (isTechForClan(ticket.clanId) &&
            (TECH_STATUSES.includes(ticket.status) || ticket.assigneeId === user.id)));
      if (!visible) throw new ApiError('Không tìm thấy phiếu hỗ trợ', 404);
      return toTicketView(ticket) as T;
    }
  }

  // --- Clan Head Succession (F1-16 / UC-09) ---
  const succCtxMatch = pathname.match(/^\/clans\/([^/]+)\/succession-context$/);
  if (succCtxMatch && method === 'GET') {
    const clanId = decodeURIComponent(succCtxMatch[1]);
    if (!user.roles.some((r) => r.type === 'TECH_SUPPORT' && r.clanId === clanId)) {
      throw new ApiError('Chỉ Kỹ thuật viên của dòng họ này mới có quyền xem bối cảnh kế nhiệm', 403);
    }
    const headAcc = db.accounts.find((a) =>
      a.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === clanId),
    );
    const headProfile = headAcc?.profileId
      ? db.profiles.find((p) => p.id === headAcc.profileId)
      : null;
    const branchHeads = db.branches
      .filter((b) => b.clanId === clanId && b.headAccountId && b.headAccountId !== headAcc?.id)
      .map((b) => ({
        roleAssignmentId: `role-bh-${b.id}`,
        branchId: b.id,
        branchName: b.name,
        accountId: b.headAccountId!,
      }));
    const count = branchHeads.length;
    const ctx: SuccessionContext = {
      clanId,
      clanName: db.clan?.name ?? 'Dòng họ',
      previousClanHead: headAcc
        ? {
            roleAssignmentId: 'role-ch-1',
            accountId: headAcc.id,
            profileId: headProfile?.id ?? null,
            fullName: headProfile?.fullName ?? headAcc.displayName ?? null,
            status: headProfile?.status ?? null,
            roleValidTo: null,
          }
        : null,
      activeBranchHeads: branchHeads,
      activeBranchHeadCount: count,
      requiredAgreements: count > 0 ? Math.floor(count / 2) + 1 : 0,
      requiresFallback: count === 0,
    };
    return ctx as T;
  }

  const succTransferMatch = pathname.match(/^\/clans\/([^/]+)\/transfer-clan-head$/);
  if (succTransferMatch && method === 'POST') {
    const clanId = decodeURIComponent(succTransferMatch[1]);
    if (!user.roles.some((r) => r.type === 'TECH_SUPPORT' && r.clanId === clanId)) {
      throw new ApiError('Chỉ Kỹ thuật viên của dòng họ này mới có quyền chuyển giao quyền Trưởng họ', 403);
    }
    const body = parseBody<{
      successorProfileId?: string;
      agreedBranchIds?: string[];
      evidenceNote?: string;
      fallbackNoBranchHeads?: boolean;
      deathDate?: string;
      deathCalendar?: 'SOLAR' | 'LUNAR';
    }>(init);
    const successor = db.profiles.find((p) => p.id === body.successorProfileId && p.clanId === clanId);
    if (!successor || successor.status !== 'ALIVE') {
      throw new ApiError('Người kế nhiệm phải có hồ sơ ở trạng thái Còn sống', 409);
    }
    const succAcc = db.accounts.find((a) => a.profileId === successor.id);
    if (!succAcc) {
      throw new ApiError('Hồ sơ người kế nhiệm chưa được liên kết với tài khoản nào', 400);
    }
    const headAcc = db.accounts.find((a) =>
      a.roles.some((r) => r.type === 'CLAN_HEAD' && r.clanId === clanId),
    );
    const oldHeadProfile = headAcc?.profileId
      ? db.profiles.find((p) => p.id === headAcc.profileId)
      : null;
    if (!body.fallbackNoBranchHeads && oldHeadProfile?.status !== 'DECEASED') {
      throw new ApiError('Trưởng họ cũ chưa được ghi nhận qua đời, chưa thể chuyển quyền', 409);
    }
    if (body.fallbackNoBranchHeads && !body.evidenceNote?.trim()) {
      throw new ApiError('Vui lòng nhập căn cứ biên bản họp họ', 400);
    }
    let oldClanHeadMarkedDeceased = false;
    if (body.fallbackNoBranchHeads && oldHeadProfile && oldHeadProfile.status === 'ALIVE') {
      oldHeadProfile.status = 'DECEASED';
      oldHeadProfile.deathDate = `${body.deathDate}T00:00:00.000Z`;
      oldHeadProfile.deathCalendar = body.deathCalendar ?? null;
      oldClanHeadMarkedDeceased = true;
    }
    if (headAcc) {
      headAcc.roles = headAcc.roles.filter((r) => r.type !== 'CLAN_HEAD');
    }
    succAcc.roles = [{ type: 'CLAN_HEAD', clanId, branchId: null }];
    return {
      clanId,
      mode: body.fallbackNoBranchHeads ? 'NO_ACTIVE_BRANCH_HEADS_FALLBACK' : 'BRANCH_HEAD_CONSENSUS',
      newClanHeadRoleId: nextUuid(),
      newClanHeadAccountId: succAcc.id,
      newClanHeadProfileId: successor.id,
      previousClanHeadAccountId: headAcc?.id ?? null,
      previousClanHeadProfileId: oldHeadProfile?.id ?? null,
      denominator: body.fallbackNoBranchHeads ? 0 : (body.agreedBranchIds?.length ?? 0),
      agreedBranchIds: body.agreedBranchIds ?? [],
      closedSuccessorBranchHeadRoleIds: [],
      oldClanHeadMarkedDeceased,
      notifiedCount: Math.max(1, db.accounts.length - 1),
    } as T;
  }

  if (pathname === '/auth/change-password' && method === 'POST') {
    const body = parseBody<{ oldPassword?: string; newPassword?: string }>(init);
    if (user.password !== body.oldPassword) {
      throw new ApiError('Mật khẩu hiện tại không chính xác', 400);
    }
    if (!body.newPassword || body.newPassword.length < 8) {
      throw new ApiError('Mật khẩu phải từ 8 ký tự trở lên', 400);
    }
    user.password = body.newPassword;
    return { success: true, message: 'Đổi mật khẩu thành công', accessToken: token } as T;
  }

  if (pathname === '/auth/totp/setup' && method === 'POST') {
    const body = parseBody<{ currentPassword?: string }>(init);
    if (!body.currentPassword) throw new ApiError('Vui lòng nhập mật khẩu hiện tại', 400);
    if (user.password !== body.currentPassword) {
      throw new ApiError('Mật khẩu hiện tại không chính xác', 400);
    }
    const secret = 'JBSWY3DPEHPK3PXP';
    mockTotpSecrets.set(user.id, { secret, verified: false });
    const label = encodeURIComponent(user.phone || user.email || user.accountCode || 'member');
    return {
      secret,
      uri: `otpauth://totp/GiaPhaSo:${label}?secret=${secret}&issuer=GiaPhaSo`,
      message:
        'Vui lòng quét mã QR vào ứng dụng Google Authenticator và xác nhận mã 6 số để kích hoạt.',
    } as T;
  }

  if (pathname === '/auth/totp/verify-setup' && method === 'POST') {
    const body = parseBody<{ code?: string }>(init);
    const entry = mockTotpSecrets.get(user.id);
    if (!entry) {
      throw new ApiError('Chưa tạo yêu cầu thiết lập Google Authenticator', 400);
    }
    if (!/^[0-9]{6}$/.test(body.code ?? '') || body.code === '000000') {
      throw new ApiError('Mã xác thực không chính xác hoặc đã hết hạn', 400);
    }
    entry.verified = true;
    return {
      success: true,
      message:
        'Kích hoạt Google Authenticator thành công. Bạn có thể sử dụng ứng dụng để khôi phục mật khẩu khi cần.',
    } as T;
  }

  if (pathname === '/invitations' || pathname.startsWith('/invitations/')) {
    if (user.status !== 'ACTIVE') throw new ApiError('Tài khoản bị khóa.', 403);
    const tech = (a: MockAccount) => a.roles.some((role) => role.type === 'TECH_SUPPORT');
    const managed = (p: MemberProfile) =>
      user.clanId === p.clanId && canManageBranchAccount(user, p.branchId);
    const linked = (a: MockAccount) => a.profileId || a.clanId || a.profileLinks?.length;
    if (pathname === '/invitations/me' && method === 'GET') {
      const status = url.searchParams.get('status');
      return {
        items: invites
          .filter((i) => i.targetId === user.id && (!status || i.status === status))
          .slice(0, 50)
          .map(({ target, ...item }) => ({
            ...item,
            senderName: mockMemberName(db, item.senderId),
          })),
        nextCursor: null,
      } as T;
    }
    if (pathname === '/invitations') {
      if (
        tech(user) ||
        !user.profileId ||
        !db.clan ||
        user.clanId !== db.clan.id ||
        !(isClanHeadAccount(user) || db.branches.some((b) => canManageBranchAccount(user, b.id)))
      )
        throw new ApiError('Bạn không có quyền quản lý lời mời.', 403);
      if (method === 'GET') {
        const status = url.searchParams.get('status'),
          branch = url.searchParams.get('branchId');
        const rows = invites.filter(
          (i) =>
            db.profiles.some(
              (p) => p.id === i.targetProfileId && managed(p) && (!branch || branch === p.branchId),
            ) &&
            (!status || status === i.status),
        );
        const page = paginate(rows, url);
        return {
          items: page.items.map((item) => ({
            ...item,
            senderName: mockMemberName(db, item.senderId),
          })),
          nextCursor: page.nextCursor,
        } as T;
      }
      if (method === 'POST') {
        const body = parseBody<InviteTarget>(init);
        const code = body.targetAccountCode?.trim().toUpperCase();
        if (!code || code.length > 64) throw new ApiError('Mã tài khoản không hợp lệ.', 400);
        const p = db.profiles.find((p) => p.id === body.targetProfileId);
        if (!p) throw new ApiError('Không tìm thấy hồ sơ.', 404);
        if (!managed(p)) throw new ApiError('Hồ sơ ngoài phạm vi quản lý.', 403);
        if (p.status !== 'ALIVE') throw new ApiError('Chỉ mời được người còn sống.', 400);
        if (p.accountId) throw new ApiError('Hồ sơ đã liên kết.', 409);
        const target = db.accounts.find((a) => a.accountCode === code);
        if (!target) throw new ApiError('Không tìm thấy mã tài khoản.', 404);
        if (target.id === user.id || tech(target) || target.status !== 'ACTIVE')
          throw new ApiError('Không thể mời tài khoản này.', 400);
        if (linked(target)) throw new ApiError('Tài khoản đã liên kết.', 409);
        if (invites.some((i) => i.status === 'PENDING' && i.targetProfileId === p.id))
          throw new ApiError('Hồ sơ đang có lời mời. Hãy hủy lời mời cũ trước.', 409);
        const branch = db.branches.find((b) => b.id === p.branchId);
        const data: Invitation = {
          id: nextUuid(),
          createdAt: new Date().toISOString(),
          senderId: user.id,
          targetId: target.id,
          targetProfileId: p.id,
          status: 'PENDING',
          proposedRole: body.proposedRole ?? null,
          sender: { accountCode: user.accountCode! },
          target: { accountCode: code },
          targetProfile: {
            clanId: p.clanId,
            branchId: p.branchId,
            fullName: p.fullName,
            clan: { id: db.clan.id, name: db.clan.name },
            branch: branch ? { id: branch.id, name: branch.name } : null,
          },
        };
        invites.unshift(data);
        return { message: 'Đã gửi lời mời gia nhập.', data } as T;
      }
    }
    const match = pathname.match(/^[/]invitations[/]([^/]+)[/](accept|decline|cancel)$/);
    if (!match || method !== 'POST') throw new ApiError('Không tìm thấy thao tác.', 404);
    const invite = invites.find((i) => i.id === match[1]);
    if (!invite) throw new ApiError('Không tìm thấy lời mời.', 404);
    const p = db.profiles.find((p) => p.id === invite.targetProfileId);
    const cancel = match[2] === 'cancel';
    if (
      cancel
        ? tech(user) || !(p ? managed(p) : isClanHeadAccount(user))
        : invite.targetId !== user.id
    )
      throw new ApiError('Bạn không có quyền xử lý lời mời.', 403);
    if (invite.status !== 'PENDING') throw new ApiError('Lời mời không còn chờ phản hồi.', 409);
    if (cancel || match[2] === 'decline') {
      invite.status = cancel ? 'CANCELLED' : 'REJECTED';
      return { message: cancel ? 'Đã hủy lời mời.' : 'Đã từ chối lời mời.' } as T;
    }
    if (!p) throw new ApiError('Hồ sơ không còn tồn tại.', 404);
    if (tech(user) || linked(user) || p.accountId || p.status !== 'ALIVE')
      throw new ApiError('Hồ sơ hoặc tài khoản đã liên kết hoặc không còn hợp lệ.', 409);
    p.accountId = user.id;
    user.profileId = p.id;
    user.clanId = p.clanId;
    user.profileLinks = [{ clanId: p.clanId, profileId: p.id }];
    invite.status = 'APPROVED';
    for (const i of invites)
      if (i.status === 'PENDING' && (i.targetId === user.id || i.targetProfileId === p.id))
        i.status = 'CANCELLED';
    for (const request of db.joinRequests)
      if (request.requesterId === user.id && request.status === 'PENDING')
        request.status = 'CANCELLED';
    return { message: 'Đã gia nhập dòng họ.', profileId: p.id, clanId: p.clanId } as T;
  }

  if (pathname === '/clans/init-status' && method === 'GET') {
    const linked = Boolean(user.profileId || user.clanId);
    return {
      initialized: Boolean(db.clan),
      canInitialize: !linked,
      requiresSetupCode: false,
      reason: linked ? 'Tài khoản đã gắn với một dòng họ, không thể khởi tạo thêm' : null,
    } as T;
  }

  if (pathname === '/clans' && method === 'POST') {
    const body = parseBody<CreateClanPayload>(init);
    if (user.profileId || user.clanId) {
      throw new ApiError('Tài khoản của bạn đã liên kết với một hồ sơ dòng họ', 409);
    }

    const relationToAncestor = body.creator.relationToAncestor ?? 'UNKNOWN';
    const intermediates = body.creator.intermediates;
    if (
      relationToAncestor !== 'CHILD' &&
      relationToAncestor !== 'DESCENDANT' &&
      relationToAncestor !== 'UNKNOWN'
    ) {
      throw new ApiError('relationToAncestor phải là CHILD, DESCENDANT hoặc UNKNOWN', 400);
    }
    if (relationToAncestor === 'DESCENDANT') {
      if (!Array.isArray(intermediates) || intermediates.length === 0) {
        throw new ApiError(
          'Khi chọn hậu duệ nhiều đời (DESCENDANT), vui lòng cung cấp danh sách các đời trung gian hoặc chọn UNKNOWN',
          400,
        );
      }
      if (intermediates.length > 20) {
        throw new ApiError('Tối đa 20 đời trung gian khi khởi tạo dòng họ', 400);
      }
    } else if (intermediates !== undefined) {
      throw new ApiError(
        'Chỉ được gửi danh sách đời trung gian (intermediates) khi chọn DESCENDANT',
        400,
      );
    }

    const now = new Date().toISOString();
    const clanId = nextUuid();
    const ancestorId = nextUuid();
    db.clan = {
      id: clanId,
      clanCode: (body.clanCode?.trim() || `CLAN-${idCounter}`).toUpperCase(),
      name: body.name.trim(),
      rootProfileId: ancestorId,
      createdAt: now,
    };
    const ancestorProfile: MemberProfile = {
      id: ancestorId,
      clanId,
      branchId: null,
      accountId: null,
      fullName: body.ancestor.fullName.trim(),
      gender: body.ancestor.gender,
      bio: body.ancestor.bio?.trim() || null,
      birthDate: body.ancestor.birthDate ?? null,
      deathDate: body.ancestor.deathDate ?? null,
      deathCalendar: body.ancestor.deathCalendar ?? null,
      status: body.ancestor.status ?? 'DECEASED',
      generation: 1,
      createdAt: now,
      updatedAt: now,
    };

    const intermediateProfiles: MemberProfile[] = [];
    if (relationToAncestor === 'DESCENDANT' && intermediates) {
      for (let i = 0; i < intermediates.length; i++) {
        const mid = intermediates[i];
        if (!mid.fullName?.trim()) {
          throw new ApiError('Họ tên thành viên đời trung gian không được để trống', 400);
        }
        intermediateProfiles.push({
          id: nextUuid(),
          clanId,
          branchId: null,
          accountId: null,
          fullName: mid.fullName.trim(),
          gender: mid.gender,
          bio: null,
          birthDate: mid.birthDate ?? null,
          deathDate: null,
          deathCalendar: null,
          status: mid.status,
          generation: i + 2,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const creatorGeneration =
      relationToAncestor === 'CHILD'
        ? 2
        : relationToAncestor === 'DESCENDANT'
          ? intermediateProfiles.length + 2
          : (body.creator.generation ?? 2);

    const creatorProfile: MemberProfile = {
      id: nextUuid(),
      clanId,
      branchId: null,
      accountId: user.id,
      fullName: body.creator.fullName.trim(),
      gender: body.creator.gender,
      bio: body.creator.bio?.trim() || null,
      birthDate: body.creator.birthDate ?? null,
      deathDate: null,
      deathCalendar: null,
      status: 'ALIVE',
      generation: creatorGeneration,
      createdAt: now,
      updatedAt: now,
    };
    db.profiles.push(ancestorProfile, ...intermediateProfiles, creatorProfile);

    if (relationToAncestor === 'CHILD') {
      applyCreateRelationshipMock(clanId, {
        type: 'PARENT_CHILD',
        fromId: ancestorProfile.id,
        toId: creatorProfile.id,
      });
    } else if (relationToAncestor === 'DESCENDANT') {
      const chain = [ancestorProfile, ...intermediateProfiles, creatorProfile];
      for (let i = 0; i < chain.length - 1; i++) {
        applyCreateRelationshipMock(clanId, {
          type: 'PARENT_CHILD',
          fromId: chain[i].id,
          toId: chain[i + 1].id,
        });
      }
    }

    user.clanId = clanId;
    user.profileId = creatorProfile.id;
    user.profileLinks = [{ clanId, profileId: creatorProfile.id }];
    user.roles = [{ type: 'CLAN_HEAD', clanId, branchId: null }];
    return {
      clan: db.clan,
      ancestorProfile,
      creatorProfile,
      ...(intermediateProfiles.length > 0 ? { intermediateProfiles } : {}),
      role: 'CLAN_HEAD',
    } as T;
  }

  if (pathname === '/join-requests' && method === 'POST') {
    const body = parseBody<CreateJoinRequestPayload>(init);
    const refCode = (body.referenceCode ?? '').trim().toUpperCase();
    if (!refCode) {
      throw new ApiError('Vui lòng cung cấp mã tham chiếu (mã gia phả hoặc mã tài khoản)', 400);
    }

    const relationKind: JoinRelationKind = body.relationKind ?? 'OTHER';
    if (!VALID_JOIN_RELATIONS.has(relationKind)) {
      throw new ApiError('Loại quan hệ không hợp lệ', 400);
    }
    const isStructured = relationKind !== 'OTHER';
    const rawRelativeName = body.relativeName?.trim() ?? '';
    if (rawRelativeName.length > 120) {
      throw new ApiError('Tên người thân không vượt quá 120 ký tự', 400);
    }

    const rawDeclaredRelation = body.declaredRelation?.trim() ?? '';
    if (isStructured) {
      if (body.kind === 'BY_CLAN_CODE' && !rawRelativeName) {
        throw new ApiError('Vui lòng nhập tên người thân khi chọn quan hệ cụ thể', 400);
      }
    } else if (!rawDeclaredRelation) {
      throw new ApiError(
        body.kind === 'BY_ACCOUNT_CODE'
          ? 'Vui lòng khai báo mối quan hệ với người thân.'
          : 'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ.',
        400,
      );
    }

    const storedRelativeName =
      body.kind === 'BY_CLAN_CODE' && rawRelativeName ? rawRelativeName : null;
    const declaredRelation =
      rawDeclaredRelation ||
      buildAutoDeclaredRelationMock(relationKind, body.kind, storedRelativeName, refCode);

    let targetClanId = '';
    let targetBranchId: string | null = null;
    let targetProfileId: string | null = body.targetProfileId ?? null;
    let relativeProfileId: string | null = null;

    if (body.kind === 'BY_CLAN_CODE') {
      if (!db.clan || db.clan.clanCode.toUpperCase() !== refCode) {
        throw new ApiError('Mã gia phả không tồn tại', 400);
      }
      targetClanId = db.clan.id;
      if (body.branchId) {
        const branch = db.branches.find((b) => b.id === body.branchId && b.clanId === targetClanId);
        if (!branch) throw new ApiError('Chi nhánh không thuộc dòng họ này', 400);
        targetBranchId = branch.id;
      }
    } else if (body.kind === 'BY_ACCOUNT_CODE') {
      const relAcc = db.accounts.find((a) => a.accountCode?.toUpperCase() === refCode);
      if (!relAcc) throw new ApiError('Mã tài khoản người thân không tồn tại', 400);
      if (relAcc.id === user.id) {
        throw new ApiError('Không thể tự nhập mã tài khoản của chính mình', 400);
      }
      if (!relAcc.clanId || !relAcc.profileId) {
        throw new ApiError('Tài khoản người thân chưa liên kết với hồ sơ gia phả nào', 400);
      }
      targetClanId = relAcc.clanId;
      const relProfile = db.profiles.find((p) => p.id === relAcc.profileId);
      targetBranchId = relProfile?.branchId ?? null;
      relativeProfileId = relAcc.profileId;
      targetProfileId = targetProfileId ?? relAcc.profileId;
    } else {
      throw new ApiError('Hình thức xin gia nhập không hợp lệ', 400);
    }

    if (user.clanId === targetClanId && user.profileId) {
      throw new ApiError('Bạn đã liên kết với một hồ sơ trong dòng họ này rồi', 400);
    }

    const pending = db.joinRequests.find(
      (r) => r.requesterId === user.id && r.status === 'PENDING',
    );
    if (pending) {
      throw new ApiError(
        'Bạn đã có một yêu cầu gia nhập đang chờ duyệt. Vui lòng đợi người quản lý xử lý hoặc hủy yêu cầu trước.',
        409,
      );
    }

    const routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD' =
      targetBranchId && db.branches.find((b) => b.id === targetBranchId)?.headAccountId
        ? 'BRANCH_HEAD'
        : 'CLAN_HEAD';

    const joinRequest: JoinRequestRecord = {
      id: nextUuid(),
      requesterId: user.id,
      kind: body.kind,
      referenceCode: refCode,
      relationKind,
      relativeName: storedRelativeName,
      declaredRelation,
      targetProfileId,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
    };
    db.joinRequests.push(joinRequest);
    joinRequestMeta.set(joinRequest.id, {
      targetClanId,
      targetBranchId,
      relativeProfileId,
    });

    return {
      message: 'Gửi yêu cầu xin gia nhập thành công. Yêu cầu đang chờ duyệt.',
      data: joinRequest,
      routing: {
        clanId: targetClanId,
        branchId: targetBranchId,
        routedToRole,
      },
    } as T;
  }

  if (pathname === '/join-requests/me' && method === 'GET') {
    const items = db.joinRequests
      .filter((request) => request.requesterId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((request) => {
        const scope = getJoinRequestScope(request);
        const routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD' =
          scope?.branchId &&
          db.accounts.some((account) =>
            account.roles.some(
              (role) => role.type === 'BRANCH_HEAD' && role.branchId === scope.branchId,
            ),
          )
            ? 'BRANCH_HEAD'
            : 'CLAN_HEAD';

        return {
          ...request,
          targetClanId: scope?.clanId ?? null,
          targetBranchId: scope?.branchId ?? null,
          routing: scope
            ? {
                clanId: scope.clanId,
                branchId: scope.branchId,
                routedToRole,
              }
            : null,
          decision: joinDecisions.get(request.id) ?? null,
        };
      });
    return items as T;
  }

  if (pathname === '/join-requests' && method === 'GET') {
    const isBranchHead = user.roles.some((role) => role.type === 'BRANCH_HEAD');
    if (!isClanHeadAccount(user) && !isBranchHead) {
      throw new ApiError('Bạn không có quyền xem danh sách yêu cầu gia nhập', 403);
    }

    const requestedStatus = url.searchParams.get('status') as RequestStatus | null;
    const requestedClanId = url.searchParams.get('clanId');
    const requestedBranchId = url.searchParams.get('branchId');
    const limitParam = Number(url.searchParams.get('limit') ?? 20);
    const limit = Number.isFinite(limitParam) && limitParam >= 1 ? Math.min(limitParam, 100) : 20;
    const cursor = url.searchParams.get('cursor');

    const managedBranchIds = user.roles
      .filter((role) => role.type === 'BRANCH_HEAD' && role.branchId)
      .map((role) => role.branchId as string);
    const allItems: JoinRequestInboxItem[] = db.joinRequests
      .flatMap((request) => {
        if (requestedStatus && request.status !== requestedStatus) return [];
        const scope = getJoinRequestScope(request);
        if (!scope) return [];
        if (requestedClanId && scope.clanId !== requestedClanId) return [];
        if (requestedBranchId && scope.branchId !== requestedBranchId) return [];
        const inScope = isClanHeadAccount(user)
          ? scope.clanId === user.clanId
          : Boolean(scope.branchId && managedBranchIds.includes(scope.branchId));
        if (!inScope) return [];

        const requester = db.accounts.find((account) => account.id === request.requesterId);
        if (!requester) return [];
        const routedToRole: 'CLAN_HEAD' | 'BRANCH_HEAD' =
          scope.branchId &&
          db.accounts.some((account) =>
            account.roles.some(
              (role) => role.type === 'BRANCH_HEAD' && role.branchId === scope.branchId,
            ),
          )
            ? 'BRANCH_HEAD'
            : 'CLAN_HEAD';

        const meta = joinRequestMeta.get(request.id);
        const relProfile = meta?.relativeProfileId
          ? (db.profiles.find((p) => p.id === meta.relativeProfileId) ?? null)
          : null;

        return [
          {
            ...request,
            targetClanId: scope.clanId,
            targetBranchId: scope.branchId,
            relativeProfileId: meta?.relativeProfileId ?? null,
            relativeProfile: relProfile
              ? {
                  id: relProfile.id,
                  fullName: relProfile.status === 'REMOVED' ? 'Khuyết danh' : relProfile.fullName,
                  gender: relProfile.gender,
                  generation: relProfile.generation,
                  branchId: relProfile.branchId,
                  status: relProfile.status,
                }
              : null,
            requester: {
              id: requester.id,
              accountCode: requester.accountCode ?? null,
              displayName: requester.displayName ?? null,
              phone: requester.phone ?? null,
              email: requester.email ?? null,
              status: requester.status ?? 'ACTIVE',
              createdAt: request.createdAt,
              gender: requester.personalInfo?.gender ?? null,
              birthDate: requester.personalInfo?.birthDate ?? null,
            },
            targetScope: {
              ...scope,
              routedToRole,
            },
            decision: joinDecisions.get(request.id) ?? null,
          },
        ];
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

    const startIndex = cursor ? Math.max(0, allItems.findIndex((i) => i.id === cursor) + 1) : 0;
    const sliced = allItems.slice(startIndex, startIndex + limit + 1);
    const hasMore = sliced.length > limit;
    const items = hasMore ? sliced.slice(0, limit) : sliced;
    const nextCursor = hasMore ? items[items.length - 1].id : null;
    return { items, nextCursor } as T;
  }

  const approveMatch = pathname.match(/^\/join-requests\/([^/]+)\/approve$/);
  if (approveMatch && method === 'POST') {
    const request = db.joinRequests.find((item) => item.id === approveMatch[1]);
    if (!request) throw new ApiError('Yêu cầu gia nhập không tồn tại', 404);
    if (request.requesterId === user.id) {
      throw new ApiError('Người duyệt không được là người tạo yêu cầu', 400);
    }
    const scope = getJoinRequestScope(request);
    if (!scope) throw new ApiError('Không thể xác định dòng họ cho yêu cầu này', 400);
    if (!canManageBranchAccount(user, scope.branchId) || user.clanId !== scope.clanId) {
      throw new ApiError('Bạn không có quyền duyệt yêu cầu gia nhập cho phạm vi này', 403);
    }
    if (request.status !== 'PENDING') {
      throw new ApiError('Yêu cầu không còn ở trạng thái chờ duyệt', 409);
    }

    const body = parseBody<ApproveJoinRequestPayload>(init);
    const requester = db.accounts.find((account) => account.id === request.requesterId);
    if (!requester) throw new ApiError('Không tìm thấy tài khoản người gửi', 404);
    if (requester.status === 'LOCKED') {
      throw new ApiError('Tài khoản người gửi đang bị khóa', 400);
    }
    // Giống API thật: bắt buộc đúng một phương án, không tự đoán tên/giới tính khi thiếu dữ liệu
    const explicitProfileId = body.profileId?.trim() || null;
    const profileData = body.newProfileData;
    if (explicitProfileId && profileData) {
      throw new ApiError(
        'Chỉ được chọn một phương án duyệt: liên kết hồ sơ có sẵn (profileId) hoặc tạo hồ sơ mới (newProfileData)',
        400,
      );
    }
    if (profileData && (!profileData.fullName?.trim() || !profileData.gender)) {
      throw new ApiError(
        'Khi tạo hồ sơ mới, bắt buộc cung cấp đầy đủ họ tên (fullName) và giới tính hợp lệ (gender)',
        400,
      );
    }
    const chosenProfileId = profileData ? null : (explicitProfileId ?? request.targetProfileId);
    if (!profileData && !chosenProfileId) {
      throw new ApiError(
        'Vui lòng chọn hồ sơ sẵn có chưa có chủ (profileId) hoặc cung cấp đầy đủ thông tin hồ sơ mới (newProfileData)',
        400,
      );
    }

    let profile = chosenProfileId ? db.profiles.find((item) => item.id === chosenProfileId) : null;

    if (chosenProfileId && !profile) {
      throw new ApiError('Không tìm thấy hồ sơ phả hệ cần liên kết', 404);
    }

    if (profile) {
      if (profile.clanId !== scope.clanId) {
        throw new ApiError('Hồ sơ phả hệ không thuộc dòng họ này', 400);
      }
      if (!canManageBranchAccount(user, profile.branchId)) {
        throw new ApiError('Bạn không có quyền liên kết hồ sơ thuộc chi này', 403);
      }
      if (profile.status === 'REMOVED') {
        throw new ApiError('Không thể liên kết hồ sơ đã xóa mềm', 400);
      }
      if (profile.status !== 'ALIVE') {
        throw new ApiError('Chỉ có thể liên kết với hồ sơ đang còn sống', 400);
      }
      if (profile.accountId) {
        throw new ApiError('Hồ sơ phả hệ này đã được liên kết với một tài khoản khác', 409);
      }
    }

    // Kiểm tra hồ sơ có sẵn đã có vị trí trên cây chưa
    const clanRootBefore = resolveClanRootIdMock(scope.clanId);
    const connectedBefore = getConnectedProfileIdsMock(scope.clanId, clanRootBefore);
    const skipPlacement = Boolean(profile && connectedBefore.has(profile.id));

    const rawPlacement = body.placement;
    let connectSpec: { relation: PlacementRelation; relativeProfileId: string } | null = null;
    if (!skipPlacement) {
      if (!rawPlacement) {
        throw new ApiError(
          'Vui lòng chọn phương án xếp vị trí trên cây (CONNECT hoặc UNDETERMINED)',
          400,
        );
      }
      if (rawPlacement.mode !== 'CONNECT' && rawPlacement.mode !== 'UNDETERMINED') {
        throw new ApiError('Chế độ xếp vị trí phải là CONNECT hoặc UNDETERMINED', 400);
      }
      if (rawPlacement.mode === 'CONNECT') {
        const rel = rawPlacement.relation;
        const relId = rawPlacement.relativeProfileId?.trim() || '';
        if (!rel || !VALID_PLACEMENT_RELATIONS.has(rel) || !relId) {
          throw new ApiError(
            'Khi chọn nối vào cây (CONNECT), vui lòng chọn loại quan hệ và hồ sơ người thân',
            400,
          );
        }
        connectSpec = { relation: rel, relativeProfileId: relId };
      }
    }

    let verifiedRelative: MemberProfile | null = null;
    let computedGeneration: number | null = null;
    if (!skipPlacement && connectSpec) {
      if (profile && connectSpec.relativeProfileId === profile.id) {
        throw new ApiError('Hồ sơ người thân phải khác hồ sơ được duyệt', 400);
      }
      verifiedRelative =
        db.profiles.find((p) => p.id === connectSpec!.relativeProfileId) ?? null;
      if (!verifiedRelative) {
        throw new ApiError('Không tìm thấy hồ sơ người thân được chọn', 404);
      }
      if (verifiedRelative.clanId !== scope.clanId) {
        throw new ApiError('Hồ sơ người thân không thuộc dòng họ này', 400);
      }
      if (verifiedRelative.status === 'REMOVED') {
        throw new ApiError('Không thể nối quan hệ với hồ sơ đã xóa mềm', 400);
      }
      if (!canManageBranchAccount(user, verifiedRelative.branchId)) {
        throw new ApiError(
          'Người thân thuộc chi khác hoặc chưa thuộc chi. Vui lòng chuyển yêu cầu lên Trưởng họ để duyệt.',
          403,
        );
      }
      computedGeneration = computeExpectedGeneration(
        connectSpec.relation,
        verifiedRelative.generation,
      );
      if (profile) {
        const edge = mapPlacementRelationToEdgeMock(
          profile.id,
          connectSpec.relation,
          verifiedRelative.id,
        );
        assertValidRelationshipEdgeMock(edge.type, edge.fromId, edge.toId);
      }
    }

    const createdNewProfile = !profile && Boolean(profileData);
    if (!profile && profileData) {
      const now = new Date().toISOString();
      profile = {
        id: nextUuid(),
        clanId: scope.clanId,
        branchId: profileData.branchId ?? scope.branchId,
        accountId: requester.id,
        fullName: profileData.fullName.trim(),
        gender: profileData.gender,
        bio: null,
        birthDate: profileData.birthDate ?? null,
        deathDate: null,
        deathCalendar: null,
        status: 'ALIVE',
        generation: !skipPlacement && connectSpec ? computedGeneration : (profileData.generation ?? null),
        createdAt: now,
        updatedAt: now,
      };
      db.profiles.push(profile);
    } else if (profile) {
      profile.accountId = requester.id;
    }
    if (!profile) {
      throw new ApiError('Không thể xác định hồ sơ phả hệ để liên kết', 400);
    }

    let placementResult:
      | {
          mode: 'CONNECT';
          relation: PlacementRelation;
          relativeProfileId: string;
          relationshipId: string;
        }
      | { mode: 'UNDETERMINED' }
      | null = null;

    if (!skipPlacement && connectSpec && verifiedRelative) {
      if (!createdNewProfile) {
        const activeRelCount = db.relationships.filter(
          (r) => r.active && (r.fromId === profile!.id || r.toId === profile!.id),
        ).length;
        if (activeRelCount === 0) {
          profile.generation = computedGeneration;
        } else if (profile.generation === null && computedGeneration !== null) {
          profile.generation = computedGeneration;
        }
      }
      const edge = mapPlacementRelationToEdgeMock(
        profile.id,
        connectSpec.relation,
        verifiedRelative.id,
      );
      const createdRel = applyCreateRelationshipMock(scope.clanId, edge);
      placementResult = {
        mode: 'CONNECT',
        relation: connectSpec.relation,
        relativeProfileId: verifiedRelative.id,
        relationshipId: createdRel.id,
      };
    } else if (!skipPlacement && rawPlacement?.mode === 'UNDETERMINED') {
      placementResult = { mode: 'UNDETERMINED' };
    }

    request.status = 'APPROVED';
    request.targetProfileId = profile.id;
    requester.profileId = profile.id;
    requester.clanId = scope.clanId;
    requester.profileLinks = [{ clanId: scope.clanId, profileId: profile.id }];
    joinDecisions.set(request.id, {
      approved: true,
      reason: body.reason?.trim() || null,
      decidedAt: new Date().toISOString(),
    });

    const finalClanRootId = resolveClanRootIdMock(scope.clanId);
    const connectedAfter = getConnectedProfileIdsMock(scope.clanId, finalClanRootId);
    const placed = connectedAfter.has(profile.id);

    return {
      success: true,
      message: placed
        ? 'Đã duyệt yêu cầu gia nhập và hoàn tất liên kết hồ sơ phả hệ'
        : 'Đã duyệt yêu cầu gia nhập và liên kết hồ sơ; hồ sơ đang chờ xếp vị trí trên cây gia phả',
      profileId: profile.id,
      clanId: scope.clanId,
      placement: placementResult,
      placed,
    } as T;
  }

  const escalateJoinMatch = pathname.match(/^\/join-requests\/([^/]+)\/escalate$/);
  if (escalateJoinMatch && method === 'POST') {
    if (user.roles.some((r) => r.type === 'TECH_SUPPORT')) {
      throw new ApiError('Kỹ thuật viên không có quyền chuyển cấp yêu cầu gia nhập', 403);
    }
    const reason = parseBody<{ reason?: string }>(init).reason?.trim() ?? '';
    if (!reason) {
      throw new ApiError('Vui lòng nhập lý do chuyển cấp lên Trưởng họ', 400);
    }
    const request = db.joinRequests.find((item) => item.id === escalateJoinMatch[1]);
    if (!request) throw new ApiError('Yêu cầu gia nhập không tồn tại', 404);
    if (request.requesterId === user.id) {
      throw new ApiError('Người tạo yêu cầu không được tự chuyển cấp xử lý (BR-12)', 400);
    }
    const scope = getJoinRequestScope(request);
    if (!scope) throw new ApiError('Không tìm thấy phạm vi dòng họ tương ứng', 400);
    if (!scope.branchId) {
      throw new ApiError('Yêu cầu này đã thuộc thẩm quyền phê duyệt của Trưởng họ', 400);
    }
    if (!canManageBranchAccount(user, scope.branchId) || user.clanId !== scope.clanId) {
      throw new ApiError('Bạn không có quyền chuyển cấp yêu cầu gia nhập này', 403);
    }
    if (request.status !== 'PENDING') {
      throw new ApiError('Yêu cầu không còn ở trạng thái chờ duyệt', 409);
    }
    const prevMeta = joinRequestMeta.get(request.id);
    joinRequestMeta.set(request.id, {
      targetClanId: scope.clanId,
      targetBranchId: null,
      relativeProfileId: prevMeta?.relativeProfileId ?? null,
    });
    return {
      success: true,
      message: 'Đã chuyển cấp yêu cầu gia nhập lên Trưởng họ',
      data: request,
      routing: {
        clanId: scope.clanId,
        branchId: null,
        routedToRole: 'CLAN_HEAD',
      },
    } as T;
  }

  const rejectMatch = pathname.match(/^\/join-requests\/([^/]+)\/reject$/);
  if (rejectMatch && method === 'POST') {
    const request = db.joinRequests.find((item) => item.id === rejectMatch[1]);
    if (!request) throw new ApiError('Yêu cầu gia nhập không tồn tại', 404);
    if (request.requesterId === user.id) {
      throw new ApiError('Người duyệt không được là người tạo yêu cầu', 400);
    }
    const scope = getJoinRequestScope(request);
    if (!scope) throw new ApiError('Không thể xác định dòng họ cho yêu cầu này', 400);
    if (!canManageBranchAccount(user, scope.branchId) || user.clanId !== scope.clanId) {
      throw new ApiError('Bạn không có quyền duyệt yêu cầu gia nhập cho phạm vi này', 403);
    }
    if (request.status !== 'PENDING') {
      throw new ApiError('Yêu cầu không còn ở trạng thái chờ duyệt', 409);
    }
    const reason = parseBody<{ reason?: string }>(init).reason?.trim();
    if (!reason) throw new ApiError('Vui lòng nhập lý do từ chối', 400);
    request.status = 'REJECTED';
    joinDecisions.set(request.id, {
      approved: false,
      reason,
      decidedAt: new Date().toISOString(),
    });
    return { success: true, message: 'Đã từ chối yêu cầu gia nhập' } as T;
  }

  const cancelMatch = pathname.match(/^\/join-requests\/([^/]+)\/cancel$/);
  if (cancelMatch && method === 'POST') {
    const reqId = cancelMatch[1];
    const req = db.joinRequests.find((r) => r.id === reqId);
    if (!req) throw new ApiError('Không tìm thấy yêu cầu gia nhập', 404);
    if (req.requesterId !== user.id) {
      throw new ApiError('Bạn không có quyền hủy yêu cầu của người khác', 403);
    }
    if (req.status !== 'PENDING') {
      throw new ApiError('Không thể hủy yêu cầu đã được xử lý hoặc đã bị hủy trước đó', 400);
    }
    req.status = 'CANCELLED';
    return { success: true, message: 'Đã hủy yêu cầu xin gia nhập thành công' } as T;
  }

  if (pathname === '/audit-logs' && method === 'GET') {
    const isHead = user.roles.some((r) => r.type === 'CLAN_HEAD' || r.type === 'BRANCH_HEAD');
    const isTech = user.roles.some((r) => r.type === 'TECH_SUPPORT');
    if (!isHead && !isTech) {
      throw new ApiError('Bạn không có quyền tra cứu nhật ký hoạt động', 403);
    }
    const techAllowed = new Set(['ACCOUNT', 'ROLE_ASSIGNMENT', 'SUPPORT_TICKET', 'CLAN', 'SYSTEM']);
    const sampleLogs = [
      {
        id: '77777777-7777-4777-8777-777777777701',
        entityType: 'CLAN',
        entityId: db.clan?.id ?? 'clan-1',
        action: 'INIT_CLAN',
        before: null,
        after: {
          name: db.clan?.name ?? 'Dòng họ Nguyễn Tộc Đặng Giang',
          clanCode: 'CLAN-NGUYEN-DG',
        },
        actorId: 'acc-truong-ho',
        actor: { id: 'acc-truong-ho', accountCode: 'ACC00001' },
        reason: 'Khởi tạo không gian gia phả dòng họ',
        at: '2026-12-10T08:30:00.000Z',
      },
      {
        id: '77777777-7777-4777-8777-777777777702',
        entityType: 'ROLE_ASSIGNMENT',
        entityId: 'role-branch-truong',
        action: 'ASSIGN_ROLE',
        before: null,
        after: { roleType: 'BRANCH_HEAD', branchName: 'Chi Trưởng' },
        actorId: 'acc-truong-ho',
        actor: { id: 'acc-truong-ho', accountCode: 'ACC00001' },
        reason: 'Bổ nhiệm Trưởng Chi Trưởng',
        at: '2026-12-12T09:15:00.000Z',
      },
      {
        id: '77777777-7777-4777-8777-777777777703',
        entityType: 'MEMBER_PROFILE',
        entityId: '33333333-3333-4333-8333-333333333308',
        action: 'UPDATE_PROFILE',
        before: { fullName: 'Nguyễn Gia Bảo', bio: 'Thế hệ trẻ' },
        after: { fullName: 'Nguyễn Gia Bảo', bio: 'Thế hệ trẻ đời 4.' },
        actorId: 'acc-truong-chi',
        actor: { id: 'acc-truong-chi', accountCode: 'ACC00002' },
        reason: 'Cập nhật tiểu sử thành viên',
        at: '2026-12-15T14:20:00.000Z',
      },
    ];
    const entityType = url.searchParams.get('entityType')?.trim().toUpperCase();
    const action = url.searchParams.get('action')?.trim().toUpperCase();
    if (!isHead && isTech) {
      if (url.searchParams.get('branchId')) {
        throw new ApiError('Kỹ thuật viên không có quyền lọc theo chi phái nội bộ', 403);
      }
      if (entityType && !techAllowed.has(entityType)) {
        throw new ApiError(
          'Kỹ thuật viên chỉ được xem nhật ký hệ thống, tài khoản và phân quyền',
          403,
        );
      }
    }
    const filtered = sampleLogs.filter((log) => {
      if (!isHead && isTech && !techAllowed.has(log.entityType)) return false;
      if (entityType && log.entityType !== entityType) return false;
      if (action && log.action !== action) return false;
      return true;
    });
    return paginate(filtered, url) as T;
  }

  const auditDetailMatch = pathname.match(/^\/audit-logs\/([^/]+)$/);
  if (auditDetailMatch && method === 'GET') {
    const res = await mockApi<{ items: Array<{ id: string }> }>('/audit-logs?limit=50', {}, token);
    const found = res.items.find((item) => item.id === auditDetailMatch[1]);
    if (!found) throw new ApiError('Bản ghi nhật ký không tồn tại', 404);
    return found as T;
  }

  if (!user.clanId || !user.profileId || !db.clan) {
    throw new ApiError('Bạn chưa liên kết hồ sơ thành viên trong dòng họ', 403);
  }

  if (pathname === '/clans/current' && method === 'GET') {
    return db.clan as T;
  }

  if (pathname === '/clans/current/stats' && method === 'GET') {
    const clanProfiles = db.profiles.filter((p) => p.clanId === user.clanId);
    let aliveCount = 0;
    let deceasedCount = 0;
    let removedCount = 0;
    let maxGeneration = 0;
    for (const p of clanProfiles) {
      if (p.status === 'ALIVE') aliveCount += 1;
      else if (p.status === 'DECEASED') deceasedCount += 1;
      else if (p.status === 'REMOVED') removedCount += 1;
      if (typeof p.generation === 'number' && p.generation > maxGeneration) {
        maxGeneration = p.generation;
      }
    }
    const profileIds = new Set(clanProfiles.map((p) => p.id));
    const relationshipCount = db.relationships.filter(
      (r) => r.active !== false && profileIds.has(r.fromId) && profileIds.has(r.toId),
    ).length;
    const stats: ClanStats = {
      clanId: user.clanId,
      totalProfiles: clanProfiles.length,
      aliveCount,
      deceasedCount,
      removedCount,
      branchCount: db.branches.filter((b) => b.clanId === user.clanId).length,
      relationshipCount,
      maxGeneration,
    };
    return stats as T;
  }

  if (pathname === '/branches' && method === 'GET') {
    return { items: db.branches.map(toBranchView), nextCursor: null } as T;
  }

  if (pathname === '/branches' && method === 'POST') {
    if (!isClanHeadAccount(user)) {
      throw new ApiError('Chỉ Trưởng họ mới có quyền tạo chi mới', 403);
    }
    const body = parseBody<{ name?: string }>(init);
    const name = (body.name ?? '').trim();
    if (!name) throw new ApiError('Tên chi không được để trống', 400);
    if (db.branches.some((b) => b.name.toLowerCase() === name.toLowerCase())) {
      throw new ApiError(`Chi "${name}" đã tồn tại trong dòng họ`, 409);
    }
    const created = { id: nextUuid(), clanId: user.clanId, name, headAccountId: null };
    db.branches.push(created);
    return toBranchView(created) as T;
  }

  const branchMatch = pathname.match(/^\/branches\/([^/]+)$/);
  if (branchMatch && method === 'PATCH') {
    if (!isClanHeadAccount(user)) {
      throw new ApiError('Chỉ Trưởng họ mới có quyền chỉnh sửa chi', 403);
    }
    const branchId = branchMatch[1];
    const branch = db.branches.find((b) => b.id === branchId);
    if (!branch) throw new ApiError('Không tìm thấy chi trong dòng họ', 404);
    const body = parseBody<{ name?: string; branchHeadProfileId?: string | null }>(init);
    if (body.name !== undefined) {
      const nextName = body.name.trim();
      if (!nextName) throw new ApiError('Tên chi không được để trống', 400);
      if (
        db.branches.some(
          (b) => b.id !== branchId && b.name.toLowerCase() === nextName.toLowerCase(),
        )
      ) {
        throw new ApiError(`Chi "${nextName}" đã tồn tại trong dòng họ`, 409);
      }
      branch.name = nextName;
    }
    if (body.branchHeadProfileId !== undefined) {
      if (body.branchHeadProfileId === null) {
        if (branch.headAccountId) {
          const oldAcc = db.accounts.find((a) => a.id === branch.headAccountId);
          if (oldAcc) {
            oldAcc.roles = oldAcc.roles.filter(
              (r) => !(r.type === 'BRANCH_HEAD' && r.branchId === branchId),
            );
          }
        }
        branch.headAccountId = null;
      } else {
        const target = db.profiles.find((p) => p.id === body.branchHeadProfileId);
        if (!target) throw new ApiError('Không tìm thấy hồ sơ Trưởng chi được chỉ định', 404);
        if (target.status !== 'ALIVE') {
          throw new ApiError('Chỉ có thể chỉ định thành viên đang còn sống làm Trưởng chi', 400);
        }
        if (!target.accountId) {
          throw new ApiError('Hồ sơ được chỉ định Trưởng chi phải đã liên kết tài khoản', 400);
        }
        if (target.branchId && target.branchId !== branchId) {
          throw new ApiError(
            'Thành viên đang thuộc chi khác, không thể chỉ định làm Trưởng chi',
            400,
          );
        }
        if (db.branches.some((b) => b.id !== branchId && b.headAccountId === target.accountId)) {
          throw new ApiError('Thành viên này đang giữ vai trò Trưởng chi ở một chi khác', 400);
        }
        if (branch.headAccountId && branch.headAccountId !== target.accountId) {
          const oldAcc = db.accounts.find((a) => a.id === branch.headAccountId);
          if (oldAcc) {
            oldAcc.roles = oldAcc.roles.filter(
              (r) => !(r.type === 'BRANCH_HEAD' && r.branchId === branchId),
            );
          }
        }
        target.branchId = branchId;
        branch.headAccountId = target.accountId;
        const nextAcc = db.accounts.find((a) => a.id === target.accountId);
        if (
          nextAcc &&
          !nextAcc.roles.some((r) => r.type === 'BRANCH_HEAD' && r.branchId === branchId)
        ) {
          nextAcc.roles.push({ type: 'BRANCH_HEAD', clanId: user.clanId, branchId });
        }
      }
    }
    return toBranchView(branch) as T;
  }

  if (pathname === '/profiles' && method === 'GET') {
    const branchId = url.searchParams.get('branchId');
    const gen = url.searchParams.get('generation');
    const status = url.searchParams.get('status');
    const search = url.searchParams.get('search')?.trim().toLowerCase();
    const unlinkedOnly = url.searchParams.get('unlinkedOnly') === 'true';
    const items = db.profiles.filter((p) => {
      if (branchId && p.branchId !== branchId) return false;
      if (gen && p.generation !== Number(gen)) return false;
      if (status && p.status !== status) return false;
      if (unlinkedOnly && p.accountId !== null) return false;
      if (search && !p.fullName.toLowerCase().includes(search)) return false;
      return true;
    });
    if (!url.searchParams.has('limit') && !url.searchParams.has('cursor')) {
      return { items, nextCursor: null } as T;
    }
    return paginate(items, url) as T;
  }

  if (pathname === '/profiles' && method === 'POST') {
    const body = parseBody<CreateProfilePayload>(init);
    const branchId = body.branchId ?? null;
    if (!canManageBranchAccount(user, branchId)) {
      throw new ApiError('Bạn không có quyền tạo hồ sơ ngoài phạm vi chi được phân công', 403);
    }
    const fullName = (body.fullName ?? '').trim();
    if (!fullName) throw new ApiError('Họ tên không được để trống', 400);
    const status = body.status ?? 'ALIVE';
    if (status === 'ALIVE' && body.deathDate) {
      throw new ApiError('Hồ sơ còn sống không thể có ngày mất', 400);
    }
    const now = new Date().toISOString();
    const created: MemberProfile = {
      id: nextUuid(),
      clanId: user.clanId,
      branchId,
      accountId: null,
      fullName,
      gender: body.gender,
      bio: body.bio?.trim() || null,
      birthDate: body.birthDate ?? null,
      deathDate: body.deathDate ?? null,
      deathCalendar: status === 'DECEASED' ? (body.deathCalendar ?? null) : null,
      status,
      generation: body.generation ?? null,
      createdAt: now,
      updatedAt: now,
    };
    db.profiles.push(created);
    return created as T;
  }

  if (pathname === '/profiles/me/privacy' && (method === 'GET' || method === 'PUT')) {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const existing = db.profileContacts[user.profileId] ?? {
      phone: user.phone ?? null,
      address: null,
      phoneScope: 'BRANCH' as const,
      addressScope: 'BRANCH' as const,
    };
    const extraStore = (db as unknown as Record<string, Record<string, Record<string, string>>>)[
      '__mockPrivacyExtra__'
    ] ??= {};
    const extra = extraStore[user.profileId] ?? {
      emailScope: 'BRANCH',
      hometownScope: 'CLAN',
      birthDateScope: 'CLAN',
      bioScope: 'CLAN',
      avatarScope: 'CLAN',
    };
    if (method === 'PUT') {
      const body = parseBody<{
        phoneScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        addressScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        emailScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        hometownScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        birthDateScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        bioScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
        avatarScope?: 'PRIVATE' | 'BRANCH' | 'CLAN';
      }>(init);
      if (body.phoneScope) existing.phoneScope = body.phoneScope;
      if (body.addressScope) existing.addressScope = body.addressScope;
      if (body.emailScope) extra.emailScope = body.emailScope;
      if (body.hometownScope) extra.hometownScope = body.hometownScope;
      if (body.birthDateScope) extra.birthDateScope = body.birthDateScope;
      if (body.bioScope) extra.bioScope = body.bioScope;
      if (body.avatarScope) extra.avatarScope = body.avatarScope;
      db.profileContacts[user.profileId] = existing;
      extraStore[user.profileId] = extra;
    }
    return {
      profileId: user.profileId,
      phoneScope: existing.phoneScope,
      addressScope: existing.addressScope,
      emailScope: extra.emailScope,
      hometownScope: extra.hometownScope,
      birthDateScope: extra.birthDateScope,
      bioScope: extra.bioScope,
      avatarScope: extra.avatarScope,
      updatedAt: new Date().toISOString(),
    } as T;
  }

  if (pathname === '/profiles/me' && method === 'PATCH') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const target = db.profiles.find((p) => p.id === user.profileId);
    if (!target) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);
    const body = parseBody<{
      expectedVersion?: number;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      hometown?: string | null;
      birthDate?: string | null;
      bio?: string | null;
    }>(init);
    const existing = db.profileContacts[target.id] ?? {
      phone: null,
      address: null,
      phoneScope: 'BRANCH' as const,
      addressScope: 'BRANCH' as const,
    };
    if (body.phone !== undefined) existing.phone = body.phone;
    if (body.address !== undefined) existing.address = body.address;
    db.profileContacts[target.id] = existing;
    if (body.birthDate !== undefined) target.birthDate = body.birthDate;
    if (body.bio !== undefined) target.bio = body.bio;
    const targetWithVersion = target as typeof target & { version?: number };
    targetWithVersion.version = (targetWithVersion.version ?? 1) + 1;
    target.updatedAt = new Date().toISOString();

    const clanProfiles = db.profiles.filter((p) => p.clanId === user.clanId);
    const clanProfileIds = new Set(clanProfiles.map((p) => p.id));
    const clanBranches = db.branches
      .filter((b) => b.clanId === user.clanId)
      .map((b) => ({ id: b.id, name: b.name }));
    const clanRelationships = db.relationships.filter(
      (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
    );
    return buildProfileDetailView({
      target,
      viewerProfileId: user.profileId,
      viewerBranchId: target.branchId ?? null,
      viewerIsClanHead: user.roles.some((r) => r.type === 'CLAN_HEAD'),
      relationships: clanRelationships,
      allProfiles: clanProfiles,
      branches: clanBranches,
      contact: existing,
    }) as T;
  }

  const profileDetailMatch = pathname.match(/^\/profiles\/([^/]+)\/detail$/);
  if (profileDetailMatch && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ gia phả để xem chi tiết', 403);
    }
    const targetId = decodeURIComponent(profileDetailMatch[1]);
    const clanProfiles = db.profiles.filter((p) => p.clanId === user.clanId);
    const clanProfileIds = new Set(clanProfiles.map((p) => p.id));
    const target = clanProfiles.find((p) => p.id === targetId);
    if (!target) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);

    const viewerProfile = clanProfiles.find((p) => p.id === user.profileId) ?? null;
    const clanBranches = db.branches
      .filter((b) => b.clanId === user.clanId)
      .map((b) => ({ id: b.id, name: b.name }));
    const clanRelationships = db.relationships.filter(
      (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
    );
    return buildProfileDetailView({
      target,
      viewerProfileId: user.profileId,
      viewerBranchId: viewerProfile?.branchId ?? null,
      relationships: clanRelationships,
      allProfiles: clanProfiles,
      branches: clanBranches,
      contact: db.profileContacts[target.id] ?? null,
    }) as T;
  }

  const profileMatch = pathname.match(/^\/profiles\/([^/]+)$/);
  if (profileMatch && method === 'GET') {
    const found = db.profiles.find((p) => p.id === profileMatch[1]);
    if (!found) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);
    return found as T;
  }

  if (profileMatch && method === 'PATCH') {
    const found = db.profiles.find((p) => p.id === profileMatch[1]);
    if (!found) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);
    if (!canManageBranchAccount(user, found.branchId)) {
      throw new ApiError('Bạn không có quyền chỉnh sửa hồ sơ ngoài chi mình', 403);
    }
    if (found.status === 'REMOVED') {
      throw new ApiError('Không thể chỉnh sửa hồ sơ đã bị xóa mềm', 400);
    }
    const body = parseBody<UpdateProfilePayload>(init);
    if (body.expectedUpdatedAt !== found.updatedAt) {
      throw new ApiError('Hồ sơ đã được người khác cập nhật, vui lòng tải lại trước khi lưu', 409);
    }
    if (body.branchId !== undefined && body.branchId !== found.branchId) {
      if (!canManageBranchAccount(user, body.branchId)) {
        throw new ApiError('Bạn không có quyền chuyển hồ sơ sang chi khác', 403);
      }
      found.branchId = body.branchId;
    }
    if (body.fullName !== undefined) found.fullName = body.fullName.trim();
    if (body.gender !== undefined) found.gender = body.gender;
    if (body.birthDate !== undefined) found.birthDate = body.birthDate;
    if (body.deathDate !== undefined) found.deathDate = body.deathDate;
    const nextStatus = body.status ?? found.status;
    if (nextStatus === 'ALIVE' && found.deathDate && body.deathDate === undefined) {
      found.deathDate = null;
    }
    if (nextStatus === 'ALIVE' && found.deathDate) {
      throw new ApiError('Hồ sơ còn sống không thể có ngày mất', 400);
    }
    if (
      found.birthDate &&
      found.deathDate &&
      isDeathBeforeBirth(
        found.birthDate,
        found.deathDate,
        body.deathCalendar ?? found.deathCalendar,
      )
    ) {
      throw new ApiError('Ngày mất không được nhỏ hơn ngày sinh', 400);
    }
    if (
      nextStatus === 'DECEASED' &&
      found.accountId &&
      db.accounts.some(
        (a) => a.id === found.accountId && a.roles.some((r) => r.type === 'CLAN_HEAD'),
      )
    ) {
      throw new ApiError(
        'Không thể chuyển hồ sơ Trưởng họ đang đương nhiệm sang trạng thái Đã mất trước khi chuyển giao vai trò',
        400,
      );
    }

    const prevBranchId = found.branchId;
    if (body.branchId !== undefined) found.branchId = body.branchId;
    const branchChanged = body.branchId !== undefined && body.branchId !== prevBranchId;
    if (found.accountId && (nextStatus === 'DECEASED' || branchChanged)) {
      const targetAcc = db.accounts.find((a) => a.id === found.accountId);
      for (const b of db.branches) {
        if (
          b.headAccountId === found.accountId &&
          (nextStatus === 'DECEASED' || b.id === prevBranchId)
        ) {
          b.headAccountId = null;
        }
      }
      if (targetAcc) {
        targetAcc.roles = targetAcc.roles.filter(
          (r) =>
            !(
              r.type === 'BRANCH_HEAD' &&
              (nextStatus === 'DECEASED' || r.branchId === prevBranchId)
            ),
        );
      }
    }

    found.status = nextStatus;
    if (body.generation !== undefined) found.generation = body.generation;
    if (body.bio !== undefined) found.bio = body.bio?.trim() || null;
    found.deathCalendar =
      nextStatus === 'ALIVE'
        ? null
        : body.deathCalendar !== undefined
          ? body.deathCalendar
          : found.deathCalendar;
    found.updatedAt = new Date(Date.now() + ++idCounter).toISOString();
    return { ...found } as T;
  }

  if (profileMatch && method === 'DELETE') {
    const found = db.profiles.find((p) => p.id === profileMatch[1]);
    if (!found) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);
    if (!canManageBranchAccount(user, found.branchId)) {
      throw new ApiError('Bạn không có quyền xóa hồ sơ ngoài chi mình', 403);
    }
    if (found.status === 'REMOVED') {
      throw new ApiError('Hồ sơ đã được xóa mềm trước đó', 400);
    }
    if (
      found.accountId &&
      db.accounts.some(
        (a) => a.id === found.accountId && a.roles.some((r) => r.type === 'CLAN_HEAD'),
      )
    ) {
      throw new ApiError('Không thể xóa mềm hồ sơ của Trưởng họ đang đương nhiệm', 400);
    }
    const expected = url.searchParams.get('expectedUpdatedAt');
    if (expected && expected !== found.updatedAt) {
      throw new ApiError('Hồ sơ đã được cập nhật bởi thao tác khác, vui lòng tải lại', 409);
    }
    if (found.accountId) {
      for (const b of db.branches) {
        if (b.headAccountId === found.accountId) b.headAccountId = null;
      }
      const targetAcc = db.accounts.find((a) => a.id === found.accountId);
      if (targetAcc) {
        targetAcc.roles = targetAcc.roles.filter((r) => r.type !== 'BRANCH_HEAD');
      }
    }
    found.status = 'REMOVED';
    found.updatedAt = new Date(Date.now() + ++idCounter).toISOString();
    return { ...found } as T;
  }

  if (pathname === '/relationships' && method === 'GET') {
    const profileId = url.searchParams.get('profileId');
    const items = db.relationships.filter(
      (r) => r.active && (!profileId || r.fromId === profileId || r.toId === profileId),
    );
    return items as T;
  }

  if (pathname === '/relationships' && method === 'POST') {
    const body = parseBody<CreateRelationshipPayload>(init);
    if (body.fromId === body.toId) {
      throw new ApiError('Không thể tạo quan hệ với chính mình', 400);
    }
    const fromP = db.profiles.find((p) => p.id === body.fromId);
    const toP = db.profiles.find((p) => p.id === body.toId);
    if (!fromP || !toP) {
      throw new ApiError('Hồ sơ không tồn tại trong dòng họ', 400);
    }
    if (fromP.status === 'REMOVED' || toP.status === 'REMOVED') {
      throw new ApiError('Không thể tạo quan hệ với hồ sơ đã bị xóa mềm', 400);
    }
    if (
      !canManageBranchAccount(user, fromP.branchId) ||
      !canManageBranchAccount(user, toP.branchId)
    ) {
      throw new ApiError('Bạn chỉ được thêm quan hệ trong phạm vi chi mình quản lý', 403);
    }
    if (body.type === 'PARENT_CHILD') {
      if (
        db.relationships.some(
          (r) => r.type === 'PARENT_CHILD' && r.fromId === body.fromId && r.toId === body.toId,
        )
      ) {
        throw new ApiError('Quan hệ cha/mẹ - con này đã tồn tại', 409);
      }
      if (
        db.relationships.some(
          (r) =>
            r.active &&
            r.type === 'SPOUSE' &&
            ((r.fromId === body.fromId && r.toId === body.toId) ||
              (r.fromId === body.toId && r.toId === body.fromId)),
        )
      ) {
        throw new ApiError(
          'Hai hồ sơ đang có quan hệ vợ/chồng, không thể tạo quan hệ cha/mẹ - con',
          400,
        );
      }
      if (
        db.relationships.some(
          (r) =>
            r.active &&
            r.type === 'PARENT_CHILD' &&
            r.fromId === body.toId &&
            r.toId === body.fromId,
        ) ||
        isAncestor(body.toId, body.fromId)
      ) {
        throw new ApiError('Quan hệ tạo vòng lặp tổ tiên', 400);
      }
      if (fromP.generation !== null && toP.generation === null) {
        toP.generation = fromP.generation + 1;
      }
    } else {
      if (
        db.relationships.some(
          (r) =>
            r.type === 'SPOUSE' &&
            ((r.fromId === body.fromId && r.toId === body.toId) ||
              (r.fromId === body.toId && r.toId === body.fromId)),
        )
      ) {
        throw new ApiError('Quan hệ vợ/chồng này đã tồn tại', 409);
      }
      if (
        db.relationships.some(
          (r) =>
            r.active &&
            r.type === 'PARENT_CHILD' &&
            ((r.fromId === body.fromId && r.toId === body.toId) ||
              (r.fromId === body.toId && r.toId === body.fromId)),
        ) ||
        isAncestor(body.fromId, body.toId) ||
        isAncestor(body.toId, body.fromId)
      ) {
        throw new ApiError(
          'Không thể tạo quan hệ vợ/chồng giữa hai người có quan hệ huyết thống trực hệ',
          400,
        );
      }
      if (fromP.generation !== null && toP.generation === null) {
        toP.generation = fromP.generation;
      } else if (toP.generation !== null && fromP.generation === null) {
        fromP.generation = toP.generation;
      }
    }
    const created = applyCreateRelationshipMock(user.clanId, {
      type: body.type,
      fromId: body.fromId,
      toId: body.toId,
      startDate: body.startDate,
    });
    return created as T;
  }

  if (pathname === '/relationships/place' && method === 'POST') {
    const body = parseBody<PlaceProfilePayload>(init);
    const reason = body.reason?.trim() ?? '';
    if (!reason) {
      throw new ApiError('Vui lòng nhập lý do nối hồ sơ vào cây gia phả', 400);
    }
    if (!body.relation || !VALID_PLACEMENT_RELATIONS.has(body.relation)) {
      throw new ApiError('Quan hệ phải là CHILD_OF, PARENT_OF hoặc SPOUSE_OF', 400);
    }
    if (!body.profileId || !body.relativeProfileId) {
      throw new ApiError('Vui lòng chọn đầy đủ hồ sơ cần nối và hồ sơ người thân', 400);
    }
    if (body.profileId === body.relativeProfileId) {
      throw new ApiError('Không thể nối quan hệ với chính hồ sơ này', 400);
    }
    const targetProfile = db.profiles.find((p) => p.id === body.profileId);
    const relativeProfile = db.profiles.find((p) => p.id === body.relativeProfileId);
    if (!targetProfile || !relativeProfile) {
      throw new ApiError('Không tìm thấy hồ sơ thành viên được chọn', 404);
    }
    if (targetProfile.clanId !== user.clanId || relativeProfile.clanId !== user.clanId) {
      throw new ApiError('Hai hồ sơ phải thuộc cùng một dòng họ', 400);
    }
    if (targetProfile.status === 'REMOVED' || relativeProfile.status === 'REMOVED') {
      throw new ApiError('Không thể nối quan hệ cho hồ sơ đã xóa mềm', 400);
    }
    if (
      !canManageBranchAccount(user, targetProfile.branchId) ||
      !canManageBranchAccount(user, relativeProfile.branchId)
    ) {
      throw new ApiError('Bạn không có quyền quản lý cả hai hồ sơ được chọn', 403);
    }

    const clanRootId = resolveClanRootIdMock(user.clanId);
    const connectedIds = getConnectedProfileIdsMock(user.clanId, clanRootId);
    if (connectedIds.has(targetProfile.id)) {
      throw new ApiError('Hồ sơ này đã có vị trí trên cây gia phả', 409);
    }
    if (!connectedIds.has(relativeProfile.id)) {
      throw new ApiError(
        'Người thân được chọn chưa có vị trí trên cây. Vui lòng chọn người đã có trên cây gia phả.',
        400,
      );
    }

    const edge = mapPlacementRelationToEdgeMock(
      targetProfile.id,
      body.relation,
      relativeProfile.id,
    );
    assertValidRelationshipEdgeMock(edge.type, edge.fromId, edge.toId);

    const hasOtherApprover =
      !(body.relation === 'PARENT_OF' && relativeProfile.id === clanRootId) &&
      targetProfile.branchId !== null &&
      targetProfile.branchId === relativeProfile.branchId &&
      db.accounts.some(
        (acc) =>
          acc.id !== user.id &&
          acc.status === 'ACTIVE' &&
          acc.roles.some(
            (r) =>
              r.type === 'BRANCH_HEAD' &&
              r.clanId === user.clanId &&
              r.branchId === targetProfile.branchId,
          ),
      );

    if (isClanHeadAccount(user) && !hasOtherApprover) {
      const computedGen = computeExpectedGeneration(body.relation, relativeProfile.generation);
      const activeCount = db.relationships.filter(
        (r) => r.active && (r.fromId === targetProfile.id || r.toId === targetProfile.id),
      ).length;
      if (computedGen !== null && (activeCount === 0 || targetProfile.generation === null)) {
        targetProfile.generation = computedGen;
      }
      const relationship = applyCreateRelationshipMock(user.clanId, edge);
      const finalClanRootId = resolveClanRootIdMock(user.clanId);
      const connectedAfter = getConnectedProfileIdsMock(user.clanId, finalClanRootId);
      const placed = connectedAfter.has(targetProfile.id);
      return { mode: 'DIRECT', relationship, placed } as T;
    }

    const reqHolder = db as unknown as Record<string, Array<Record<string, unknown>>>;
    const updateReqStoreKey = '__mockProfileUpdateRequests__';
    if (!reqHolder[updateReqStoreKey]) {
      reqHolder[updateReqStoreKey] = [];
    }
    const requestId = nextUuid();
    reqHolder[updateReqStoreKey].unshift({
      id: requestId,
      clanId: user.clanId,
      branchId:
        targetProfile.branchId !== null && targetProfile.branchId === relativeProfile.branchId
          ? targetProfile.branchId
          : null,
      requesterId: user.id,
      type: 'ADD_RELATIVE',
      subjectId: targetProfile.id,
      before: null,
      proposed: {
        operation: 'CREATE_RELATIONSHIP',
        relationship: edge,
      },
      reason,
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      decision: null,
      messages: [],
    });
    return { mode: 'REQUEST', requestId } as T;
  }

  if (pathname === '/tree/unplaced' && method === 'GET') {
    const isTech = user.roles.some((r) => r.type === 'TECH_SUPPORT');
    const isHead = isClanHeadAccount(user);
    const managedBranchIds = user.roles
      .filter((r) => r.type === 'BRANCH_HEAD' && r.branchId)
      .map((r) => r.branchId as string);
    if (isTech || (!isHead && managedBranchIds.length === 0)) {
      throw new ApiError(
        'Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem danh sách chờ xếp vị trí',
        403,
      );
    }
    const clanRootId = resolveClanRootIdMock(user.clanId);
    const connectedIds = getConnectedProfileIdsMock(user.clanId, clanRootId);
    const branchNameById = new Map(db.branches.map((b) => [b.id, b.name]));
    const unplaced: UnplacedProfileItem[] = db.profiles
      .filter((p) => {
        if (p.clanId !== user.clanId) return false;
        if (p.status === 'REMOVED') return false;
        if (connectedIds.has(p.id)) return false;
        if (!isHead) {
          return Boolean(p.branchId && managedBranchIds.includes(p.branchId));
        }
        return true;
      })
      .map((p) => ({
        id: p.id,
        fullName: p.fullName,
        gender: p.gender ?? 'OTHER',
        generation: p.generation,
        branchId: p.branchId,
        branchName: p.branchId ? (branchNameById.get(p.branchId) ?? null) : null,
        hasAccount: Boolean(p.accountId),
      }));
    return paginate(unplaced, url) as T;
  }

  if (pathname === '/tree' && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ gia phả để xem cây', 403);
    }
    const rootId = url.searchParams.get('rootId') ?? undefined;
    const depthRaw = Number(url.searchParams.get('depth') ?? '2');
    const depth = Number.isFinite(depthRaw) && depthRaw >= 1 ? Math.min(depthRaw, 10) : 2;
    const clanProfiles = db.profiles.filter((p) => p.clanId === user.clanId);
    const clanProfileIds = new Set(clanProfiles.map((p) => p.id));
    const clanRelationships = db.relationships.filter(
      (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
    );
    const clanBranches = db.branches.filter((b) => b.clanId === user.clanId);
    const fixedRootId = resolveClanRootIdMock(user.clanId);
    const index = buildClanTreeIndex(
      clanProfiles,
      clanRelationships,
      clanBranches,
      user.clanId,
      fixedRootId,
    );
    const sliced = sliceTreeRootFromIndex(index, rootId, depth);
    const connectedIds = getConnectedProfileIdsMock(user.clanId, fixedRootId);
    const unconnectedCount = clanProfiles.filter(
      (p) => p.status !== 'REMOVED' && !connectedIds.has(p.id),
    ).length;
    const viewerPlacement = connectedIds.has(user.profileId) ? 'PLACED' : 'WAITING';
    return {
      ...sliced,
      rootId: sliced.root?.id ?? fixedRootId,
      connectedProfiles: connectedIds.size,
      unconnectedCount,
      viewerPlacement,
    } as T;
  }

  const treeChildrenMatch = pathname.match(/^\/tree\/([^/]+)\/children$/);
  if (treeChildrenMatch && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ gia phả để xem cây', 403);
    }
    const familyId = decodeURIComponent(treeChildrenMatch[1]);
    const clanProfiles = db.profiles.filter((p) => p.clanId === user.clanId);
    const clanProfileIds = new Set(clanProfiles.map((p) => p.id));
    const clanRelationships = db.relationships.filter(
      (r) => clanProfileIds.has(r.fromId) && clanProfileIds.has(r.toId),
    );
    const clanBranches = db.branches.filter((b) => b.clanId === user.clanId);
    const fixedRootId = resolveClanRootIdMock(user.clanId);
    const index = buildClanTreeIndex(
      clanProfiles,
      clanRelationships,
      clanBranches,
      user.clanId,
      fixedRootId,
    );
    if (!index.unitsById[familyId]) {
      throw new ApiError('Không tìm thấy hộ gia đình', 404);
    }
    return {
      familyId,
      children: index.childrenByFamilyId[familyId] ?? [],
    } as T;
  }

  // ───────── FEED / POSTS / COMMENTS / REACTIONS (B3-04, B3-05, F2-04) ─────────
  type MockFeedComment = {
    id: string;
    postId: string;
    parentCommentId?: string | null;
    depth?: number;
    status?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
    authorId: string;
    authorName: string;
    content: string;
    createdAt: string;
    reactions?: Record<string, 'LOVE' | 'LIKE' | 'CARE' | 'JOY'>;
  };
  type MockFeedPost = {
    id: string;
    clanId: string;
    branchId: string | null;
    branchName: string | null;
    scope: 'TOAN_HO' | 'TRONG_CHI';
    category: string;
    authorId: string;
    authorName: string;
    content: string;
    pinned: boolean;
    official: boolean;
    status: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
    createdAt: string;
    reactions: Record<string, 'LOVE' | 'LIKE' | 'CARE' | 'JOY'>;
    comments: MockFeedComment[];
    media?: FeedPostMediaItem[];
    images?: string[];
  };

  const feedStoreKey = '__mockFeedPosts__';
  const holder = db as unknown as Record<string, MockFeedPost[]>;
  if (!holder[feedStoreKey]) {
    const firstBranch = db.branches[0];
    const clanId = db.clan?.id ?? 'clan-demo';
    holder[feedStoreKey] = [
      {
        id: 'mock-post-1',
        clanId,
        branchId: null,
        branchName: null,
        scope: 'TOAN_HO',
        category: 'KY_NIEM',
        authorId: db.accounts[0]?.id ?? 'acc-1',
        authorName: 'Ban Quản trị Dòng họ',
        content:
          'Cả nhà còn nhớ chuyến đi Hạ Long mùa hè vừa rồi không? Bố tìm lại được tấm ảnh chụp từ trên cao, gửi lên bảng tin gia đình để mọi người cùng lưu giữ kỷ niệm nhé!',
        pinned: true,
        official: false,
        status: 'PUBLISHED',
        createdAt: new Date(Date.now() - 35 * 60_000).toISOString(),
        reactions: { 'acc-2': 'LOVE', 'acc-3': 'JOY' },
        comments: [
          {
            id: 'mock-comment-1',
            postId: 'mock-post-1',
            parentCommentId: null,
            depth: 0,
            status: 'PUBLISHED',
            authorId: db.accounts[2]?.id ?? 'acc-3',
            authorName: 'Nguyễn Minh Quân',
            content: 'Nhớ hôm cả nhà dậy từ 5 giờ sáng để lên thuyền, ảnh đẹp quá bác ơi!',
            createdAt: new Date(Date.now() - 20 * 60_000).toISOString(),
            reactions: { 'acc-truong-ho': 'LOVE' },
          },
          {
            id: 'mock-comment-1-reply-1',
            postId: 'mock-post-1',
            parentCommentId: 'mock-comment-1',
            depth: 1,
            status: 'PUBLISHED',
            authorId: db.accounts[0]?.id ?? 'acc-1',
            authorName: 'Nguyễn Phúc Hải',
            content: 'Năm sau cả họ tổ chức thêm chuyến nữa để các cháu nhỏ cùng đi nhé!',
            createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
            reactions: { 'acc-thanh-vien': 'JOY' },
          },
        ],
        images: ['/family/bay.webp'],
      },
      {
        id: 'mock-post-2',
        clanId,
        branchId: firstBranch?.id ?? null,
        branchName: firstBranch?.name ?? 'Chi Trưởng',
        scope: firstBranch ? 'TRONG_CHI' : 'TOAN_HO',
        category: 'SU_KIEN',
        authorId: db.accounts[1]?.id ?? 'acc-2',
        authorName: 'Đại diện Chi Trưởng',
        content:
          'Lần đầu mấy anh em Chi Trưởng tự dựng lều dã ngoại. Nhắc lịch họp mặt cuối năm tại nhà thờ họ để các gia đình chuẩn bị chụp ảnh lưu niệm theo từng thế hệ.',
        pinned: false,
        official: false,
        status: 'PUBLISHED',
        createdAt: new Date(Date.now() - 190 * 60_000).toISOString(),
        reactions: { 'acc-1': 'LIKE', 'acc-3': 'LOVE' },
        comments: [],
        images: ['/family/camp.webp'],
      },
    ];
  }
  const feedPosts = holder[feedStoreKey];

  const resolveMockAuthorInfo = (authorId: string) => {
    const account = db.accounts.find((a) => a.id === authorId);
    const profile = account?.profileId
      ? db.profiles.find((pr) => pr.id === account.profileId)
      : null;
    if (profile?.status === 'REMOVED') {
      return { profile: null, isAnonymous: true, avatarUrl: null };
    }
    return {
      profile: profile ?? null,
      isAnonymous: false,
      avatarUrl: account?.avatarUrl ?? account?.portraitUrl ?? null,
    };
  };

  const summarizeFeedPost = (p: MockFeedPost) => {
    const reactionCounts: Record<string, number> = {};
    for (const kind of Object.values(p.reactions)) {
      reactionCounts[kind] = (reactionCounts[kind] ?? 0) + 1;
    }
    const authorInfo = resolveMockAuthorInfo(p.authorId);
    const safeAuthorName = authorInfo.isAnonymous ? 'Khuyết danh' : p.authorName;
    return {
      id: p.id,
      clanId: p.clanId,
      branchId: p.branchId,
      branchName: p.branchName,
      scope: p.scope,
      category: p.category,
      authorId: p.authorId,
      authorName: safeAuthorName,
      author: {
        id: p.authorId,
        profileId: authorInfo.profile?.id ?? null,
        displayName: safeAuthorName,
        isAnonymous: authorInfo.isAnonymous,
        branchId: authorInfo.profile?.branchId ?? null,
        generation: authorInfo.profile?.generation ?? null,
        avatarUrl: authorInfo.avatarUrl,
      },
      content: p.content,
      pinned: p.pinned,
      official: p.official,
      createdAt: p.createdAt,
      reactionCount: Object.keys(p.reactions).length,
      reactionCounts,
      myReaction: p.reactions[user.id] ?? null,
      commentCount: p.comments.length,
      media: p.media ?? [],
      mediaCount: (p.media ?? []).length,
      images: p.images ?? [],
    };
  };

  const getAllowedFeedBranchIds = () => {
    const myProfile = db.profiles.find((p) => p.id === user.profileId);
    const managed = user.roles
      .filter((r) => r.type === 'BRANCH_HEAD' && r.branchId)
      .map((r) => r.branchId!);
    return new Set([...(myProfile?.branchId ? [myProfile.branchId] : []), ...managed]);
  };
  const isFeedClanHead = user.roles.some((r) => r.type === 'CLAN_HEAD');

  if (pathname === '/posts' && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên để xem bảng tin', 403);
    }
    const scope = url.searchParams.get('scope');
    const cursor = url.searchParams.get('cursor');
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') ?? '20') || 20));
    const allowedBranches = getAllowedFeedBranchIds();

    const visible = feedPosts
      .filter((p) => p.clanId === user.clanId && p.status === 'PUBLISHED')
      .filter((p) => {
        if (!isFeedClanHead && p.branchId && !allowedBranches.has(p.branchId)) return false;
        if (scope === 'TOAN_HO') return p.branchId === null;
        if (scope === 'TRONG_CHI') return p.branchId !== null;
        return true;
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.createdAt.localeCompare(a.createdAt);
      });

    let startIndex = 0;
    if (cursor) {
      const idx = visible.findIndex((p) => p.id === cursor);
      startIndex = idx >= 0 ? idx + 1 : visible.length;
    }
    const page = visible.slice(startIndex, startIndex + limit);
    const nextCursor =
      startIndex + limit < visible.length ? (page[page.length - 1]?.id ?? null) : null;
    return { items: page.map(summarizeFeedPost), nextCursor } as T;
  }

  if (pathname === '/posts' && method === 'POST') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên để đăng bài', 403);
    }
    const body = parseBody<{
      content?: string;
      scope?: 'TOAN_HO' | 'TRONG_CHI';
      branchId?: string;
      category?: string;
      mediaItems?: Array<{ mediaId: string; caption?: string | null; sortOrder?: number }>;
    }>(init);
    const content = body.content?.trim() ?? '';
    if (!content) throw new ApiError('Nội dung bài viết không được để trống', 400);

    const rawMedia = body.mediaItems ?? [];
    if (rawMedia.length > 10) {
      throw new ApiError('Mỗi bài viết tối đa 10 tệp đính kèm', 400);
    }
    const postId = nextUuid();
    let videoCount = 0;
    const seenIds = new Set<string>();
    const media: FeedPostMediaItem[] = rawMedia.map((item, idx) => {
      if (!item.mediaId || seenIds.has(item.mediaId)) {
        throw new ApiError('Danh sách tệp đính kèm không được chứa mediaId trùng lặp', 400);
      }
      seenIds.add(item.mediaId);
      const meta = getMockMediaMeta(item.mediaId);
      const fallbackUrl = meta?.url ?? getMockMediaUrl(item.mediaId);
      if (!fallbackUrl) {
        throw new ApiError('Không tìm thấy tệp media đính kèm', 404);
      }
      const kind = meta?.kind ?? 'IMAGE';
      if (kind === 'DOCUMENT') {
        throw new ApiError('Bài viết chỉ hỗ trợ đính kèm ảnh hoặc video', 400);
      }
      if (kind === 'VIDEO') {
        videoCount++;
        if (videoCount > 1) {
          throw new ApiError('Mỗi bài viết chỉ hỗ trợ tối đa 1 video', 400);
        }
      }
      return {
        id: nextUuid(),
        postId,
        mediaAssetId: item.mediaId,
        kind,
        fileName: meta?.fileName ?? 'media',
        mimeType: meta?.mimeType ?? (kind === 'VIDEO' ? 'video/mp4' : 'image/jpeg'),
        sizeBytes: meta?.sizeBytes ?? 0,
        width: null,
        height: null,
        durationSec: meta?.durationSec ?? null,
        sortOrder: item.sortOrder ?? idx,
        caption: item.caption?.trim() ? item.caption.trim() : null,
        url: fallbackUrl,
        thumbnailUrl: kind === 'VIDEO' ? null : fallbackUrl,
        expiresInSeconds: 1800,
        createdAt: new Date().toISOString(),
      };
    });

    const scope = body.scope ?? 'TOAN_HO';
    const myProfile = db.profiles.find((p) => p.id === user.profileId);
    const allowedBranches = getAllowedFeedBranchIds();
    let targetBranchId: string | null = null;
    let targetBranchName: string | null = null;

    if (scope === 'TRONG_CHI') {
      targetBranchId =
        body.branchId ?? myProfile?.branchId ?? Array.from(allowedBranches)[0] ?? null;
      if (!targetBranchId) {
        throw new ApiError('Bạn chưa thuộc chi phái nào để đăng bài phạm vi Trong chi', 400);
      }
      if (!isFeedClanHead && !allowedBranches.has(targetBranchId)) {
        throw new ApiError('Bạn không có quyền đăng bài vào chi phái khác', 403);
      }
      targetBranchName = db.branches.find((b) => b.id === targetBranchId)?.name ?? null;
    }

    const created: MockFeedPost = {
      id: postId,
      clanId: user.clanId,
      branchId: targetBranchId,
      branchName: targetBranchName,
      scope,
      category: body.category?.trim() || 'CHUNG',
      authorId: user.id,
      authorName: myProfile?.fullName ?? user.phone ?? user.accountCode ?? 'Thành viên',
      content,
      pinned: false,
      official: false,
      status: 'PUBLISHED',
      createdAt: new Date().toISOString(),
      reactions: {},
      comments: [],
      media,
      images: [],
    };
    feedPosts.unshift(created);
    return summarizeFeedPost(created) as T;
  }

  const postCommentsMatch = pathname.match(/^\/posts\/([^/]+)\/comments$/);
  if (postCommentsMatch) {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const postId = decodeURIComponent(postCommentsMatch[1]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    const allowedBranches = getAllowedFeedBranchIds();
    if (!isFeedClanHead && target.branchId && !allowedBranches.has(target.branchId)) {
      throw new ApiError('Bạn không có quyền xem hoặc tương tác với bài viết của chi khác', 403);
    }
    if (target.status !== 'PUBLISHED') {
      throw new ApiError('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác', 400);
    }
    const mapMockComment = (c: MockFeedComment) => {
      const authorInfo = resolveMockAuthorInfo(c.authorId);
      const reactionsMap = c.reactions ?? {};
      const reactionCounts: Record<string, number> = {};
      for (const k of Object.values(reactionsMap)) {
        reactionCounts[k] = (reactionCounts[k] ?? 0) + 1;
      }
      const replyCount = target.comments.filter((child) => child.parentCommentId === c.id).length;
      return {
        id: c.id,
        postId: c.postId,
        parentCommentId: c.parentCommentId ?? null,
        depth: c.depth ?? 0,
        status: c.status ?? 'PUBLISHED',
        isDeleted: c.status === 'DELETED',
        authorId: c.authorId,
        authorName: authorInfo.isAnonymous ? 'Khuyết danh' : c.authorName,
        authorAvatarUrl: authorInfo.avatarUrl,
        content: c.content,
        createdAt: c.createdAt,
        replyCount,
        reactionCount: Object.keys(reactionsMap).length,
        reactionCounts,
        myReaction: reactionsMap[user.id] ?? null,
      };
    };

    if (method === 'GET') {
      const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 20), 1), 50);
      const cursor = url.searchParams.get('cursor');
      const parentCommentId = url.searchParams.get('parentCommentId');
      const filtered = target.comments.filter((c) =>
        parentCommentId ? c.parentCommentId === parentCommentId : !c.parentCommentId,
      );
      let startIdx = 0;
      if (cursor) {
        const foundIdx = filtered.findIndex((c) => c.id === cursor);
        startIdx = foundIdx >= 0 ? foundIdx + 1 : filtered.length;
      }
      const sliced = filtered.slice(startIdx, startIdx + limit + 1);
      const hasMore = sliced.length > limit;
      const items = (hasMore ? sliced.slice(0, limit) : sliced).map(mapMockComment);
      const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;
      return { items, nextCursor } as T;
    }
    if (method === 'POST') {
      const body = parseBody<{ content?: string; parentCommentId?: string }>(init);
      const content = body.content?.trim() ?? '';
      if (!content) throw new ApiError('Nội dung bình luận không được để trống', 400);
      let depth = 0;
      const parentId = body.parentCommentId ?? null;
      if (parentId) {
        const parent = target.comments.find((c) => c.id === parentId);
        if (!parent) throw new ApiError('Không tìm thấy bình luận cha', 404);
        if (parent.status === 'DELETED' || parent.status === 'HIDDEN') {
          throw new ApiError('Không thể trả lời bình luận đã ẩn hoặc đã xóa', 400);
        }
        depth = (parent.depth ?? 0) + 1;
        if (depth > 2) {
          throw new ApiError('Chỉ hỗ trợ tối đa 2 cấp trả lời bình luận', 400);
        }
      }
      const myProfile = db.profiles.find((p) => p.id === user.profileId);
      const created: MockFeedComment = {
        id: nextUuid(),
        postId,
        parentCommentId: parentId,
        depth,
        status: 'PUBLISHED',
        authorId: user.id,
        authorName: myProfile?.fullName ?? user.phone ?? user.accountCode ?? 'Thành viên',
        content,
        createdAt: new Date().toISOString(),
        reactions: {},
      };
      target.comments.push(created);
      return mapMockComment(created) as T;
    }
  }

  const commentReactionMatch = pathname.match(/^\/posts\/([^/]+)\/comments\/([^/]+)\/reaction$/);
  if (commentReactionMatch && method === 'PUT') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const postId = decodeURIComponent(commentReactionMatch[1]);
    const commentId = decodeURIComponent(commentReactionMatch[2]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    if (target.status !== 'PUBLISHED') {
      throw new ApiError('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác', 400);
    }
    const comment = target.comments.find((c) => c.id === commentId);
    if (!comment) throw new ApiError('Không tìm thấy bình luận', 404);
    const body = parseBody<{ kind?: 'LOVE' | 'LIKE' | 'CARE' | 'JOY' | null }>(init);
    const kind = body.kind ?? null;
    if (!comment.reactions) comment.reactions = {};
    if (!kind || comment.reactions[user.id] === kind) {
      delete comment.reactions[user.id];
    } else {
      comment.reactions[user.id] = kind;
    }
    const reactionCounts: Record<string, number> = {};
    for (const k of Object.values(comment.reactions)) {
      reactionCounts[k] = (reactionCounts[k] ?? 0) + 1;
    }
    return {
      postId,
      commentId,
      myReaction: comment.reactions[user.id] ?? null,
      reactionCount: Object.keys(comment.reactions).length,
      reactionCounts,
    } as T;
  }

  const postReactionMatch = pathname.match(/^\/posts\/([^/]+)\/reaction$/);
  if (postReactionMatch && method === 'PUT') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const postId = decodeURIComponent(postReactionMatch[1]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    if (target.status !== 'PUBLISHED') {
      throw new ApiError('Bài viết đã bị ẩn hoặc đã xóa, không thể tương tác', 400);
    }
    const allowedBranches = getAllowedFeedBranchIds();
    if (!isFeedClanHead && target.branchId && !allowedBranches.has(target.branchId)) {
      throw new ApiError('Bạn không có quyền tương tác với bài viết của chi khác', 403);
    }
    const body = parseBody<{ kind?: 'LOVE' | 'LIKE' | 'CARE' | 'JOY' | null }>(init);
    const kind = body.kind ?? null;
    if (!kind || target.reactions[user.id] === kind) {
      delete target.reactions[user.id];
    } else {
      target.reactions[user.id] = kind;
    }
    const summary = summarizeFeedPost(target);
    return {
      postId,
      myReaction: summary.myReaction,
      reactionCount: summary.reactionCount,
      reactionCounts: summary.reactionCounts,
    } as T;
  }

  if (pathname === '/posts/mention-candidates' && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('limit')) || 10));
    const candidates = db.profiles
      .filter((p) => p.clanId === user.clanId && p.status !== 'REMOVED' && p.accountId)
      .filter((p) => !q || p.fullName.toLowerCase().includes(q))
      .slice(0, limit)
      .map((p) => ({
        profileId: p.id,
        accountId: p.accountId!,
        fullName: p.fullName,
        generation: p.generation ?? null,
        branchId: p.branchId ?? null,
        branchName: p.branchId ? (db.branches.find((b) => b.id === p.branchId)?.name ?? null) : null,
      }));
    return candidates as T;
  }

  const postPinMatch = pathname.match(/^\/posts\/([^/]+)\/pin$/);
  if (postPinMatch && method === 'PATCH') {
    const postId = decodeURIComponent(postPinMatch[1]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    const body = parseBody<{ pinned?: boolean; official?: boolean }>(init);
    if (typeof body.pinned === 'boolean') target.pinned = body.pinned;
    if (typeof body.official === 'boolean') target.official = body.official;
    return summarizeFeedPost(target) as T;
  }

  const postShareMatch = pathname.match(/^\/posts\/([^/]+)\/share$/);
  if (postShareMatch && method === 'POST') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const postId = decodeURIComponent(postShareMatch[1]);
    const original = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!original) throw new ApiError('Không tìm thấy bài viết gốc', 404);
    const body = parseBody<{
      message?: string;
      scope?: 'TOAN_HO' | 'TRONG_CHI';
      branchId?: string;
      category?: string;
    }>(init);
    const myProfile = db.profiles.find((p) => p.id === user.profileId);
    const shared = {
      ...original,
      id: nextUuid(),
      authorId: user.id,
      authorName: myProfile?.fullName ?? 'Thành viên',
      content: body.message?.trim() ?? '',
      scope: original.scope === 'TRONG_CHI' ? 'TRONG_CHI' : (body.scope ?? original.scope),
      branchId: original.scope === 'TRONG_CHI' ? original.branchId : (body.branchId ?? null),
      category: body.category ?? original.category,
      pinned: false,
      official: false,
      status: 'PUBLISHED' as const,
      embedType: 'SHARE' as const,
      embedPayload: {
        targetType: 'POST',
        targetPostId: original.id,
        authorName: original.authorName,
        content: original.content,
        quote: body.message?.trim() || null,
        available: true,
      },
      media: [],
      images: [],
      reactions: {},
      comments: [],
      createdAt: new Date().toISOString(),
    };
    feedPosts.unshift(shared);
    return summarizeFeedPost(shared) as T;
  }

  const singlePostMatch = pathname.match(/^\/posts\/([^/]+)$/);
  if (singlePostMatch && method === 'PATCH') {
    const postId = decodeURIComponent(singlePostMatch[1]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    const body = parseBody<{
      content?: string;
      category?: string;
      status?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
    }>(init);
    if (typeof body.content === 'string') target.content = body.content.trim();
    if (typeof body.category === 'string') target.category = body.category;
    if (body.status) target.status = body.status;
    return summarizeFeedPost(target) as T;
  }

  if (singlePostMatch && method === 'DELETE') {
    const postId = decodeURIComponent(singlePostMatch[1]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    target.status = 'DELETED';
    return { id: postId, status: 'DELETED', message: 'Đã xóa bài viết.' } as T;
  }

  const deletePostCommentMatch = pathname.match(/^\/posts\/([^/]+)\/comments\/([^/]+)$/);
  if (deletePostCommentMatch && method === 'DELETE') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const postId = decodeURIComponent(deletePostCommentMatch[1]);
    const commentId = decodeURIComponent(deletePostCommentMatch[2]);
    const target = feedPosts.find((p) => p.id === postId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy bài viết', 404);
    const idx = target.comments.findIndex((c) => c.id === commentId);
    if (idx === -1) throw new ApiError('Không tìm thấy bình luận', 404);
    const comment = target.comments[idx]!;
    if (comment.authorId !== user.id) {
      throw new ApiError('Bạn chỉ có thể xóa bình luận của chính mình', 403);
    }
    const replyCount = target.comments.filter((c) => c.parentCommentId === commentId).length;
    const preservedChildren = replyCount > 0;
    if (preservedChildren) {
      comment.status = 'DELETED';
      comment.content = '';
    } else {
      target.comments.splice(idx, 1);
    }
    return {
      id: commentId,
      postId,
      status: 'DELETED',
      preservedChildren,
      replyCount,
    } as T;
  }

  const singleCommentMatch = pathname.match(/^\/comments\/([^/]+)$/);
  if (singleCommentMatch && method === 'PATCH') {
    const commentId = decodeURIComponent(singleCommentMatch[1]);
    const body = parseBody<{
      content?: string;
      status?: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
    }>(init);
    for (const post of feedPosts) {
      const comment = post.comments.find((c) => c.id === commentId);
      if (comment) {
        if (typeof body.content === 'string') comment.content = body.content.trim();
        if (body.status) comment.status = body.status;
        return {
          ...comment,
          postId: post.id,
        } as T;
      }
    }
    throw new ApiError('Không tìm thấy bình luận', 404);
  }

  // ───────── PROFILE UPDATE & DEATH RECORD REQUESTS (B2-07, B2-08, F1-11) ─────────
  type MockUpdateRequest = {
    id: string;
    clanId: string;
    branchId: string | null;
    requesterId: string;
    type:
      | 'ADD_CHILD'
      | 'ADD_SPOUSE'
      | 'ADD_RELATIVE'
      | 'EDIT_PROFILE'
      | 'REMOVE_PROFILE'
      | 'MARK_DECEASED';
    subjectId: string | null;
    before: Record<string, unknown> | null;
    proposed: Record<string, unknown>;
    reason: string | null;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
    createdAt: string;
    decision: {
      id: string;
      approverId: string;
      approved: boolean;
      reason: string | null;
      decidedAt: string;
    } | null;
    messages: {
      id: string;
      requestId: string;
      accountId: string;
      content: string;
      createdAt: string;
    }[];
  };

  const updateReqStoreKey = '__mockProfileUpdateRequests__';
  const reqHolder = db as unknown as Record<string, MockUpdateRequest[]>;
  if (!reqHolder[updateReqStoreKey]) {
    reqHolder[updateReqStoreKey] = [];
  }
  const updateRequests = reqHolder[updateReqStoreKey];

  if (pathname === '/profile-update-requests' && method === 'GET') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const scope = url.searchParams.get('scope') ?? 'mine';
    const status = url.searchParams.get('status');
    const managedBranches = new Set(
      user.roles.filter((r) => r.type === 'BRANCH_HEAD' && r.branchId).map((r) => r.branchId!),
    );
    const items = updateRequests
      .filter((r) => r.clanId === user.clanId)
      .filter((r) => (status ? r.status === status : true))
      .filter((r) => {
        if (scope === 'mine') return r.requesterId === user.id;
        if (scope === 'inbox') {
          if (isFeedClanHead) return true;
          return r.branchId !== null && managedBranches.has(r.branchId);
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({ ...r, requesterName: mockMemberName(db, r.requesterId) }));
    return { items, nextCursor: null } as T;
  }

  if (pathname === '/profile-update-requests' && method === 'POST') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const body = parseBody<{
      type: MockUpdateRequest['type'];
      subjectId?: string;
      proposed: Record<string, unknown>;
      reason: string;
    }>(init);
    if (!body.reason?.trim()) throw new ApiError('Vui lòng nhập lý do đề nghị', 400);
    const target = body.subjectId
      ? db.profiles.find((p) => p.id === body.subjectId && p.clanId === user.clanId)
      : null;
    if (body.subjectId && !target) throw new ApiError('Không tìm thấy hồ sơ đích', 404);
    const marriage = prepareMarriageRequest(db, user.clanId, body);
    const created: MockUpdateRequest = {
      id: nextUuid(),
      clanId: user.clanId,
      branchId: target?.branchId ?? null,
      requesterId: user.id,
      type: body.type,
      subjectId: body.subjectId ?? null,
      before: target
        ? {
            fullName: target.fullName,
            birthDate: target.birthDate ? target.birthDate.slice(0, 10) : null,
            bio: target.bio,
            status: target.status,
          }
        : null,
      proposed: body.proposed ?? {},
      reason: body.reason.trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      decision: null,
      messages: [],
      ...marriage,
    };
    updateRequests.unshift(created);
    return { data: created, message: 'Đã gửi đề nghị cập nhật phả hệ' } as T;
  }

  if (pathname === '/profile-update-requests/death-records' && method === 'POST') {
    if (!user.profileId || !user.clanId) {
      throw new ApiError('Bạn chưa liên kết hồ sơ thành viên', 403);
    }
    const body = parseBody<{
      profileId: string;
      deathDate: string;
      deathCalendar?: 'SOLAR' | 'LUNAR';
      burialPlace?: string | null;
      expectedUpdatedAt?: string;
      reason: string;
    }>(init);
    const target = db.profiles.find((p) => p.id === body.profileId && p.clanId === user.clanId);
    if (!target) throw new ApiError('Không tìm thấy hồ sơ thành viên', 404);
    if (target.status !== 'ALIVE') {
      throw new ApiError('Chỉ có thể ghi nhận qua đời cho hồ sơ đang còn sống', 400);
    }
    if (!body.deathDate || new Date(body.deathDate).getTime() > Date.now()) {
      throw new ApiError('Ngày mất không hợp lệ hoặc đang ở tương lai', 400);
    }
    if (!body.reason?.trim()) throw new ApiError('Vui lòng nhập lý do ghi nhận qua đời', 400);

    const created: MockUpdateRequest = {
      id: nextUuid(),
      clanId: user.clanId,
      branchId: target.branchId,
      requesterId: user.id,
      type: 'MARK_DECEASED',
      subjectId: target.id,
      before: {
        status: target.status,
        deathDate: target.deathDate,
        deathCalendar: target.deathCalendar,
      },
      proposed: {
        status: 'DECEASED',
        deathDate: body.deathDate,
        deathCalendar: body.deathCalendar ?? 'SOLAR',
        ...(body.burialPlace ? { burialPlace: body.burialPlace } : {}),
        ...(body.expectedUpdatedAt ? { expectedUpdatedAt: body.expectedUpdatedAt } : {}),
      },
      reason: body.reason.trim(),
      status: 'PENDING',
      createdAt: new Date().toISOString(),
      decision: null,
      messages: [],
    };
    updateRequests.unshift(created);
    return { data: created, message: 'Đã gửi đề nghị ghi nhận qua đời' } as T;
  }

  const updateReqDetailMatch = pathname.match(/^\/profile-update-requests\/([^/]+)$/);
  if (updateReqDetailMatch && method === 'GET') {
    const id = decodeURIComponent(updateReqDetailMatch[1]);
    const found = updateRequests.find((r) => r.id === id && r.clanId === user.clanId);
    if (!found) throw new ApiError('Không tìm thấy yêu cầu cập nhật', 404);
    return { ...found, requesterName: mockMemberName(db, found.requesterId) } as T;
  }

  const updateReqActionMatch = pathname.match(
    /^\/profile-update-requests\/([^/]+)\/(approve|reject|cancel|escalate|messages)$/,
  );
  if (updateReqActionMatch && method === 'POST') {
    const id = decodeURIComponent(updateReqActionMatch[1]);
    const action = updateReqActionMatch[2];
    const found = updateRequests.find((r) => r.id === id && r.clanId === user.clanId);
    if (!found) throw new ApiError('Không tìm thấy yêu cầu cập nhật', 404);

    if (action === 'messages') {
      if (found.status !== 'PENDING') {
        throw new ApiError('Yêu cầu không còn ở trạng thái chờ duyệt', 400);
      }
      const body = parseBody<{ content?: string; requestAdditionalInfo?: boolean }>(init);
      if (!body.content?.trim()) throw new ApiError('Nội dung trao đổi không được trống', 400);
      const msg = {
        id: nextUuid(),
        requestId: found.id,
        accountId: user.id,
        content: body.requestAdditionalInfo
          ? `[Yêu cầu bổ sung] ${body.content.trim()}`
          : body.content.trim(),
        createdAt: new Date().toISOString(),
      };
      found.messages.push(msg);
      return msg as T;
    }

    if (found.status !== 'PENDING') {
      throw new ApiError('Yêu cầu đã được xử lý hoặc đã hủy trước đó', 409);
    }

    if (action === 'cancel') {
      if (found.requesterId !== user.id) {
        throw new ApiError('Chỉ người tạo yêu cầu mới được hủy', 403);
      }
      found.status = 'CANCELLED';
      return { data: found, message: 'Đã hủy yêu cầu' } as T;
    }

    // BR-12: Người tạo không thể tự duyệt/từ chối
    if (found.requesterId === user.id) {
      throw new ApiError('Người tạo đề nghị không thể tự phê duyệt hoặc từ chối', 400);
    }

    const managedBranches = new Set(
      user.roles.filter((r) => r.type === 'BRANCH_HEAD' && r.branchId).map((r) => r.branchId!),
    );
    if (!isFeedClanHead && (!found.branchId || !managedBranches.has(found.branchId))) {
      throw new ApiError('Bạn không có quyền phê duyệt đề nghị ngoài phạm vi quản lý', 403);
    }

    if (action === 'escalate') {
      const body = parseBody<{ reason?: string }>(init);
      if (!body.reason?.trim()) throw new ApiError('Vui lòng nhập lý do chuyển cấp', 400);
      if (!found.branchId) throw new ApiError('Yêu cầu đã ở cấp Trưởng họ', 400);
      found.branchId = null;
      return { data: found, message: 'Đã chuyển cấp lên Trưởng họ' } as T;
    }

    if (action === 'reject') {
      const body = parseBody<{ reason?: string }>(init);
      if (!body.reason?.trim()) throw new ApiError('Vui lòng nhập lý do từ chối', 400);
      found.status = 'REJECTED';
      found.decision = {
        id: nextUuid(),
        approverId: user.id,
        approved: false,
        reason: body.reason.trim(),
        decidedAt: new Date().toISOString(),
      };
      return { data: found, message: 'Đã từ chối đề nghị' } as T;
    }

    // approve
    const body = parseBody<{ reason?: string }>(init);
    if (applyMarriageRequest(db, user.clanId, found)) {
      // Quan hệ hôn nhân đã được cập nhật.
    } else if (found.type === 'ADD_RELATIVE' && found.proposed.operation === 'CREATE_PROFILE') {
      const prof = (found.proposed.profile ?? {}) as Record<string, unknown>;
      const now = new Date().toISOString();
      db.profiles.push({
        id: nextUuid(),
        clanId: user.clanId,
        branchId: typeof prof.branchId === 'string' ? prof.branchId : null,
        accountId: null,
        fullName: String(prof.fullName ?? 'Thành viên mới'),
        gender: (prof.gender as 'MALE' | 'FEMALE' | 'OTHER') ?? 'MALE',
        birthDate: typeof prof.birthDate === 'string' ? `${prof.birthDate}T00:00:00.000Z` : null,
        deathDate: typeof prof.deathDate === 'string' ? `${prof.deathDate}T00:00:00.000Z` : null,
        deathCalendar: (prof.deathCalendar as 'LUNAR' | 'SOLAR' | null) ?? null,
        status: (prof.status as 'ALIVE' | 'DECEASED') ?? 'ALIVE',
        generation: typeof prof.generation === 'number' ? prof.generation : null,
        bio: typeof prof.bio === 'string' ? prof.bio : null,
        createdAt: now,
        updatedAt: now,
      });
    } else if (
      found.type === 'ADD_RELATIVE' &&
      found.proposed.operation === 'CREATE_RELATIONSHIP'
    ) {
      const rel = (found.proposed.relationship ?? {}) as Record<string, unknown>;
      db.relationships.push({
        id: nextUuid(),
        type: (rel.type as 'PARENT_CHILD' | 'SPOUSE') ?? 'PARENT_CHILD',
        fromId: String(rel.fromId ?? ''),
        toId: String(rel.toId ?? ''),
        active: true,
        startDate: typeof rel.startDate === 'string' ? `${rel.startDate}T00:00:00.000Z` : null,
      });
    } else if (found.subjectId) {
      const target = db.profiles.find((p) => p.id === found.subjectId);
      if (target) {
        if (
          typeof found.proposed.expectedUpdatedAt === 'string' &&
          found.proposed.expectedUpdatedAt !== target.updatedAt
        ) {
          throw new ApiError('Hồ sơ đã bị thay đổi bởi người khác trước khi duyệt', 409);
        }
        if (found.type === 'EDIT_PROFILE') {
          if (typeof found.proposed.fullName === 'string')
            target.fullName = found.proposed.fullName;
          if (typeof found.proposed.birthDate === 'string') {
            target.birthDate = `${found.proposed.birthDate}T00:00:00.000Z`;
          }
          if (found.proposed.bio !== undefined) {
            target.bio = (found.proposed.bio as string | null) ?? null;
          }
        } else if (found.type === 'REMOVE_PROFILE') {
          target.status = 'REMOVED';
        } else if (found.type === 'MARK_DECEASED') {
          target.status = 'DECEASED';
          if (typeof found.proposed.deathDate === 'string') {
            target.deathDate = `${found.proposed.deathDate}T00:00:00.000Z`;
          }
          if (
            found.proposed.deathCalendar === 'LUNAR' ||
            found.proposed.deathCalendar === 'SOLAR'
          ) {
            target.deathCalendar = found.proposed.deathCalendar;
          }
        }
        target.updatedAt = new Date().toISOString();
      }
    }
    found.status = 'APPROVED';
    found.decision = {
      id: nextUuid(),
      approverId: user.id,
      approved: true,
      reason: body.reason?.trim() || null,
      decidedAt: new Date().toISOString(),
    };
    return { data: found, message: 'Đã phê duyệt và cập nhật cây gia phả' } as T;
  }

  throw new ApiError(`Mock chưa hỗ trợ ${method} ${pathname}`, 404);
}
