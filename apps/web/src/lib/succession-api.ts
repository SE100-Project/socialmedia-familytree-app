import { api } from './api';
import { getTodayVietnamDateKey } from './date';
import { ISO_DATE_REGEX, UUID_REGEX } from './funds-api';
import type { CalendarType } from './genealogy-api';

export interface SuccessionBranchHead {
  roleAssignmentId: string;
  branchId: string;
  branchName: string;
  accountId: string;
}

export interface SuccessionPreviousClanHead {
  roleAssignmentId: string;
  accountId: string;
  profileId: string | null;
  fullName: string | null;
  status: 'ALIVE' | 'DECEASED' | 'REMOVED' | null;
  roleValidTo: string | null;
}

export interface SuccessionContext {
  clanId: string;
  clanName: string;
  previousClanHead: SuccessionPreviousClanHead | null;
  activeBranchHeads: SuccessionBranchHead[];
  activeBranchHeadCount: number;
  requiredAgreements: number;
  requiresFallback: boolean;
}

export interface TransferClanHeadPayload {
  successorProfileId: string;
  agreedBranchIds?: string[];
  evidenceNote?: string;
  fallbackNoBranchHeads?: boolean;
  deathDate?: string;
  deathCalendar?: CalendarType;
  burialPlace?: string;
}

export interface TransferClanHeadResult {
  clanId: string;
  mode: 'BRANCH_HEAD_CONSENSUS' | 'NO_ACTIVE_BRANCH_HEADS_FALLBACK';
  newClanHeadRoleId: string;
  newClanHeadAccountId: string;
  newClanHeadProfileId: string;
  previousClanHeadAccountId: string | null;
  previousClanHeadProfileId: string | null;
  denominator: number;
  agreedBranchIds: string[];
  closedSuccessorBranchHeadRoleIds: string[];
  oldClanHeadMarkedDeceased: boolean;
  notifiedCount: number;
}

export const SUCCESSION_QUERY_KEYS = {
  all: ['succession'] as const,
  context: (clanId: string) => ['succession', 'context', clanId] as const,
};

function isValidCalendarDate(dateKey: string): boolean {
  if (!ISO_DATE_REGEX.test(dateKey)) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface TransferClanHeadFormValues {
  successorProfileId: string;
  agreedBranchIds: string[];
  evidenceNote: string;
  deathDate: string;
  deathCalendar: CalendarType | '';
  burialPlace: string;
}

export interface TransferClanHeadFormErrors {
  successorProfileId?: string;
  agreedBranchIds?: string;
  evidenceNote?: string;
  deathDate?: string;
  deathCalendar?: string;
  burialPlace?: string;
  general?: string;
}

export function validateTransferClanHeadForm(
  values: TransferClanHeadFormValues,
  context: SuccessionContext,
  options?: {
    actorProfileId?: string | null;
    todayKey?: string;
  },
): { valid: boolean; errors: TransferClanHeadFormErrors } {
  const errors: TransferClanHeadFormErrors = {};
  const todayKey = options?.todayKey ?? getTodayVietnamDateKey();
  const prevHead = context.previousClanHead;

  if (!prevHead) {
    errors.general = 'Dòng họ chưa có Trưởng họ tiền nhiệm để thực hiện chuyển giao quyền.';
  } else if (!context.requiresFallback && prevHead.status !== 'DECEASED' && prevHead.status !== 'REMOVED') {
    errors.general =
      'Trưởng họ tiền nhiệm chưa được ghi nhận qua đời. Vui lòng hoàn tất ghi nhận qua đời trước khi chuyển quyền.';
  } else if (!prevHead.profileId) {
    errors.general =
      'Không tìm thấy hồ sơ liên kết với Trưởng họ tiền nhiệm; không thể xác minh tình trạng qua đời.';
  }

  const successorId = values.successorProfileId.trim();
  if (!successorId) {
    errors.successorProfileId = 'Vui lòng chọn hoặc nhập mã hồ sơ người kế nhiệm.';
  } else if (!UUID_REGEX.test(successorId)) {
    errors.successorProfileId = 'Mã hồ sơ người kế nhiệm phải đúng định dạng mã định danh hợp lệ.';
  } else if (options?.actorProfileId && successorId === options.actorProfileId) {
    errors.successorProfileId = 'Kỹ thuật viên không được tự chuyển quyền Trưởng họ cho chính mình.';
  } else if (prevHead?.profileId && successorId === prevHead.profileId) {
    errors.successorProfileId = 'Người kế nhiệm không thể là chính Trưởng họ tiền nhiệm.';
  }

  const evidenceNote = values.evidenceNote.trim();
  if (evidenceNote.length > 1000) {
    errors.evidenceNote = 'Căn cứ biên bản không được vượt quá 1000 ký tự.';
  }

  if (context.requiresFallback) {
    if (!evidenceNote) {
      errors.evidenceNote = 'Vui lòng nhập căn cứ biên bản họp họ cho trường hợp không còn Trưởng chi đương nhiệm.';
    }
    if (prevHead?.status === 'ALIVE') {
      const deathDate = values.deathDate.trim();
      if (!deathDate) {
        errors.deathDate = 'Vui lòng nhập ngày mất của Trưởng họ tiền nhiệm.';
      } else if (!isValidCalendarDate(deathDate)) {
        errors.deathDate = 'Ngày mất không hợp lệ.';
      } else if (deathDate > todayKey) {
        errors.deathDate = 'Ngày mất không được ở trong tương lai.';
      }
      if (values.deathCalendar !== 'SOLAR' && values.deathCalendar !== 'LUNAR') {
        errors.deathCalendar = 'Vui lòng chọn loại lịch ngày mất (Dương lịch hoặc Âm lịch).';
      }
      if (values.burialPlace.trim().length > 200) {
        errors.burialPlace = 'Nơi an táng không được vượt quá 200 ký tự.';
      }
    }
  } else {
    const validBranchIds = new Set(context.activeBranchHeads.map((b) => b.branchId));
    const uniqueAgreed = Array.from(new Set(values.agreedBranchIds)).filter((id) =>
      validBranchIds.has(id),
    );
    if (uniqueAgreed.length < context.requiredAgreements) {
      errors.agreedBranchIds = `Cần tối thiểu ${context.requiredAgreements}/${context.activeBranchHeadCount} Trưởng chi đương nhiệm đồng ý (quá nửa).`;
    }
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

export const successionApi = {
  getContext(clanId: string): Promise<SuccessionContext> {
    return api<SuccessionContext>(`/clans/${encodeURIComponent(clanId)}/succession-context`);
  },

  transferClanHead(
    clanId: string,
    payload: TransferClanHeadPayload,
  ): Promise<TransferClanHeadResult> {
    return api<TransferClanHeadResult>(`/clans/${encodeURIComponent(clanId)}/transfer-clan-head`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
