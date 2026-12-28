import { api } from './api';
import { getTodayVietnamDateKey } from './date';

export { getTodayVietnamDateKey };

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

export interface FundsSummaryView {
  fundCount: number;
  currency: 'VND';
  openingBalance: number;
  totalIncome: number;
  totalExpense: number;
  balance: number;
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

export type ContributionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ContributionListScope = 'mine' | 'managed';
export type TransactionType = 'INCOME' | 'EXPENSE';
export type HistoryStepType = 'ORIGINAL' | 'REVERSAL' | 'REPLACEMENT';

export interface ContributionReceipt {
  mediaId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
}

export interface ContributionDecision {
  approved: boolean;
  reason: string | null;
  decidedAt: string;
  decidedByName: string;
}

export interface ContributionView {
  id: string;
  campaignId: string;
  campaignName: string;
  fundId: string;
  fundName: string;
  contributorName: string;
  currency: 'VND';
  amount: number;
  transferredDate: string;
  transferContent: string | null;
  honorConsent: boolean;
  status: ContributionStatus;
  createdAt: string;
  receipts: ContributionReceipt[];
  decision: ContributionDecision | null;
  transactionId: string | null;
  canReview: boolean;
}

export interface ContributionHonorView {
  contributionId: string;
  contributorName: string;
  campaignId: string;
  campaignName: string;
  transferredDate: string;
}

export interface CreateContributionPayload {
  campaignId: string;
  amount: number;
  transferredDate: string;
  transferContent: string;
  receiptMediaIds: string[];
  honorConsent?: boolean;
}

export interface FundTransactionVoucher {
  mediaId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
}

export interface FundTransactionView {
  id: string;
  fundId: string;
  fundName: string;
  branchId: string | null;
  type: TransactionType;
  currency: 'VND';
  amount: number;
  occurredDate: string;
  description: string;
  beneficiaryName: string | null;
  contributionRequestId: string | null;
  reversesId: string | null;
  reversedById: string | null;
  adjustmentOfId: string | null;
  adjustedById: string | null;
  isReversed: boolean;
  isReversal: boolean;
  createdById: string;
  createdByName: string;
  createdAt: string;
  vouchers: FundTransactionVoucher[];
  balanceAfter?: number;
}

export interface CreateExpensePayload {
  fundId: string;
  amount: number;
  occurredDate: string;
  beneficiaryName: string;
  description: string;
  voucherMediaIds: string[];
  idempotencyKey?: string;
}

export interface ReverseFundTransactionPayload {
  reason: string;
  voucherMediaIds?: string[];
}

export interface AdjustExpensePayload {
  reason: string;
  amount: number;
  occurredDate: string;
  beneficiaryName: string;
  description: string;
  voucherMediaIds: string[];
}

export interface AdjustExpenseResponse {
  originalTransactionId: string;
  reversalTransaction: FundTransactionView;
  replacementTransaction: FundTransactionView;
  fundBalance: number;
}

export interface FundTransactionHistoryEntry {
  transaction: FundTransactionView;
  stepType: HistoryStepType;
  reason: string | null;
  actorName: string | null;
}

export interface FundTransactionHistory {
  rootTransactionId: string;
  currentTransactionId: string | null;
  entries: FundTransactionHistoryEntry[];
}

export const MAX_MONEY_AMOUNT = 999_999_999_999;
export const MAX_RECEIPTS = 5;
export const MAX_EXPENSE_VOUCHERS = 10;
export const FUND_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,39}$/;
export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const FUND_QUERY_KEYS = {
  all: ['funds'] as const,
  options: () => ['funds', 'options'] as const,
  lists: () => ['funds', 'list'] as const,
  list: (scope?: FundScope | '', branchId?: string) =>
    ['funds', 'list', scope || 'all', branchId || 'all'] as const,
  summaries: () => ['funds', 'summary'] as const,
  summary: (scope?: FundScope | '', branchId?: string) =>
    ['funds', 'summary', scope || 'all', branchId || 'all'] as const,
  campaignsRoot: () => ['funds', 'campaigns'] as const,
  campaignOptions: () => ['funds', 'campaigns', 'options'] as const,
  campaigns: (fundId?: string, status?: CampaignStatus | '') =>
    ['funds', 'campaigns', fundId || 'all', status || 'all'] as const,
  contributionsRoot: () => ['funds', 'contributions'] as const,
  contributions: (
    scope: ContributionListScope,
    status?: ContributionStatus | '',
    fundId?: string,
    campaignId?: string,
  ) =>
    [
      'funds',
      'contributions',
      scope,
      status || 'all',
      fundId || 'all',
      campaignId || 'all',
    ] as const,
  contributionDetail: (id: string) => ['funds', 'contribution', id] as const,
  honors: (campaignId?: string) => ['funds', 'honors', campaignId || 'all'] as const,
  transaction: (id: string) => ['funds', 'transaction', id] as const,
  transactionHistory: (id: string) => ['funds', 'transaction-history', id] as const,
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

export const CONTRIBUTION_STATUS_LABELS: Record<ContributionStatus, string> = {
  PENDING: 'Chờ đối chiếu',
  APPROVED: 'Đã xác nhận',
  REJECTED: 'Đã từ chối',
};

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  INCOME: 'Khoản thu',
  EXPENSE: 'Khoản chi',
};

export const HISTORY_STEP_LABELS: Record<HistoryStepType, string> = {
  ORIGINAL: 'Giao dịch gốc',
  REVERSAL: 'Bút toán đảo',
  REPLACEMENT: 'Khoản chi thay thế',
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

export function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `exp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function parsePositiveIntegerAmount(
  raw: string,
  label: string,
): { amount: number; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { amount: 0, error: `Vui lòng nhập ${label.toLowerCase()}.` };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { amount: 0, error: `${label} phải là số nguyên dương (VNĐ).` };
  }
  const amount = Number(trimmed);
  if (!Number.isSafeInteger(amount) || amount < 1) {
    return { amount: 0, error: `${label} phải lớn hơn 0.` };
  }
  if (amount > MAX_MONEY_AMOUNT) {
    return { amount: 0, error: `${label} vượt quá giới hạn cho phép.` };
  }
  return { amount };
}

export interface ContributionFormValues {
  campaignId: string;
  amount: string;
  transferredDate: string;
  transferContent: string;
  receiptMediaIds: string[];
}

export interface ContributionFormErrors {
  campaignId?: string;
  amount?: string;
  transferredDate?: string;
  transferContent?: string;
  receiptMediaIds?: string;
}

export function validateContributionForm(
  values: ContributionFormValues,
  options?: {
    todayKey?: string;
    campaignStartDate?: string | null;
    campaignEndDate?: string | null;
  },
): { valid: boolean; errors: ContributionFormErrors; parsedAmount: number } {
  const errors: ContributionFormErrors = {};
  const todayKey = options?.todayKey ?? getTodayVietnamDateKey();
  const startKey = options?.campaignStartDate ? options.campaignStartDate.slice(0, 10) : null;
  const endKey = options?.campaignEndDate ? options.campaignEndDate.slice(0, 10) : null;

  if (!values.campaignId.trim()) {
    errors.campaignId = 'Vui lòng chọn đợt huy động.';
  }

  const parsed = parsePositiveIntegerAmount(values.amount, 'Số tiền');
  if (parsed.error) errors.amount = parsed.error;

  const transferredDate = values.transferredDate.trim();
  if (!transferredDate) {
    errors.transferredDate = 'Vui lòng chọn ngày chuyển tiền.';
  } else if (!isValidCalendarDate(transferredDate)) {
    errors.transferredDate = 'Ngày chuyển tiền không hợp lệ.';
  } else if (transferredDate > todayKey) {
    errors.transferredDate = 'Ngày chuyển tiền không được ở trong tương lai.';
  } else if ((startKey && transferredDate < startKey) || (endKey && transferredDate > endKey)) {
    errors.transferredDate = 'Ngày chuyển tiền phải nằm trong thời gian của đợt huy động.';
  }

  const content = values.transferContent.trim();
  if (!content) {
    errors.transferContent = 'Vui lòng nhập nội dung chuyển tiền.';
  } else if (content.length > 500) {
    errors.transferContent = 'Nội dung chuyển tiền không được vượt quá 500 ký tự.';
  }

  const uniqueReceipts = Array.from(new Set(values.receiptMediaIds.filter(Boolean)));
  if (uniqueReceipts.length === 0) {
    errors.receiptMediaIds = 'Vui lòng đính kèm ít nhất 1 biên lai.';
  } else if (uniqueReceipts.length > MAX_RECEIPTS) {
    errors.receiptMediaIds = `Chỉ được đính kèm tối đa ${MAX_RECEIPTS} biên lai.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    parsedAmount: parsed.amount,
  };
}

export interface ExpenseFormValues {
  fundId: string;
  amount: string;
  occurredDate: string;
  beneficiaryName: string;
  description: string;
  voucherMediaIds: string[];
}

export interface ExpenseFormErrors {
  fundId?: string;
  amount?: string;
  occurredDate?: string;
  beneficiaryName?: string;
  description?: string;
  voucherMediaIds?: string;
}

export function validateExpenseForm(
  values: ExpenseFormValues,
  options?: { todayKey?: string },
): { valid: boolean; errors: ExpenseFormErrors; parsedAmount: number } {
  const errors: ExpenseFormErrors = {};
  const todayKey = options?.todayKey ?? getTodayVietnamDateKey();

  if (!values.fundId.trim()) {
    errors.fundId = 'Vui lòng chọn quỹ chi.';
  }

  const parsed = parsePositiveIntegerAmount(values.amount, 'Số tiền chi');
  if (parsed.error) errors.amount = parsed.error;

  const occurredDate = values.occurredDate.trim();
  if (!occurredDate) {
    errors.occurredDate = 'Vui lòng chọn ngày chi.';
  } else if (!isValidCalendarDate(occurredDate)) {
    errors.occurredDate = 'Ngày chi không hợp lệ.';
  } else if (occurredDate > todayKey) {
    errors.occurredDate = 'Ngày chi không được lớn hơn ngày hiện tại.';
  }

  const beneficiaryName = values.beneficiaryName.trim();
  if (!beneficiaryName) {
    errors.beneficiaryName = 'Vui lòng nhập người thụ hưởng.';
  } else if (beneficiaryName.length > 150) {
    errors.beneficiaryName = 'Người thụ hưởng không được vượt quá 150 ký tự.';
  }

  const description = values.description.trim();
  if (!description) {
    errors.description = 'Vui lòng nhập nội dung chi.';
  } else if (description.length > 1000) {
    errors.description = 'Nội dung chi không được vượt quá 1000 ký tự.';
  }

  const uniqueVouchers = Array.from(new Set(values.voucherMediaIds.filter(Boolean)));
  if (uniqueVouchers.length === 0) {
    errors.voucherMediaIds = 'Khoản chi bắt buộc có ít nhất 1 chứng từ.';
  } else if (uniqueVouchers.length > MAX_EXPENSE_VOUCHERS) {
    errors.voucherMediaIds = `Chỉ được đính kèm tối đa ${MAX_EXPENSE_VOUCHERS} chứng từ.`;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    parsedAmount: parsed.amount,
  };
}

export interface ReverseFormValues {
  reason: string;
  voucherMediaIds: string[];
}

export interface ReverseFormErrors {
  reason?: string;
  voucherMediaIds?: string;
}

export function validateReverseForm(
  values: ReverseFormValues,
): { valid: boolean; errors: ReverseFormErrors } {
  const errors: ReverseFormErrors = {};
  const reason = values.reason.trim();
  if (!reason) {
    errors.reason = 'Vui lòng nhập lý do lập bút toán đảo.';
  } else if (reason.length > 500) {
    errors.reason = 'Lý do không được vượt quá 500 ký tự.';
  }
  const uniqueVouchers = Array.from(new Set(values.voucherMediaIds.filter(Boolean)));
  if (uniqueVouchers.length > MAX_EXPENSE_VOUCHERS) {
    errors.voucherMediaIds = `Chỉ được đính kèm tối đa ${MAX_EXPENSE_VOUCHERS} chứng từ.`;
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export interface AdjustExpenseFormValues extends Omit<ExpenseFormValues, 'fundId'> {
  reason: string;
}

export interface AdjustExpenseFormErrors extends Omit<ExpenseFormErrors, 'fundId'> {
  reason?: string;
}

export function validateAdjustExpenseForm(
  values: AdjustExpenseFormValues,
  options?: { todayKey?: string },
): { valid: boolean; errors: AdjustExpenseFormErrors; parsedAmount: number } {
  const expenseResult = validateExpenseForm(
    { ...values, fundId: 'existing' },
    options,
  );
  const errors: AdjustExpenseFormErrors = { ...expenseResult.errors };
  delete (errors as ExpenseFormErrors).fundId;

  const reason = values.reason.trim();
  if (!reason) {
    errors.reason = 'Vui lòng nhập lý do điều chỉnh khoản chi.';
  } else if (reason.length > 500) {
    errors.reason = 'Lý do không được vượt quá 500 ký tự.';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    parsedAmount: expenseResult.parsedAmount,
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

  getFundsSummary(params?: {
    scope?: FundScope;
    branchId?: string;
  }): Promise<FundsSummaryView> {
    const search = new URLSearchParams();
    if (params?.scope) search.set('scope', params.scope);
    if (params?.branchId) search.set('branchId', params.branchId);
    const qs = search.toString();
    return api<FundsSummaryView>(`/funds/summary${qs ? `?${qs}` : ''}`);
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

  // --- Đóng góp & đối chiếu ---
  listContributions(params?: {
    scope?: ContributionListScope;
    status?: ContributionStatus;
    fundId?: string;
    campaignId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<ContributionView>> {
    const search = new URLSearchParams();
    if (params?.scope) search.set('scope', params.scope);
    if (params?.status) search.set('status', params.status);
    if (params?.fundId) search.set('fundId', params.fundId);
    if (params?.campaignId) search.set('campaignId', params.campaignId);
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<PaginatedResult<ContributionView>>(`/contributions${qs ? `?${qs}` : ''}`);
  },

  getContribution(id: string): Promise<ContributionView> {
    return api<ContributionView>(`/contributions/${encodeURIComponent(id)}`);
  },

  createContribution(payload: CreateContributionPayload): Promise<ContributionView> {
    return api<ContributionView>('/contributions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  approveContribution(id: string): Promise<ContributionView> {
    return api<ContributionView>(`/contributions/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  rejectContribution(id: string, reason: string): Promise<ContributionView> {
    return api<ContributionView>(`/contributions/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  updateHonorConsent(id: string, honorConsent: boolean): Promise<ContributionView> {
    return api<ContributionView>(`/contributions/${encodeURIComponent(id)}/honor-consent`, {
      method: 'PATCH',
      body: JSON.stringify({ honorConsent }),
    });
  },

  listHonors(params?: {
    campaignId?: string;
    cursor?: string;
    limit?: number;
  }): Promise<PaginatedResult<ContributionHonorView>> {
    const search = new URLSearchParams();
    if (params?.campaignId) search.set('campaignId', params.campaignId);
    if (params?.cursor) search.set('cursor', params.cursor);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return api<PaginatedResult<ContributionHonorView>>(
      `/contributions/honors${qs ? `?${qs}` : ''}`,
    );
  },

  // --- Khoản chi, bút toán đảo & điều chỉnh ---
  createExpense(
    payload: CreateExpensePayload,
    idempotencyKey?: string,
  ): Promise<FundTransactionView> {
    const headers: Record<string, string> = {};
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    return api<FundTransactionView>('/fund-transactions/expenses', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  },

  getTransaction(id: string): Promise<FundTransactionView> {
    return api<FundTransactionView>(`/fund-transactions/${encodeURIComponent(id)}`);
  },

  getTransactionHistory(id: string): Promise<FundTransactionHistory> {
    return api<FundTransactionHistory>(`/fund-transactions/${encodeURIComponent(id)}/history`);
  },

  reverseTransaction(
    id: string,
    payload: ReverseFundTransactionPayload,
  ): Promise<FundTransactionView> {
    return api<FundTransactionView>(`/fund-transactions/${encodeURIComponent(id)}/reverse`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  adjustExpense(id: string, payload: AdjustExpensePayload): Promise<AdjustExpenseResponse> {
    return api<AdjustExpenseResponse>(`/fund-transactions/${encodeURIComponent(id)}/adjust`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
