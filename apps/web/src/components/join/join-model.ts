import { isValidPersonName, PERSON_NAME_INVALID_ERROR } from '../../lib/authValidation';
import {
  PLACEMENT_RELATION_LABELS,
  type ApproveJoinRequestPayload,
  type BranchView,
  type Gender,
  type JoinPlacementPayload,
  type JoinRequestInboxItem,
  type MemberProfile,
  type PlacementMode,
  type PlacementRelation,
  type RequestStatus,
} from '../../lib/genealogy-api';
import type { Translate } from '../../lib/i18n/server-messages';
import { normalizeSearchText } from '../../lib/text';

export const REASON_MAX = 500;
export const PLACEMENT_RELATIONS: readonly PlacementRelation[] = [
  'CHILD_OF',
  'PARENT_OF',
  'SPOUSE_OF',
];
export const GENDER_LABELS: Record<Gender, string> = { MALE: 'Nam', FEMALE: 'Nữ', OTHER: 'Khác' };

export const JOIN_STATUSES: readonly RequestStatus[] = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
];
export const JOIN_STATUS_META: Record<
  RequestStatus,
  { label: string; tone: 'accent' | 'success' | 'danger' | 'muted' }
> = {
  PENDING: { label: 'Chờ duyệt', tone: 'accent' },
  APPROVED: { label: 'Đã duyệt', tone: 'success' },
  REJECTED: { label: 'Đã từ chối', tone: 'danger' },
  CANCELLED: { label: 'Đã hủy', tone: 'muted' },
};

export function buildJoinHref(status: RequestStatus, requestId?: string): string {
  const params = new URLSearchParams({ tab: 'requests' });
  if (status !== 'PENDING') params.set('status', status);
  if (requestId) params.set('request', requestId);
  return `/join-requests?${params.toString()}`;
}

export function requesterName(request: JoinRequestInboxItem): string {
  const { displayName, accountCode, phone, email } = request.requester;
  return displayName?.trim() || accountCode || phone || email || '—';
}

export function formatStructuredRelation(t: Translate, request: JoinRequestInboxItem): string {
  const kind = request.relationKind;
  if (!kind || kind === 'OTHER') return request.declaredRelation || t('Không khai quan hệ');
  const prefix = t(PLACEMENT_RELATION_LABELS[kind]);
  const relative = request.relativeProfile;
  if (relative?.status === 'REMOVED') return `${prefix} ${t('Khuyết danh')}`;
  if (relative) {
    const generation =
      relative.generation != null
        ? `, ${t('đời {generation}', { generation: relative.generation })}`
        : '';
    return `${prefix} ${relative.fullName}${generation}`;
  }
  if (request.relativeName) return `${prefix} ${request.relativeName}`;
  if (request.kind === 'BY_ACCOUNT_CODE') {
    return `${prefix} ${t('người thân ({code})', { code: request.referenceCode })}`;
  }
  return prefix;
}

/** Lời người xin tự viết. Bỏ câu máy chủ ghép sẵn từ quan hệ đã chọn vì trùng với ô "Quan hệ đã khai". */
export function requesterNote(request: JoinRequestInboxItem): string | undefined {
  const kind = request.relationKind;
  const note = request.declaredRelation?.trim();
  if (!kind || kind === 'OTHER' || !note) return undefined;
  return note.startsWith(PLACEMENT_RELATION_LABELS[kind]) ? undefined : note;
}

/** Mức độ trùng khớp giữa thông tin người xin và hồ sơ trên cây. */
export function matchScore(request: JoinRequestInboxItem, profile: MemberProfile): number {
  const name = normalizeSearchText(request.requester.displayName ?? '');
  if (!name) return 0;
  const profileName = normalizeSearchText(profile.fullName);
  let score = 0;
  if (profileName === name) score += 3;
  else {
    const lastWord = name.split(/\s+/).pop() ?? '';
    if (lastWord && profileName.split(/\s+/).pop() === lastWord) score += 1;
  }
  if (request.requester.birthDate && profile.birthDate) {
    if (request.requester.birthDate.slice(0, 10) === profile.birthDate.slice(0, 10)) score += 2;
    else if (request.requester.birthDate.slice(0, 4) === profile.birthDate.slice(0, 4)) score += 1;
  }
  if (request.requester.gender && request.requester.gender === profile.gender) score += 0.5;
  return score;
}

/** Hồ sơ còn sống, chưa có tài khoản, đúng họ và chi của đơn; trùng khớp nhất lên đầu. */
export function eligibleProfiles(
  request: JoinRequestInboxItem,
  profiles: readonly MemberProfile[],
): MemberProfile[] {
  const { clanId, branchId } = request.targetScope;
  return profiles
    .filter(
      (profile) =>
        profile.clanId === clanId &&
        (!branchId || profile.branchId === branchId) &&
        !(profile.hasAccount ?? Boolean(profile.accountId)) &&
        profile.status === 'ALIVE',
    )
    .sort((a, b) => matchScore(request, b) - matchScore(request, a));
}

export function suggestedProfiles(
  request: JoinRequestInboxItem,
  eligible: readonly MemberProfile[],
): MemberProfile[] {
  return eligible.filter((profile) => matchScore(request, profile) >= 3).slice(0, 3);
}

/** Chỉ chọn sẵn khi có đúng một hồ sơ trùng cả họ tên lẫn ngày sinh. */
export function autoProfileId(
  request: JoinRequestInboxItem,
  eligible: readonly MemberProfile[],
): string {
  const strong = eligible.filter((profile) => matchScore(request, profile) >= 5);
  return strong.length === 1 ? strong[0].id : '';
}

export interface ReviewerScope {
  clanHead: boolean;
  managedBranchIds: readonly string[];
}

const inScope = (scope: ReviewerScope, branchId: string | null | undefined) =>
  scope.clanHead || Boolean(branchId && scope.managedBranchIds.includes(branchId));

export function relativeCandidates(
  request: JoinRequestInboxItem,
  profiles: readonly MemberProfile[],
  scope: ReviewerScope,
): MemberProfile[] {
  return profiles.filter(
    (profile) =>
      profile.status !== 'REMOVED' &&
      profile.clanId === request.targetScope.clanId &&
      inScope(scope, profile.branchId),
  );
}

export function isDeclaredRelativeOutOfScope(
  request: JoinRequestInboxItem,
  scope: ReviewerScope,
): boolean {
  return Boolean(request.relativeProfile) && !inScope(scope, request.relativeProfile?.branchId);
}

export interface JoinDraft {
  /** null: chưa bấm chọn, theo mặc định. */
  mode: 'existing' | 'new' | null;
  profileId: string | null;
  fullName: string;
  gender: Gender;
  birthDate: string;
  generation: string;
  /** null: chưa tự chọn chi, đi theo người thân. */
  branchId: string | null;
  placementMode: PlacementMode | '';
  relation: PlacementRelation;
  relativeId: string;
  note: string;
}

/** Điền sẵn từ thông tin người xin đã khai. */
export function initialDraft(request: JoinRequestInboxItem, scope: ReviewerScope): JoinDraft {
  const { requester, relationKind, relativeProfile, relativeProfileId } = request;
  const connects = Boolean(relationKind && relationKind !== 'OTHER');
  const usableRelative =
    connects &&
    Boolean(relativeProfileId) &&
    relativeProfile?.status !== 'REMOVED' &&
    inScope(scope, relativeProfile?.branchId);
  return {
    mode: null,
    profileId: null,
    fullName: requester.displayName?.trim() ?? '',
    gender: requester.gender ?? 'MALE',
    birthDate: requester.birthDate?.slice(0, 10) ?? '',
    generation: '',
    branchId: null,
    placementMode: connects ? 'CONNECT' : '',
    relation: relationKind && relationKind !== 'OTHER' ? relationKind : 'CHILD_OF',
    relativeId: usableRelative && relativeProfileId ? relativeProfileId : '',
    note: '',
  };
}

/** Chi mặc định của hồ sơ mới: chi của đơn, rồi tới chi của người thân được nối. */
export function defaultBranch(
  request: JoinRequestInboxItem,
  placementMode: PlacementMode | '',
  relativeBranchId: string | null | undefined,
): { branchId: string; fromRelative: boolean } {
  if (request.targetScope.branchId) {
    return { branchId: request.targetScope.branchId, fromRelative: false };
  }
  if (placementMode === 'CONNECT' && relativeBranchId) {
    return { branchId: relativeBranchId, fromRelative: true };
  }
  return { branchId: '', fromRelative: false };
}

export type JoinField = 'profile' | 'name' | 'generation' | 'relative' | 'placement';

export type ApprovalResult =
  | { ok: true; payload: ApproveJoinRequestPayload }
  | { ok: false; error: string; field?: JoinField };

/** Kiểm tra và dựng dữ liệu duyệt. `draft` đã được thay giá trị mặc định. */
export function buildApproval(input: {
  mode: 'existing' | 'new';
  profileId: string;
  draft: JoinDraft;
  /** Chi gửi lên cho hồ sơ mới; rỗng thì không gửi. */
  branchId: string;
  alreadyPlaced: boolean;
}): ApprovalResult {
  const { mode, profileId, draft, branchId, alreadyPlaced } = input;
  const fullName = draft.fullName.trim();
  if (mode === 'existing' && !profileId) {
    return { ok: false, error: 'Chọn hồ sơ thành viên để gắn.', field: 'profile' };
  }
  if (mode === 'new' && !fullName) {
    return { ok: false, error: 'Nhập họ tên cho hồ sơ mới.', field: 'name' };
  }
  if (mode === 'new' && fullName.length > 120) {
    return { ok: false, error: 'Họ và tên không quá 120 ký tự.', field: 'name' };
  }
  if (mode === 'new' && !isValidPersonName(fullName)) {
    return { ok: false, error: PERSON_NAME_INVALID_ERROR, field: 'name' };
  }

  let placement: JoinPlacementPayload | undefined;
  if (!alreadyPlaced) {
    if (!draft.placementMode) {
      return {
        ok: false,
        error: 'Chọn "Nối vào cây" hoặc "Chưa xác định vị trí".',
        field: 'placement',
      };
    }
    if (draft.placementMode === 'UNDETERMINED') placement = { mode: 'UNDETERMINED' };
    else {
      if (!draft.relativeId) {
        return { ok: false, error: 'Chọn hồ sơ người thân để nối vào cây.', field: 'relative' };
      }
      if (mode === 'existing' && draft.relativeId === profileId) {
        return {
          ok: false,
          error: 'Người thân phải khác hồ sơ được gắn.',
          field: 'relative',
        };
      }
      placement = {
        mode: 'CONNECT',
        relation: draft.relation,
        relativeProfileId: draft.relativeId,
      };
    }
  }

  const reason = draft.note.trim();
  const tail = { ...(placement ? { placement } : {}), ...(reason ? { reason } : {}) };
  if (mode === 'existing') return { ok: true, payload: { profileId, ...tail } };

  // Nối vào cây thì máy chủ tự tính đời theo người thân.
  const generation =
    placement?.mode !== 'CONNECT' && draft.generation.trim() ? Number(draft.generation) : undefined;
  if (
    generation !== undefined &&
    (!Number.isInteger(generation) || generation < 1 || generation > 50)
  ) {
    return { ok: false, error: 'Đời phải là số nguyên từ 1 đến 50.', field: 'generation' };
  }
  return {
    ok: true,
    payload: {
      newProfileData: {
        fullName,
        gender: draft.gender,
        ...(draft.birthDate ? { birthDate: draft.birthDate } : {}),
        ...(generation !== undefined ? { generation } : {}),
        ...(branchId ? { branchId } : {}),
      },
      ...tail,
    },
  };
}

export type CompareState = 'same' | 'different' | 'missing';

export interface CompareRow {
  label: string;
  declared: string;
  onTree: string;
  state: CompareState;
}

export function formatDateKey(value: string | null | undefined): string {
  const iso = value?.slice(0, 10) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : '';
}

/** So thông tin người xin khai với hồ sơ trên cây; chỉ đếm dòng cả hai bên có dữ liệu. */
export function compareWithProfile(
  t: Translate,
  request: JoinRequestInboxItem,
  profile: MemberProfile,
): { rows: CompareRow[]; matched: number; comparable: number } {
  const { displayName, gender, birthDate } = request.requester;
  const row = (label: string, declared: string, onTree: string, same: boolean): CompareRow => ({
    label,
    declared,
    onTree,
    state: !declared || !onTree ? 'missing' : same ? 'same' : 'different',
  });
  const name = displayName?.trim() ?? '';
  const declaredBirth = formatDateKey(birthDate);
  const treeBirth = formatDateKey(profile.birthDate);
  const rows = [
    row(
      'Họ và tên',
      name,
      profile.fullName,
      normalizeSearchText(name) === normalizeSearchText(profile.fullName),
    ),
    row(
      'Giới tính',
      gender ? t(GENDER_LABELS[gender]) : '',
      profile.gender ? t(GENDER_LABELS[profile.gender]) : '',
      gender === profile.gender,
    ),
    row('Ngày sinh', declaredBirth, treeBirth, declaredBirth === treeBirth),
  ];
  return {
    rows,
    matched: rows.filter((item) => item.state === 'same').length,
    comparable: rows.filter((item) => item.state !== 'missing').length,
  };
}

export const REJECT_PRESETS: readonly string[] = [
  'Thông tin không khớp',
  'Không thuộc chi',
  'Trùng đơn',
];

/** Lý do lưu lại luôn là tiếng Việt, ghép từ mục chọn nhanh và phần nói rõ. */
export function buildRejectReason(preset: string, detail: string): string {
  return [preset, detail.trim()].filter(Boolean).join('. ');
}

export function branchLabel(
  t: Translate,
  branches: Map<string, BranchView['name']>,
  branchId: string | null | undefined,
): string {
  return branchId ? (branches.get(branchId) ?? t('Chi khác')) : t('Toàn họ');
}
