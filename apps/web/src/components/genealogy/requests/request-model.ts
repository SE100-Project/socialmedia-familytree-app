import {
  Baby,
  EyeOff,
  FileEdit,
  Flower2,
  Heart,
  HeartCrack,
  Link2,
  Pencil,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import { ApiError } from '../../../lib/api';
import type { MemberProfile } from '../../../lib/genealogy-api';
import { translateServerMessage, type Translate } from '../../../lib/i18n/server-messages';
import type { ProfileUpdateRequestView } from '../../../lib/update-requests-api';
import { FEED_NETWORK_ERROR } from '../../feed/feed-labels';

export type RequestFormType =
  | 'child'
  | 'spouse'
  | 'marriage'
  | 'relative'
  | 'edit'
  | 'death'
  | 'hide';

const REQUEST_FORM_TYPES = new Set<string>([
  'child',
  'spouse',
  'marriage',
  'relative',
  'edit',
  'death',
  'hide',
]);

export function isRequestFormType(value: string | null | undefined): value is RequestFormType {
  return typeof value === 'string' && REQUEST_FORM_TYPES.has(value);
}

export interface RequestTypeMeta {
  labelKey: string;
  icon: LucideIcon;
}

export interface DiffRow {
  field: string;
  label: string;
  beforeVal: string;
  afterVal: string;
  changed: boolean;
  beforeMediaId?: string | null;
  afterMediaId?: string | null;
}

export interface ParsedMessage {
  isRequestMoreInfo: boolean;
  text: string;
}

export interface RequestErrorState {
  message: string;
  isConflict?: boolean;
}

const REQUEST_MORE_INFO_PREFIX = '[Yêu cầu bổ sung]';
const ISO_DATE_PREFIX_RE = /^(\d{4})-(\d{2})-(\d{2})/;

const DIFF_FIELD_LABELS: Record<string, string> = {
  fullName: 'Họ và tên',
  gender: 'Giới tính',
  birthDate: 'Ngày sinh',
  deathDate: 'Ngày mất',
  deathCalendar: 'Loại lịch ngày mất',
  burialPlace: 'Nơi an táng',
  bio: 'Tiểu sử',
  status: 'Tình trạng',
  generation: 'Đời / Thế hệ',
  branchId: 'Thuộc chi',
  portraitMediaId: 'Ảnh chân dung',
};

const identityTranslate: Translate = (text, params) => {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
  );
};

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export function formatIsoDateDMY(raw: string): string {
  const match = ISO_DATE_PREFIX_RE.exec(raw.trim());
  if (!match) return raw;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function extractYear(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE_PREFIX_RE.exec(value.trim());
  return match ? match[1] : null;
}

/** Dòng phụ dưới tên trong hình xem trước vị trí trên cây: năm sinh và đời. */
export function formatNodeSubtitle(
  birthDate: unknown,
  generation: unknown,
  t: Translate,
): string | null {
  const gen =
    typeof generation === 'number' && Number.isFinite(generation)
      ? t('Đời {generation}', { generation })
      : null;
  return [extractYear(birthDate), gen].filter(Boolean).join(', ') || null;
}

export type RelativeOperation =
  | 'CREATE_PROFILE'
  | 'CREATE_RELATIONSHIP'
  | 'UPDATE_RELATIONSHIP'
  | 'DEACTIVATE_RELATIONSHIP'
  | 'RECORD_DIVORCE'
  | 'RESTORE_MARRIAGE';

export function getRelativeOperation(
  proposed: Record<string, unknown> | null | undefined,
): RelativeOperation {
  if (!proposed) return 'CREATE_PROFILE';
  if (
    proposed.operation === 'CREATE_PROFILE' ||
    proposed.operation === 'CREATE_RELATIONSHIP' ||
    proposed.operation === 'UPDATE_RELATIONSHIP' ||
    proposed.operation === 'DEACTIVATE_RELATIONSHIP' ||
    proposed.operation === 'RECORD_DIVORCE' ||
    proposed.operation === 'RESTORE_MARRIAGE'
  ) {
    return proposed.operation;
  }
  if (isPlainObject(proposed.relationship)) return 'CREATE_RELATIONSHIP';
  if (proposed.relationshipId) {
    return proposed.startDate !== undefined ? 'UPDATE_RELATIONSHIP' : 'DEACTIVATE_RELATIONSHIP';
  }
  return 'CREATE_PROFILE';
}

export function getRequestTypeMeta(
  req: Pick<ProfileUpdateRequestView, 'type' | 'proposed'>,
): RequestTypeMeta {
  switch (req.type) {
    case 'ADD_CHILD':
      return { labelKey: 'Thêm con', icon: Baby };
    case 'ADD_SPOUSE':
      return { labelKey: 'Thêm vợ hoặc chồng', icon: Heart };
    case 'ADD_RELATIVE': {
      const op = getRelativeOperation(req.proposed);
      if (op === 'CREATE_PROFILE') {
        return { labelKey: 'Bổ sung người thân', icon: UserPlus };
      }
      if (op === 'CREATE_RELATIONSHIP') {
        return { labelKey: 'Nối quan hệ', icon: Link2 };
      }
      if (op === 'RECORD_DIVORCE') {
        return { labelKey: 'Ghi nhận ly hôn', icon: HeartCrack };
      }
      if (op === 'RESTORE_MARRIAGE') {
        return { labelKey: 'Khôi phục hôn nhân', icon: Heart };
      }
      return { labelKey: 'Cập nhật phả hệ', icon: FileEdit };
    }
    case 'EDIT_PROFILE':
      return { labelKey: 'Sửa hồ sơ', icon: Pencil };
    case 'MARK_DECEASED':
      return { labelKey: 'Ghi nhận đã mất', icon: Flower2 };
    case 'REMOVE_PROFILE':
      return { labelKey: 'Ẩn hồ sơ', icon: EyeOff };
    default:
      return { labelKey: 'Cập nhật phả hệ', icon: FileEdit };
  }
}

export function getProfileNameSafe(
  profileId: string | null | undefined,
  profileById: Map<string, MemberProfile>,
  snapshot: unknown,
  t: Translate = identityTranslate,
): string | null {
  if (profileId) {
    const profile = profileById.get(profileId);
    if (profile) {
      if (profile.status === 'REMOVED') return t('Khuyết danh');
      const trimmed = profile.fullName.trim();
      if (trimmed) return trimmed;
    }
  }
  if (isPlainObject(snapshot)) {
    if (snapshot.status === 'REMOVED') return t('Khuyết danh');
    const snapName = asString(snapshot.fullName);
    if (snapName) return snapName;
  }
  return null;
}

export interface MarriageRequestInfo {
  operation: 'RECORD_DIVORCE' | 'RESTORE_MARRIAGE';
  fromId: string | null;
  toId: string | null;
  startDate: string | null;
  endDate: string | null;
}

/** Đề nghị ghi nhận ly hôn hoặc khôi phục hôn nhân; loại khác trả về null. */
export function getMarriageRequestInfo(
  req: Pick<ProfileUpdateRequestView, 'type' | 'proposed' | 'before'>,
): MarriageRequestInfo | null {
  if (req.type !== 'ADD_RELATIVE') return null;
  const operation = getRelativeOperation(req.proposed);
  if (operation !== 'RECORD_DIVORCE' && operation !== 'RESTORE_MARRIAGE') return null;
  const before = isPlainObject(req.before) ? req.before : null;
  const rel = isPlainObject(before?.relationship) ? before.relationship : null;
  return {
    operation,
    fromId: asString(rel?.fromId),
    toId: asString(rel?.toId),
    startDate: asString(rel?.startDate),
    endDate: asString(operation === 'RECORD_DIVORCE' ? req.proposed?.endDate : rel?.endDate),
  };
}

export function getRequestTitle(
  req: ProfileUpdateRequestView,
  profileById: Map<string, MemberProfile>,
  t: Translate = identityTranslate,
): string {
  const typeLabel = t(getRequestTypeMeta(req).labelKey);
  const proposed = isPlainObject(req.proposed) ? req.proposed : {};
  const before = isPlainObject(req.before) ? req.before : null;

  // 1. Tạo hồ sơ người mới
  if (
    (req.type === 'ADD_CHILD' || req.type === 'ADD_SPOUSE') &&
    isPlainObject(proposed.profile)
  ) {
    const newName = asString(proposed.profile.fullName);
    return newName ? `${typeLabel}: ${newName}` : typeLabel;
  }

  if (req.type === 'ADD_RELATIVE' && getRelativeOperation(proposed) === 'CREATE_PROFILE') {
    const profileObj = isPlainObject(proposed.profile) ? proposed.profile : proposed;
    const newName = asString(profileObj.fullName);
    return newName ? `${typeLabel}: ${newName}` : typeLabel;
  }

  const marriage = getMarriageRequestInfo(req);
  if (marriage) {
    const first = getProfileNameSafe(marriage.fromId ?? req.subjectId, profileById, null, t);
    const second = getProfileNameSafe(marriage.toId, profileById, null, t);
    if (first && second) {
      return `${typeLabel}: ${t('{first} và {second}', { first, second })}`;
    }
    const single = first ?? second;
    return single ? `${typeLabel}: ${single}` : typeLabel;
  }

  // 2. Nối quan hệ giữa hai hồ sơ đã có
  if (req.type === 'ADD_RELATIVE' && getRelativeOperation(proposed) === 'CREATE_RELATIONSHIP') {
    const rel = isPlainObject(proposed.relationship) ? proposed.relationship : proposed;
    const fromName = getProfileNameSafe(asString(rel.fromId), profileById, before?.fromProfile, t);
    const toName = getProfileNameSafe(asString(rel.toId), profileById, before?.toProfile, t);
    if (fromName && toName) {
      return `${typeLabel}: ${t('{first} và {second}', { first: fromName, second: toName })}`;
    }
    const single = fromName ?? toName;
    return single ? `${typeLabel}: ${single}` : typeLabel;
  }

  if (
    (req.type === 'ADD_CHILD' || req.type === 'ADD_SPOUSE') &&
    asString(proposed.targetProfileId)
  ) {
    const subjectName = getProfileNameSafe(req.subjectId, profileById, before?.subject, t);
    const targetName = getProfileNameSafe(
      asString(proposed.targetProfileId),
      profileById,
      before?.targetProfile,
      t,
    );
    if (subjectName && targetName) {
      return `${typeLabel}: ${t('{first} và {second}', { first: subjectName, second: targetName })}`;
    }
    const single = subjectName ?? targetName;
    return single ? `${typeLabel}: ${single}` : typeLabel;
  }

  // 3. Các loại tác động lên subjectId
  const subjectName =
    getProfileNameSafe(req.subjectId, profileById, before, t) ??
    getProfileNameSafe(null, profileById, before?.subject, t);

  return subjectName ? `${typeLabel}: ${subjectName}` : typeLabel;
}

export function formatDiffValue(
  key: string,
  value: unknown,
  branchNameById: Map<string, string>,
  t: Translate = identityTranslate,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return '—';

  if (key === 'branchId' && typeof value === 'string') {
    return branchNameById.get(value) ?? t('Chi khác');
  }
  if (key === 'gender') {
    if (value === 'MALE') return t('Nam');
    if (value === 'FEMALE') return t('Nữ');
    if (value === 'OTHER') return t('Khác');
  }
  if (key === 'deathCalendar') {
    if (value === 'LUNAR') return t('Âm lịch');
    if (value === 'SOLAR') return t('Dương lịch');
  }
  if (key === 'status') {
    if (value === 'ALIVE') return t('Còn sống');
    if (value === 'DECEASED') return t('Đã mất');
    if (value === 'REMOVED') return t('Khuyết danh');
  }
  if (key === 'generation' && (typeof value === 'number' || typeof value === 'string')) {
    return t('Đời {generation}', { generation: value });
  }
  if (typeof value === 'string') {
    if (ISO_DATE_PREFIX_RE.test(value.trim())) {
      return formatIsoDateDMY(value);
    }
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '—';
}

export function getDiffRows(
  req: ProfileUpdateRequestView,
  profileById: Map<string, MemberProfile>,
  branchNameById: Map<string, string>,
  t: Translate = identityTranslate,
): DiffRow[] {
  const before = isPlainObject(req.before) ? req.before : null;
  const proposed = isPlainObject(req.proposed) ? req.proposed : {};
  const { type } = req;

  const marriage = getMarriageRequestInfo(req);
  if (marriage) {
    const isDivorce = marriage.operation === 'RECORD_DIVORCE';
    const married = t('Đang kết hôn');
    const divorced = t('Đã ly hôn');
    const endDate = marriage.endDate ? formatIsoDateDMY(marriage.endDate) : null;
    return [
      {
        field: 'maritalStatus',
        label: t('Tình trạng hôn nhân'),
        beforeVal: isDivorce ? married : divorced,
        afterVal: isDivorce ? divorced : married,
        changed: true,
      },
      ...(endDate
        ? [
            {
              field: 'endDate',
              label: t('Ngày ly hôn'),
              beforeVal: isDivorce ? '—' : endDate,
              afterVal: isDivorce ? endDate : '—',
              changed: true,
            },
          ]
        : []),
    ];
  }

  if (type === 'REMOVE_PROFILE') {
    return [
      {
        field: 'status',
        label: t('Tình trạng'),
        beforeVal: formatDiffValue('status', before?.status ?? 'ALIVE', branchNameById, t),
        afterVal: t('Khuyết danh (ẩn thông tin, giữ liên kết cây)'),
        changed: true,
      },
    ];
  }

  if (type === 'ADD_CHILD' || type === 'ADD_SPOUSE') {
    if (isPlainObject(proposed.profile)) {
      const profileObj = proposed.profile;
      const rows: DiffRow[] = [];
      for (const key of Object.keys(profileObj)) {
        const labelKey = DIFF_FIELD_LABELS[key];
        if (!labelKey) continue;
        const val = profileObj[key];
        if (val === undefined || val === null || val === '' || typeof val === 'object') continue;
        rows.push({
          field: key,
          label: t(labelKey),
          beforeVal: '—',
          afterVal: formatDiffValue(key, val, branchNameById, t),
          changed: true,
          ...(key === 'portraitMediaId'
            ? { beforeMediaId: null, afterMediaId: asString(val) }
            : {}),
        });
      }
      const startDate = asString(proposed.startDate);
      if (startDate) {
        rows.push({
          field: 'startDate',
          label: t(type === 'ADD_SPOUSE' ? 'Ngày cưới' : 'Ngày bắt đầu'),
          beforeVal: '—',
          afterVal: formatIsoDateDMY(startDate),
          changed: true,
        });
      }
      return rows;
    }

    const targetId = asString(proposed.targetProfileId);
    if (targetId) {
      const isChild = type === 'ADD_CHILD';
      const subjectName =
        getProfileNameSafe(req.subjectId, profileById, before?.subject, t) ?? t('Chưa rõ');
      const targetName =
        getProfileNameSafe(targetId, profileById, before?.targetProfile, t) ?? t('Chưa rõ');
      const rows: DiffRow[] = [
        {
          field: 'relType',
          label: t('Loại quan hệ'),
          beforeVal: '—',
          afterVal: isChild ? t('Cha mẹ và con') : t('Vợ chồng'),
          changed: true,
        },
        {
          field: 'fromId',
          label: isChild ? t('Cha hoặc mẹ') : t('Người thứ nhất'),
          beforeVal: '—',
          afterVal: subjectName,
          changed: true,
        },
        {
          field: 'toId',
          label: isChild ? t('Người con') : t('Người thứ hai'),
          beforeVal: '—',
          afterVal: targetName,
          changed: true,
        },
      ];
      const startDate = asString(proposed.startDate);
      if (startDate) {
        rows.push({
          field: 'startDate',
          label: t(isChild ? 'Ngày bắt đầu' : 'Ngày cưới'),
          beforeVal: '—',
          afterVal: formatIsoDateDMY(startDate),
          changed: true,
        });
      }
      return rows;
    }
    return [];
  }

  if (type === 'ADD_RELATIVE' && getRelativeOperation(proposed) === 'CREATE_PROFILE') {
    const profileObj = isPlainObject(proposed.profile) ? proposed.profile : proposed;
    const rows: DiffRow[] = [];
    for (const key of Object.keys(profileObj)) {
      const labelKey = DIFF_FIELD_LABELS[key];
      if (!labelKey) continue;
      const val = profileObj[key];
      if (val === undefined || val === null || val === '' || typeof val === 'object') continue;
      rows.push({
        field: key,
        label: t(labelKey),
        beforeVal: '—',
        afterVal: formatDiffValue(key, val, branchNameById, t),
        changed: true,
        ...(key === 'portraitMediaId'
          ? { beforeMediaId: null, afterMediaId: asString(val) }
          : {}),
      });
    }
    return rows;
  }

  if (type === 'ADD_RELATIVE' && getRelativeOperation(proposed) === 'CREATE_RELATIONSHIP') {
    const rel = isPlainObject(proposed.relationship) ? proposed.relationship : proposed;
    const isParentChild = rel.type === 'PARENT_CHILD';
    const fromName =
      getProfileNameSafe(asString(rel.fromId), profileById, before?.fromProfile, t) ?? t('Chưa rõ');
    const toName =
      getProfileNameSafe(asString(rel.toId), profileById, before?.toProfile, t) ?? t('Chưa rõ');
    const rows: DiffRow[] = [
      {
        field: 'relType',
        label: t('Loại quan hệ'),
        beforeVal: '—',
        afterVal: isParentChild ? t('Cha mẹ và con') : t('Vợ chồng'),
        changed: true,
      },
      {
        field: 'fromId',
        label: isParentChild ? t('Cha hoặc mẹ') : t('Người thứ nhất'),
        beforeVal: '—',
        afterVal: fromName,
        changed: true,
      },
      {
        field: 'toId',
        label: isParentChild ? t('Người con') : t('Người thứ hai'),
        beforeVal: '—',
        afterVal: toName,
        changed: true,
      },
    ];
    const startDate = asString(rel.startDate);
    if (startDate) {
      rows.push({
        field: 'startDate',
        label: t(isParentChild ? 'Ngày bắt đầu' : 'Ngày cưới'),
        beforeVal: '—',
        afterVal: formatIsoDateDMY(startDate),
        changed: true,
      });
    }
    return rows;
  }

  const rows: DiffRow[] = [];
  for (const key of Object.keys(proposed)) {
    const labelKey = DIFF_FIELD_LABELS[key];
    if (!labelKey) continue;
    const afterRaw = proposed[key];
    if (afterRaw !== null && typeof afterRaw === 'object') continue;
    const beforeRaw = before?.[key];
    if (beforeRaw !== undefined && beforeRaw !== null && typeof beforeRaw === 'object') continue;

    if (key === 'portraitMediaId') {
      const beforeMediaId = asString(beforeRaw);
      const afterMediaId = asString(afterRaw);
      rows.push({
        field: key,
        label: t(labelKey),
        beforeVal: beforeMediaId ? t('Ảnh hiện tại') : '—',
        afterVal: afterMediaId ? t('Ảnh mới') : t('Gỡ ảnh'),
        changed: beforeMediaId !== afterMediaId,
        beforeMediaId,
        afterMediaId,
      });
      continue;
    }

    const beforeVal = formatDiffValue(key, beforeRaw, branchNameById, t);
    const afterVal = formatDiffValue(key, afterRaw, branchNameById, t);
    rows.push({
      field: key,
      label: t(labelKey),
      beforeVal,
      afterVal,
      changed: beforeVal !== afterVal,
    });
  }
  return rows;
}

export function parseMessage(content: string): ParsedMessage {
  const trimmed = content.trim();
  if (trimmed.startsWith(REQUEST_MORE_INFO_PREFIX)) {
    return {
      isRequestMoreInfo: true,
      text: trimmed.slice(REQUEST_MORE_INFO_PREFIX.length).trim(),
    };
  }
  return {
    isRequestMoreInfo: false,
    text: content,
  };
}

export function needsMoreInfo(req: ProfileUpdateRequestView): boolean {
  if (req.status !== 'PENDING') return false;
  const messages = req.messages ?? [];
  if (messages.length === 0) return false;
  const last = messages[messages.length - 1];
  if (last.accountId === req.requesterId) return false;
  return parseMessage(last.content).isRequestMoreInfo;
}

export function justRepliedToMoreInfo(req: ProfileUpdateRequestView): boolean {
  if (req.status !== 'PENDING') return false;
  const messages = req.messages ?? [];
  if (messages.length < 2) return false;
  const last = messages[messages.length - 1];
  if (last.accountId !== req.requesterId) return false;

  for (let i = messages.length - 2; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.accountId !== req.requesterId) {
      return parseMessage(msg.content).isRequestMoreInfo;
    }
  }
  return false;
}

export function getLatestMoreInfoMessage(req: ProfileUpdateRequestView): string | null {
  if (!needsMoreInfo(req)) return null;
  const messages = req.messages ?? [];
  const last = messages[messages.length - 1];
  return last ? parseMessage(last.content).text : null;
}

export function getApproverRole(req: ProfileUpdateRequestView): 'BRANCH_HEAD' | 'CLAN_HEAD' {
  if (req.routing?.routedToRole === 'BRANCH_HEAD' || req.routing?.routedToRole === 'CLAN_HEAD') {
    return req.routing.routedToRole;
  }
  return req.branchId ? 'BRANCH_HEAD' : 'CLAN_HEAD';
}

export function extractRequestError(err: unknown): RequestErrorState {
  if (err instanceof TypeError || (err instanceof Error && err.message === 'Failed to fetch')) {
    return { message: FEED_NETWORK_ERROR };
  }
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return { message: err.message, isConflict: true };
    }
    if (err.message) return { message: err.message };
  }
  if (err instanceof Error && err.message) {
    return { message: err.message };
  }
  return { message: 'Đã có lỗi xảy ra. Vui lòng thử lại.' };
}

export function formatRequestErrorDisplay(error: RequestErrorState, t: Translate): string {
  const translated = translateServerMessage(t, error.message);
  if (error.isConflict) {
    return t('Dữ liệu đã có thay đổi mới: {message}. Vui lòng tải lại danh sách mới nhất.', {
      message: translated,
    });
  }
  return translated;
}
