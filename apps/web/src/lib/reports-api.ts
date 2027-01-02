import { api, ApiError, getToken, isMockMode, sanitizeUiMessage, setToken } from './api';
import { getTodayVietnamDateKey } from './date';
import type { FundScope, PaginatedResult } from './funds-api';

export type ReportPeriodPreset = 'this_month' | 'this_quarter' | 'this_year' | 'last_year';
export type ContributionGroupBy = 'person';

export interface FinancialReportQuery {
  from: string;
  to: string;
  fundId?: string;
}

export interface FundFinancialReportItem {
  fundId: string;
  code: string;
  name: string;
  scope: FundScope;
  branchName: string | null;
  openingBalance: number;
  totalIncome: number;
  incomeFromReversals: number;
  totalExpense: number;
  expenseFromReversals: number;
  closingBalance: number;
  transactionCount: number;
}

export interface FinancialReportResponse {
  from: string;
  to: string;
  generatedAt: string;
  currency: 'VND';
  funds: FundFinancialReportItem[];
}

export interface ContributionReportQuery {
  groupBy?: ContributionGroupBy;
  fundId?: string;
  campaignId?: string;
  contributorId?: string;
  from?: string;
  to?: string;
}

export interface ContributionReportItemsQuery extends ContributionReportQuery {
  cursor?: string;
  limit?: number;
}

export interface ContributorTotalItem {
  contributorId: string;
  contributorName: string;
  branchName: string | null;
  generation: number | null;
  totalAmount: number;
  contributionCount: number;
}

export interface ContributionReportResponse {
  groupBy: ContributionGroupBy;
  generatedAt: string;
  currency: 'VND';
  totalAmount: number;
  contributionCount: number;
  contributors: ContributorTotalItem[];
}

export interface ContributionReportItem {
  contributionId: string;
  transactionId: string;
  contributorId: string;
  contributorName: string;
  fundId: string;
  fundName: string;
  campaignId: string;
  campaignName: string;
  transferredDate: string;
  amount: number;
}

export type EngagementScope = 'ALL' | 'TOAN_HO' | 'TRONG_CHI';

export interface EngagementReportQuery {
  year?: number;
  fromMonth?: string;
  toMonth?: string;
  scope?: EngagementScope;
  branchId?: string;
}

export interface EngagementTotals {
  postCount: number;
  commentCount: number;
  reactionCount: number;
  totalInteractions: number;
}

export interface EngagementMonthPoint extends EngagementTotals {
  month: string;
  label: string;
}

export interface EngagementCategorySummary extends EngagementTotals {
  category: string;
  categoryLabel: string;
}

export interface EngagementReportResponse {
  clanId: string;
  scope: EngagementScope;
  branchId: string | null;
  branchName: string | null;
  fromMonth: string;
  toMonth: string;
  totals: EngagementTotals;
  months: EngagementMonthPoint[];
  byCategory: EngagementCategorySummary[];
  countingRule: string;
  note: string;
  generatedAt: string;
}

export type DemographicScope = 'CLAN' | 'BRANCH';
export type DemographicStatusFilter = 'ALL' | 'ALIVE' | 'DECEASED';
export type DemographicGenderBucket = 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';

export interface DemographicReportQuery {
  scope?: DemographicScope;
  branchId?: string;
  status?: DemographicStatusFilter;
  year?: number;
}

export interface DemographicScopeTotals {
  totalOfficial: number;
  aliveCount: number;
  deceasedCount: number;
  removedCount: number;
}

export interface DemographicSummary {
  totalProfiles: number;
  aliveCount: number;
  deceasedCount: number;
  removedCount: number;
  linkedAccountCount: number;
  unlinkedProfileCount: number;
  branchCount: number;
  maxGeneration: number;
  unknownGenerationCount: number;
}

export interface DemographicGenderGroup {
  gender: DemographicGenderBucket;
  label: string;
  count: number;
  aliveCount: number;
  deceasedCount: number;
  percentage: number;
}

export interface DemographicGenerationGroup {
  generation: number | null;
  label: string;
  count: number;
  maleCount: number;
  femaleCount: number;
  otherCount: number;
  aliveCount: number;
  deceasedCount: number;
}

export interface DemographicBranchGroup {
  branchId: string | null;
  branchName: string;
  count: number;
  maleCount: number;
  femaleCount: number;
  otherCount: number;
  aliveCount: number;
  deceasedCount: number;
  linkedAccountCount: number;
  unlinkedProfileCount: number;
}

export interface DemographicMonthChange {
  month: string;
  label: string;
  birthCount: number;
  marriageCount: number;
}

export interface DemographicBirthItem {
  profileId: string;
  fullName: string;
  gender: string;
  birthDate: string;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  status: string;
  hasAccount: boolean;
}

export interface DemographicMarriageSpouse {
  profileId: string | null;
  fullName: string;
  gender: string | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  status: string;
  isAnonymous: boolean;
}

export interface DemographicMarriageItem {
  relationshipId: string;
  marriageDate: string;
  spouseA: DemographicMarriageSpouse;
  spouseB: DemographicMarriageSpouse;
}

export interface DemographicChanges {
  year: number;
  yearDefaulted: boolean;
  birthCount: number;
  hiddenBirthCount: number;
  marriageCount: number;
  deathCount: number;
  missingBirthDateCount: number;
  missingMarriageDateCount: number;
  missingDeathDateCount: number;
  birthsTruncated: boolean;
  marriagesTruncated: boolean;
  byMonth: DemographicMonthChange[];
  births: DemographicBirthItem[];
  marriages: DemographicMarriageItem[];
}

export interface DemographicReportResponse {
  clanId: string;
  scope: DemographicScope;
  scopeLabel: string;
  branchId: string | null;
  branchName: string | null;
  managedBranchIds: string[];
  statusFilter: DemographicStatusFilter;
  year: number;
  yearDefaulted: boolean;
  scopeTotals: DemographicScopeTotals;
  summary: DemographicSummary;
  byGender: DemographicGenderGroup[];
  byGeneration: DemographicGenerationGroup[];
  byBranch: DemographicBranchGroup[];
  changes: DemographicChanges;
  countingRule: string;
  generatedAt: string;
}

export const REPORT_QUERY_KEYS = {
  all: ['reports'] as const,
  financial: (query: FinancialReportQuery) =>
    ['reports', 'financial', query.from, query.to, query.fundId ?? ''] as const,
  contributions: (query: ContributionReportQuery) =>
    [
      'reports',
      'contributions',
      query.groupBy ?? 'person',
      query.fundId ?? '',
      query.campaignId ?? '',
      query.contributorId ?? '',
      query.from ?? '',
      query.to ?? '',
    ] as const,
  contributionItems: (query: Omit<ContributionReportItemsQuery, 'cursor'>) =>
    [
      'reports',
      'contribution-items',
      query.groupBy ?? 'person',
      query.fundId ?? '',
      query.campaignId ?? '',
      query.contributorId ?? '',
      query.from ?? '',
      query.to ?? '',
      query.limit ?? 20,
    ] as const,
  engagement: (query: EngagementReportQuery) =>
    [
      'reports',
      'engagement',
      query.year ?? '',
      query.fromMonth ?? '',
      query.toMonth ?? '',
      query.scope ?? 'ALL',
      query.branchId ?? '',
    ] as const,
  demographics: (query: DemographicReportQuery) =>
    [
      'reports',
      'demographics',
      query.scope ?? '',
      query.branchId ?? '',
      query.status ?? 'ALL',
      query.year ?? '',
    ] as const,
};

export function buildDemographicReportSearchParams(
  query: DemographicReportQuery = {},
): URLSearchParams {
  const search = new URLSearchParams();
  if (query.scope) search.set('scope', query.scope);
  if (query.branchId?.trim()) search.set('branchId', query.branchId.trim());
  if (query.status) search.set('status', query.status);
  if (typeof query.year === 'number' && Number.isFinite(query.year)) {
    search.set('year', String(query.year));
  }
  return search;
}

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(dateKey: string): boolean {
  if (!DATE_KEY_REGEX.test(dateKey)) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function getLastDayOfMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function getReportPeriodRange(
  preset: ReportPeriodPreset,
  now: Date = new Date(),
): { from: string; to: string } {
  const todayKey = getTodayVietnamDateKey(now);
  const [year, month] = todayKey.split('-').map(Number);

  switch (preset) {
    case 'this_month': {
      const lastDay = getLastDayOfMonth(year, month);
      return {
        from: `${year}-${pad2(month)}-01`,
        to: `${year}-${pad2(month)}-${pad2(lastDay)}`,
      };
    }
    case 'this_quarter': {
      const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      const qEndMonth = qStartMonth + 2;
      const lastDay = getLastDayOfMonth(year, qEndMonth);
      return {
        from: `${year}-${pad2(qStartMonth)}-01`,
        to: `${year}-${pad2(qEndMonth)}-${pad2(lastDay)}`,
      };
    }
    case 'this_year':
      return {
        from: `${year}-01-01`,
        to: `${year}-12-31`,
      };
    case 'last_year': {
      const prevYear = year - 1;
      return {
        from: `${prevYear}-01-01`,
        to: `${prevYear}-12-31`,
      };
    }
  }
}

export function validateReportDateRange(
  from: string,
  to: string,
  options: { required?: boolean } = {},
): string | null {
  const f = from.trim();
  const t = to.trim();

  if (options.required) {
    if (!f || !t) {
      return 'Vui lòng chọn đầy đủ ngày đầu kỳ và ngày cuối kỳ.';
    }
  }

  if (f && !isValidCalendarDate(f)) {
    return 'Ngày đầu kỳ không hợp lệ (định dạng YYYY-MM-DD).';
  }
  if (t && !isValidCalendarDate(t)) {
    return 'Ngày cuối kỳ không hợp lệ (định dạng YYYY-MM-DD).';
  }
  if (f && t && f > t) {
    return 'Ngày đầu kỳ không được lớn hơn ngày cuối kỳ.';
  }
  return null;
}

export function buildFinancialReportSearchParams(query: FinancialReportQuery): URLSearchParams {
  const search = new URLSearchParams();
  search.set('from', query.from.trim());
  search.set('to', query.to.trim());
  if (query.fundId?.trim()) search.set('fundId', query.fundId.trim());
  return search;
}

export function buildContributionReportSearchParams(
  query: ContributionReportItemsQuery,
): URLSearchParams {
  const search = new URLSearchParams();
  search.set('groupBy', query.groupBy ?? 'person');
  if (query.fundId?.trim()) search.set('fundId', query.fundId.trim());
  if (query.campaignId?.trim()) search.set('campaignId', query.campaignId.trim());
  if (query.contributorId?.trim()) search.set('contributorId', query.contributorId.trim());
  if (query.from?.trim()) search.set('from', query.from.trim());
  if (query.to?.trim()) search.set('to', query.to.trim());
  if (query.cursor?.trim()) search.set('cursor', query.cursor.trim());
  if (typeof query.limit === 'number' && Number.isFinite(query.limit)) {
    search.set('limit', String(query.limit));
  }
  return search;
}

function extractFileNameFromDisposition(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = disposition.match(/filename="([^"]+)"/i) ?? disposition.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }
  return fallback;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

const CSV_EXPORT_TIMEOUT_MS = 30_000;

/**
 * Tải báo cáo CSV bằng fetch có header Authorization rồi lưu qua Blob.
 * Không dùng thẻ liên kết trực tiếp để tránh lộ token trên URL hoặc lỗi 401.
 */
export async function downloadReportCsv(
  path: string,
  fallbackFileName: string,
): Promise<{ fileName: string }> {
  if (isMockMode()) {
    const file = await api<{ fileName: string; content: string }>(path);
    const fileName = file.fileName || fallbackFileName;
    const blob = new Blob([file.content], { type: 'text/csv; charset=utf-8' });
    triggerBlobDownload(blob, fileName);
    return { fileName };
  }

  const requestToken = getToken();
  const headers: Record<string, string> = {};
  if (requestToken) {
    headers['Authorization'] = `Bearer ${requestToken}`;
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, CSV_EXPORT_TIMEOUT_MS);

  try {
    const res = await fetch(`/api${path}`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      if (res.status === 401 && requestToken !== null && getToken() === requestToken) {
        setToken(null);
      }
      let message = `Không thể xuất báo cáo (HTTP ${res.status}).`;
      let code: string | undefined;
      try {
        const body = (await res.json()) as { message?: string | string[]; code?: string };
        if (Array.isArray(body.message) && body.message.length > 0) {
          message = body.message.join(' ');
        } else if (typeof body.message === 'string' && body.message.trim()) {
          message = body.message;
        }
        code = body.code;
      } catch {
        if (res.statusText) {
          message = `${message} ${res.statusText}`;
        }
      }
      throw new ApiError(sanitizeUiMessage(message), res.status, code);
    }

    const fileName = extractFileNameFromDisposition(
      res.headers.get('Content-Disposition'),
      fallbackFileName,
    );
    const blob = await res.blob();
    triggerBlobDownload(blob, fileName);
    return { fileName };
  } catch (err) {
    if (timedOut) {
      throw new ApiError('Xuất báo cáo quá thời gian chờ. Vui lòng thử lại.', 408);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export const reportsApi = {
  getFinancialReport(
    query: FinancialReportQuery,
    signal?: AbortSignal,
  ): Promise<FinancialReportResponse> {
    const qs = buildFinancialReportSearchParams(query).toString();
    return api<FinancialReportResponse>(`/reports/financial?${qs}`, { signal });
  },

  exportFinancialCsv(query: FinancialReportQuery): Promise<{ fileName: string }> {
    const search = buildFinancialReportSearchParams(query);
    search.set('format', 'csv');
    return downloadReportCsv(`/reports/financial/export?${search.toString()}`, 'bao-cao-tai-chinh.csv');
  },

  getContributionReport(
    query: ContributionReportQuery,
    signal?: AbortSignal,
  ): Promise<ContributionReportResponse> {
    const qs = buildContributionReportSearchParams(query).toString();
    return api<ContributionReportResponse>(`/reports/contributions?${qs}`, { signal });
  },

  listContributionItems(
    query: ContributionReportItemsQuery,
    signal?: AbortSignal,
  ): Promise<PaginatedResult<ContributionReportItem>> {
    const qs = buildContributionReportSearchParams(query).toString();
    return api<PaginatedResult<ContributionReportItem>>(`/reports/contributions/items?${qs}`, {
      signal,
    });
  },

  exportContributionCsv(query: ContributionReportQuery): Promise<{ fileName: string }> {
    const search = buildContributionReportSearchParams(query);
    search.set('format', 'csv');
    return downloadReportCsv(
      `/reports/contributions/export?${search.toString()}`,
      'bao-cao-dong-gop.csv',
    );
  },

  getEngagementReport(
    query: EngagementReportQuery = {},
    signal?: AbortSignal,
  ): Promise<EngagementReportResponse> {
    const qs = new URLSearchParams();
    if (query.year !== undefined) qs.set('year', String(query.year));
    if (query.fromMonth) qs.set('fromMonth', query.fromMonth);
    if (query.toMonth) qs.set('toMonth', query.toMonth);
    if (query.scope) qs.set('scope', query.scope);
    if (query.branchId) qs.set('branchId', query.branchId);
    const queryString = qs.toString();
    return api<EngagementReportResponse>(
      `/reports/engagement${queryString ? `?${queryString}` : ''}`,
      { signal },
    );
  },

  getDemographicReport(
    query: DemographicReportQuery = {},
    signal?: AbortSignal,
  ): Promise<DemographicReportResponse> {
    const queryString = buildDemographicReportSearchParams(query).toString();
    return api<DemographicReportResponse>(
      `/reports/demographics${queryString ? `?${queryString}` : ''}`,
      { signal },
    );
  },

  exportDemographicCsv(query: DemographicReportQuery = {}): Promise<{ fileName: string }> {
    const search = buildDemographicReportSearchParams(query);
    search.set('format', 'csv');
    return downloadReportCsv(
      `/reports/demographics/export?${search.toString()}`,
      'bao-cao-nhan-khau.csv',
    );
  },
};
