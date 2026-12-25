import { api } from './api';

export type FundScope = 'CLAN' | 'BRANCH';
export type CampaignStatus = 'UPCOMING' | 'OPEN' | 'ENDED' | 'CLOSED';

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export interface FundView {
  id: string;
  code: string;
  name: string;
  purpose: string | null;
  scope: FundScope;
  branchId: string | null;
  branchName: string | null;
  currency: 'VND';
  balance: number;
  openingBalance: number;
  totalIncome: number;
  totalExpense: number;
  version: number;
  canManage: boolean;
}

export interface CampaignView {
  id: string;
  fundId: string;
  fundName: string;
  branchId: string | null;
  name: string;
  purpose: string | null;
  audience: string | null;
  currency: 'VND';
  targetAmount: number | null;
  raisedAmount: number;
  contributionCount: number;
  startDate: string | null;
  endDate: string | null;
  status: CampaignStatus;
  closedAt: string | null;
  version: number;
  canManage: boolean;
}

export interface CreateFundPayload {
  code: string;
  name: string;
  purpose: string;
  scope: FundScope;
  branchId?: string | null;
}

/** Phạm vi và số dư không bao giờ được sửa thủ công. */
export interface UpdateFundPayload {
  code?: string;
  name?: string;
  purpose?: string;
  expectedVersion: number;
}

export interface CreateCampaignPayload {
  fundId: string;
  name: string;
  purpose?: string | null;
  audience?: string | null;
  targetAmount: number;
  startDate: string;
  endDate: string;
}

export interface UpdateCampaignPayload {
  name?: string;
  purpose?: string | null;
  audience?: string | null;
  targetAmount?: number;
  startDate?: string;
  endDate?: string;
  expectedVersion: number;
}

export interface CloseCampaignPayload {
  reason?: string;
}

export const MAX_MONEY_AMOUNT = 999_999_999_999;
export const FUND_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const FUND_QUERY_KEYS = {
  all: ['funds'] as const,
  options: () => ['funds', 'options'] as const,
  lists: () => ['funds', 'list'] as const,
  list: (scope?: FundScope | '', branchId?: string) =>
    ['funds', 'list', scope || 'all', branchId || 'all'] as const,
  campaignsRoot: () => ['funds', 'campaigns'] as const,
  campaigns: (fundId?: string, status?: CampaignStatus | '') =>
    ['funds', 'campaigns', fundId || 'all', status || 'all'] as const,
};

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  OPEN: 'Đang mở',
  UPCOMING: 'Sắp diễn ra',
  ENDED: 'Đã hết hạn',
  CLOSED: 'Đã đóng',
};

export const FUND_SCOPE_LABELS: Record<FundScope, string> = {
  CLAN: 'Toàn họ',
  BRANCH: 'Theo chi',
};

export function formatVnd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function formatIsoDateVi(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const part = isoDate.slice(0, 10);
  if (!ISO_DATE_REGEX.test(part)) return isoDate;
  const [y, m, d] = part.split('-');
  return `${d}/${m}/${y}`;
}

export function getTodayVietnamDateKey(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function isClosingCampaignEarly(
  campaign: Pick<CampaignView, 'endDate'> & { status?: CampaignStatus },
  todayKey: string = getTodayVietnamDateKey(),
): boolean {
  if (campaign.status === 'CLOSED' || campaign.status === 'ENDED') return false;
  if (!campaign.endDate) return true;
  return todayKey <= campaign.endDate.slice(0, 10);
}

export function computeCampaignProgressPercent(
  raisedAmount: number,
  targetAmount: number | null,
): number {
  if (!targetAmount || targetAmount <= 0 || raisedAmount <= 0) return 0;
  return Math.min(100, Math.round((raisedAmount / targetAmount) * 100));
}

function isValidCalendarDate(dateKey: string): boolean {
  if (!ISO_DATE_REGEX.test(dateKey)) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface FundFormValues {
  code: string;
  name: string;
  purpose: string;
  scope: FundScope;
  branchId: string;
}

export interface FundFormErrors {
  code?: string;
  name?: string;
  purpose?: string;
  branchId?: string;
}

export function validateFundForm(
  values: FundFormValues,
  options: { isEdit: boolean },
): { valid: boolean; errors: FundFormErrors; normalizedCode: string } {
  const errors: FundFormErrors = {};
  const normalizedCode = values.code.trim().toUpperCase();
  const name = values.name.trim();
  const purpose = values.purpose.trim();

  if (!normalizedCode) {
    errors.code = 'Vui lòng nhập mã quỹ.';
  } else if (!FUND_CODE_REGEX.test(normalizedCode)) {
    errors.code = 'Mã quỹ gồm 2–40 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới.';
  }

  if (!name) {
    errors.name = 'Vui lòng nhập tên quỹ.';
  } else if (name.length > 200) {
    errors.name = 'Tên quỹ không được vượt quá 200 ký tự.';
  }

  if (!purpose) {
    errors.purpose = 'Vui lòng nhập mục đích quỹ.';
  } else if (purpose.length > 1000) {
    errors.purpose = 'Mục đích quỹ không được vượt quá 1000 ký tự.';
  }

  if (!options.isEdit && values.scope === 'BRANCH' && !values.branchId.trim()) {
    errors.branchId = 'Vui lòng chọn chi phái áp dụng cho quỹ chi.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    normalizedCode,
  };
}

export interface CampaignFormValues {
  fundId: string;
  name: string;
  purpose: string;
  audience: string;
  targetAmount: string;
  startDate: string;
  endDate: string;
}

export interface CampaignFormErrors {
  fundId?: string;
  name?: string;
  purpose?: string;
  audience?: string;
  targetAmount?: string;
  startDate?: string;
  endDate?: string;
}

export function validateCampaignForm(
  values: CampaignFormValues,
  options: { isEdit: boolean; todayKey?: string; originalEndDate?: string | null },
): { valid: boolean; errors: CampaignFormErrors; parsedTargetAmount: number } {
  const errors: CampaignFormErrors = {};
  const todayKey = options.todayKey ?? getTodayVietnamDateKey();
  const originalEndKey = options.originalEndDate ? options.originalEndDate.slice(0, 10) : null;
  const name = values.name.trim();
  const purpose = values.purpose.trim();
  const audience = values.audience.trim();
  const rawTarget = values.targetAmount.trim();
  const startDate = values.startDate.trim();
  const endDate = values.endDate.trim();

  if (!options.isEdit && !values.fundId.trim()) {
    errors.fundId = 'Vui lòng chọn quỹ áp dụng.';
  }

  if (!name) {
    errors.name = 'Vui lòng nhập tên đợt huy động.';
  } else if (name.length > 200) {
    errors.name = 'Tên đợt huy động không được vượt quá 200 ký tự.';
  }

  if (purpose.length > 2000) {
    errors.purpose = 'Nội dung đợt huy động không được vượt quá 2000 ký tự.';
  }

  if (audience.length > 300) {
    errors.audience = 'Đối tượng vận động không được vượt quá 300 ký tự.';
  }

  let parsedTargetAmount = 0;
  if (!rawTarget) {
    errors.targetAmount = 'Vui lòng nhập mục tiêu số tiền.';
  } else if (!/^\d+$/.test(rawTarget)) {
    errors.targetAmount = 'Mục tiêu phải là số nguyên dương (VNĐ).';
  } else {
    parsedTargetAmount = Number(rawTarget);
    if (!Number.isSafeInteger(parsedTargetAmount) || parsedTargetAmount < 1) {
      errors.targetAmount = 'Mục tiêu phải lớn hơn 0.';
    } else if (parsedTargetAmount > MAX_MONEY_AMOUNT) {
      errors.targetAmount = 'Mục tiêu vượt quá giới hạn cho phép.';
    }
  }

  if (!startDate) {
    errors.startDate = 'Vui lòng chọn ngày bắt đầu.';
  } else if (!isValidCalendarDate(startDate)) {
    errors.startDate = 'Ngày bắt đầu không hợp lệ.';
  }

  if (!endDate) {
    errors.endDate = 'Vui lòng chọn ngày kết thúc.';
  } else if (!isValidCalendarDate(endDate)) {
    errors.endDate = 'Ngày kết thúc không hợp lệ.';
  } else if (startDate && isValidCalendarDate(startDate) && endDate < startDate) {
    errors.endDate = 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.';
  } else if ((!options.isEdit || endDate !== originalEndKey) && endDate < todayKey) {
    errors.endDate = 'Ngày kết thúc không được ở trong quá khứ.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    parsedTargetAmount,
  };
}

export const fundsApi = {
  listFunds(params?: {
    scope?: FundScope;
    branchId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<FundView>> {
    const search = new URLSearchParams();
    if (params?.scope) search.set('scope', params.scope);
    if (params?.branchId) search.set('branchId', params.branchId);
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<PaginatedResult<FundView>>(`/funds${qs ? `?${qs}` : ''}`);
  },

  getFund(id: string): Promise<FundView> {
    return api<FundView>(`/funds/${encodeURIComponent(id)}`);
  },

  createFund(payload: CreateFundPayload): Promise<FundView> {
    return api<FundView>('/funds', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateFund(id: string, payload: UpdateFundPayload): Promise<FundView> {
    return api<FundView>(`/funds/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  listCampaigns(params?: {
    fundId?: string;
    status?: CampaignStatus;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<CampaignView>> {
    const search = new URLSearchParams();
    if (params?.fundId) search.set('fundId', params.fundId);
    if (params?.status) search.set('status', params.status);
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<PaginatedResult<CampaignView>>(`/campaigns${qs ? `?${qs}` : ''}`);
  },

  getCampaign(id: string): Promise<CampaignView> {
    return api<CampaignView>(`/campaigns/${encodeURIComponent(id)}`);
  },

  createCampaign(payload: CreateCampaignPayload): Promise<CampaignView> {
    return api<CampaignView>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCampaign(id: string, payload: UpdateCampaignPayload): Promise<CampaignView> {
    return api<CampaignView>(`/campaigns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  closeCampaign(id: string, payload: CloseCampaignPayload = {}): Promise<CampaignView> {
    return api<CampaignView>(`/campaigns/${encodeURIComponent(id)}/close`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
