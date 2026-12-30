import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Award,
  Calendar,
  Flag,
  HeartHandshake,
  Info,
  Lock,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ContributionModal } from '../components/funds/ContributionModal';
import { ContributionsSection } from '../components/funds/ContributionsSection';
import { ExpenseModal } from '../components/funds/ExpenseModal';
import { ExpensesSection, type RecentTransactionItem } from '../components/funds/ExpensesSection';
import { HonorsModal } from '../components/funds/HonorsModal';
import { TransactionDetailModal } from '../components/funds/TransactionDetailModal';
import {
  Button,
  FormField,
  Input,
  Modal,
  Tabs,
  tabPanelProps,
  useToast,
} from '../components/ui';
import { ApiError } from '../lib/api';
import {
  CAMPAIGN_STATUS_LABELS,
  computeCampaignProgressPercent,
  formatIsoDateVi,
  formatVnd,
  FUND_QUERY_KEYS,
  FUND_SCOPE_LABELS,
  fundsApi,
  getTodayVietnamDateKey,
  isClosingCampaignEarly,
  validateCampaignForm,
  validateFundForm,
  type CampaignFormErrors,
  type CampaignFormValues,
  type CampaignStatus,
  type CampaignView,
  type ContributionListScope,
  type FundFormErrors,
  type FundFormValues,
  type FundScope,
  type FundTransactionView,
  type FundView,
} from '../lib/funds-api';
import { genealogyApi } from '../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { useCreateIntent } from '../lib/use-create-intent';

type FundsTab = 'funds' | 'campaigns' | 'contributions' | 'expenses';
const RECENT_TX_LIMIT = 15;

const PAGE_LIMIT = 20;

const CAMPAIGN_BADGE_CLASS: Record<CampaignStatus, string> = {
  OPEN: 'badge-success',
  UPCOMING: 'badge-info',
  ENDED: 'badge-accent',
  CLOSED: 'badge-muted',
};

const TARGET_AMOUNT_PRESETS: Array<{ label: string; value: string }> = [
  { label: '5 triệu', value: '5000000' },
  { label: '10 triệu', value: '10000000' },
  { label: '20 triệu', value: '20000000' },
  { label: '50 triệu', value: '50000000' },
];

function focusFirstInvalidField(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => {
    document.getElementById(firstId)?.focus();
  }, 0);
}

function formatApiError(err: unknown, options?: { isEditConflict?: boolean }): string {
  if (err instanceof ApiError) {
    if (err.status === 409 && options?.isEditConflict) {
      return `${err.message} Vui lòng tải lại danh sách để kiểm tra dữ liệu mới nhất.`;
    }
    return err.message;
  }
  return err instanceof Error && err.message ? err.message : 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

export function FundsPage() {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const canCreateFund = clanHead || managedBranchIds.length > 0;

  const rawTab = searchParams.get('tab');
  const activeTab: FundsTab =
    rawTab === 'campaigns' || rawTab === 'contributions' || rawTab === 'expenses'
      ? rawTab
      : 'funds';
  const campaignFundFilter = searchParams.get('fundId') ?? '';
  const contributionScopeParam: ContributionListScope =
    searchParams.get('scope') === 'managed'
      ? 'managed'
      : searchParams.get('scope') === 'mine'
        ? 'mine'
        : canCreateFund
          ? 'managed'
          : 'mine';
  const selectedContributionId = searchParams.get('contributionId');
  const selectedTransactionId = searchParams.get('transactionId');

  // Modals for contribution, honors, expense
  const [contribModalOpen, setContribModalOpen] = useState(false);
  const [contribDefaultCampaignId, setContribDefaultCampaignId] = useState<string | undefined>();
  const [honorsModalOpen, setHonorsModalOpen] = useState(false);
  const [honorsCampaignId, setHonorsCampaignId] = useState('');
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseDefaultFundId, setExpenseDefaultFundId] = useState<string | undefined>();

  // Recent transactions stored in sessionStorage per user
  const recentTxStorageKey = `funds_recent_tx_${user?.id ?? 'anon'}`;
  const [recentTransactions, setRecentTransactions] = useState<RecentTransactionItem[]>(() => {
    try {
      const raw = sessionStorage.getItem(recentTxStorageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as RecentTransactionItem[]).slice(0, RECENT_TX_LIMIT) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(recentTxStorageKey);
      if (!raw) {
        setRecentTransactions([]);
        return;
      }
      const parsed = JSON.parse(raw);
      setRecentTransactions(
        Array.isArray(parsed) ? (parsed as RecentTransactionItem[]).slice(0, RECENT_TX_LIMIT) : [],
      );
    } catch {
      setRecentTransactions([]);
    }
  }, [recentTxStorageKey]);

  const rememberTransaction = useCallback(
    (tx: FundTransactionView) => {
      const entry: RecentTransactionItem = {
        id: tx.id,
        fundName: tx.fundName,
        type: tx.type,
        amount: tx.amount,
        occurredDate: tx.occurredDate,
        description: tx.description,
        isReversed: tx.isReversed,
        isReversal: tx.isReversal,
      };
      setRecentTransactions((prev) => {
        const next = [entry, ...prev.filter((item) => item.id !== entry.id)].slice(
          0,
          RECENT_TX_LIMIT,
        );
        try {
          sessionStorage.setItem(recentTxStorageKey, JSON.stringify(next));
        } catch {
          /* ignore storage error */
        }
        return next;
      });
    },
    [recentTxStorageKey],
  );

  const markTransactionReversed = useCallback(
    (originalId: string) => {
      setRecentTransactions((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.id === originalId && !item.isReversed) {
            changed = true;
            return { ...item, isReversed: true };
          }
          return item;
        });
        if (!changed) return prev;
        try {
          sessionStorage.setItem(recentTxStorageKey, JSON.stringify(next));
        } catch {
          /* ignore storage error */
        }
        return next;
      });
    },
    [recentTxStorageKey],
  );

  function handleTabChange(next: FundsTab) {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.set('tab', next);
        if (next !== 'campaigns') {
          nextParams.delete('fundId');
        }
        if (next !== 'contributions') {
          nextParams.delete('contributionId');
          nextParams.delete('scope');
        }
        if (next !== 'expenses') {
          nextParams.delete('transactionId');
        }
        return nextParams;
      },
      { replace: true },
    );
  }

  function handleContributionScopeChange(nextScope: ContributionListScope) {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.set('tab', 'contributions');
        nextParams.set('scope', nextScope);
        nextParams.delete('contributionId');
        return nextParams;
      },
      { replace: true },
    );
  }

  function handleSelectContribution(id: string | null) {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        if (id) {
          nextParams.set('tab', 'contributions');
          nextParams.set('contributionId', id);
        } else {
          nextParams.delete('contributionId');
        }
        return nextParams;
      },
      { replace: true },
    );
  }

  function handleOpenTransaction(id: string | null) {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        if (id) {
          nextParams.set('transactionId', id);
          nextParams.delete('contributionId');
        } else {
          nextParams.delete('transactionId');
        }
        return nextParams;
      },
      { replace: true },
    );
  }

  function openContributionModal(campaignId?: string) {
    setContribDefaultCampaignId(campaignId);
    setContribModalOpen(true);
  }

  function openHonorsModal(campaignId?: string) {
    setHonorsCampaignId(campaignId ?? '');
    setHonorsModalOpen(true);
  }

  function openExpenseModal(fundId?: string) {
    setExpenseDefaultFundId(fundId);
    setExpenseModalOpen(true);
  }

  // Filters
  const [scopeFilter, setScopeFilter] = useState<FundScope | ''>('');
  const [branchFilter, setBranchFilter] = useState('');
  const [campaignStatusFilter, setCampaignStatusFilter] = useState<CampaignStatus | ''>('');

  // Branches query (for creating funds & filtering)
  const branchesQuery = useQuery({
    queryKey: ['branches', 'funds-page'],
    queryFn: () => genealogyApi.listBranches(100),
    staleTime: 60_000,
  });

  const branches = branchesQuery.data?.items ?? [];
  const manageableBranches = useMemo(
    () => (clanHead ? branches : branches.filter((b) => managedBranchIds.includes(b.id))),
    [branches, clanHead, managedBranchIds],
  );

  // Full list of funds for dropdowns and summary checks
  const allFundsQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.options(),
    queryFn: () => fundsApi.listFunds({ limit: 100 }),
    staleTime: 30_000,
  });

  // Full list of campaigns for contribution modal & filters
  const allCampaignsQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.campaignOptions(),
    queryFn: () => fundsApi.listCampaigns({ limit: 100 }),
    staleTime: 30_000,
  });

  const fundsListQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.list(scopeFilter, branchFilter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fundsApi.listFunds({
        scope: scopeFilter || undefined,
        branchId: branchFilter || undefined,
        cursor: pageParam,
        limit: PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === 'funds',
  });

  const fundsSummaryQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.summary(scopeFilter, branchFilter),
    queryFn: () =>
      fundsApi.getFundsSummary({
        scope: scopeFilter || undefined,
        branchId: branchFilter || undefined,
      }),
    enabled: activeTab === 'funds',
  });

  const campaignsQuery = useInfiniteQuery({
    queryKey: FUND_QUERY_KEYS.campaigns(campaignFundFilter, campaignStatusFilter),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      fundsApi.listCampaigns({
        fundId: campaignFundFilter || undefined,
        status: campaignStatusFilter || undefined,
        cursor: pageParam,
        limit: PAGE_LIMIT,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: activeTab === 'campaigns',
  });

  const allFunds = useMemo(() => allFundsQuery.data?.items ?? [], [allFundsQuery.data]);
  const visibleBranches = useMemo(() => {
    if (clanHead) return branches;
    const allowedIds = new Set<string>(managedBranchIds);
    for (const f of allFunds) {
      if (f.branchId) allowedIds.add(f.branchId);
    }
    return branches.filter((b) => allowedIds.has(b.id));
  }, [allFunds, branches, clanHead, managedBranchIds]);
  const manageableFunds = useMemo(() => allFunds.filter((f) => f.canManage), [allFunds]);
  const manageableFundIds = useMemo(
    () => new Set(manageableFunds.map((f) => f.id)),
    [manageableFunds],
  );
  const fundBalancesById = useMemo(
    () => new Map(allFunds.map((f) => [f.id, f.balance])),
    [allFunds],
  );
  const allCampaigns = useMemo(
    () => allCampaignsQuery.data?.items ?? [],
    [allCampaignsQuery.data],
  );
  const fundItems = useMemo(
    () => fundsListQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [fundsListQuery.data],
  );
  const campaignItems = useMemo(
    () => campaignsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [campaignsQuery.data],
  );

  const summary = useMemo(() => {
    if (fundsSummaryQuery.data) {
      return {
        fundCount: fundsSummaryQuery.data.fundCount,
        balance: fundsSummaryQuery.data.balance,
        income: fundsSummaryQuery.data.totalIncome,
        expense: fundsSummaryQuery.data.totalExpense,
      };
    }
    return fundItems.reduce(
      (acc, f) => ({
        fundCount: acc.fundCount + 1,
        balance: acc.balance + f.balance,
        income: acc.income + f.totalIncome,
        expense: acc.expense + f.totalExpense,
      }),
      { fundCount: 0, balance: 0, income: 0, expense: 0 },
    );
  }, [fundsSummaryQuery.data, fundItems]);

  // Fund modal state
  const [fundModalOpen, setFundModalOpen] = useState(false);
  const [editingFund, setEditingFund] = useState<FundView | null>(null);
  const [fundValues, setFundValues] = useState<FundFormValues>({
    code: '',
    name: '',
    purpose: '',
    scope: clanHead ? 'CLAN' : 'BRANCH',
    branchId: !clanHead && managedBranchIds.length === 1 ? managedBranchIds[0] : '',
  });
  const [fundErrors, setFundErrors] = useState<FundFormErrors>({});
  const [fundSubmitError, setFundSubmitError] = useState('');
  const [fundSubmitConflict, setFundSubmitConflict] = useState(false);

  // Campaign modal state
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<CampaignView | null>(null);
  const [campaignValues, setCampaignValues] = useState<CampaignFormValues>({
    fundId: '',
    name: '',
    purpose: '',
    audience: '',
    targetAmount: '',
    startDate: getTodayVietnamDateKey(),
    endDate: '',
  });
  const [campaignErrors, setCampaignErrors] = useState<CampaignFormErrors>({});
  const [campaignSubmitError, setCampaignSubmitError] = useState('');
  const [campaignSubmitConflict, setCampaignSubmitConflict] = useState(false);

  // Close campaign modal state
  const [closingCampaign, setClosingCampaign] = useState<CampaignView | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closeError, setCloseError] = useState('');

  const hasFundFilters = Boolean(scopeFilter || branchFilter);
  const hasCampaignFilters = Boolean(campaignFundFilter || campaignStatusFilter);

  function clearFundFilters() {
    setScopeFilter('');
    setBranchFilter('');
  }

  function clearCampaignFilters() {
    setCampaignStatusFilter('');
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.delete('fundId');
        return nextParams;
      },
      { replace: true },
    );
  }

  function invalidateFundsData() {
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() });
  }

  function openCreateFundModal() {
    setEditingFund(null);
    setFundValues({
      code: '',
      name: '',
      purpose: '',
      scope: clanHead ? 'CLAN' : 'BRANCH',
      branchId: !clanHead && managedBranchIds.length > 0 ? managedBranchIds[0] : '',
    });
    setFundErrors({});
    setFundSubmitError('');
    setFundSubmitConflict(false);
    setFundModalOpen(true);
  }

  function openEditFundModal(fund: FundView) {
    setEditingFund(fund);
    setFundValues({
      code: fund.code,
      name: fund.name,
      purpose: fund.purpose ?? '',
      scope: fund.scope,
      branchId: fund.branchId ?? '',
    });
    setFundErrors({});
    setFundSubmitError('');
    setFundSubmitConflict(false);
    setFundModalOpen(true);
  }

  function openCreateCampaignModal(defaultFundId?: string) {
    setEditingCampaign(null);
    const chosenFundId =
      defaultFundId && manageableFunds.some((f) => f.id === defaultFundId)
        ? defaultFundId
        : (manageableFunds[0]?.id ?? '');
    setCampaignValues({
      fundId: chosenFundId,
      name: '',
      purpose: '',
      audience: '',
      targetAmount: '',
      startDate: getTodayVietnamDateKey(),
      endDate: '',
    });
    setCampaignErrors({});
    setCampaignSubmitError('');
    setCampaignSubmitConflict(false);
    setCampaignModalOpen(true);
  }

  useCreateIntent({
    ready: activeTab === 'campaigns' ? !allFundsQuery.isPending : true,
    allowed:
      activeTab === 'contributions'
        ? true
        : activeTab === 'expenses'
          ? canCreateFund
          : activeTab === 'campaigns'
            ? manageableFunds.length > 0
            : false,
    onOpen: () => {
      if (activeTab === 'contributions') {
        openContributionModal();
      } else if (activeTab === 'expenses') {
        openExpenseModal();
      } else if (activeTab === 'campaigns') {
        openCreateCampaignModal(campaignFundFilter || undefined);
      }
    },
  });

  function openEditCampaignModal(campaign: CampaignView) {
    setEditingCampaign(campaign);
    setCampaignValues({
      fundId: campaign.fundId,
      name: campaign.name,
      purpose: campaign.purpose ?? '',
      audience: campaign.audience ?? '',
      targetAmount: campaign.targetAmount != null ? String(campaign.targetAmount) : '',
      startDate: campaign.startDate?.slice(0, 10) ?? '',
      endDate: campaign.endDate?.slice(0, 10) ?? '',
    });
    setCampaignErrors({});
    setCampaignSubmitError('');
    setCampaignSubmitConflict(false);
    setCampaignModalOpen(true);
  }

  function openCloseCampaignModal(campaign: CampaignView) {
    setClosingCampaign(campaign);
    setCloseReason('');
    setCloseError('');
  }

  const fundMutation = useMutation({
    mutationFn: async () => {
      const check = validateFundForm(fundValues, { isEdit: Boolean(editingFund) });
      if (!check.valid) {
        setFundErrors(check.errors);
        focusFirstInvalidField([
          Boolean(check.errors.code) && 'fund-code',
          Boolean(check.errors.name) && 'fund-name',
          Boolean(check.errors.purpose) && 'fund-purpose',
          Boolean(check.errors.branchId) && 'fund-branch',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      if (editingFund) {
        return fundsApi.updateFund(editingFund.id, {
          code: check.normalizedCode,
          name: fundValues.name.trim(),
          purpose: fundValues.purpose.trim(),
          expectedVersion: editingFund.version,
        });
      }
      return fundsApi.createFund({
        code: check.normalizedCode,
        name: fundValues.name.trim(),
        purpose: fundValues.purpose.trim(),
        scope: clanHead ? fundValues.scope : 'BRANCH',
        ...(fundValues.scope === 'BRANCH' || !clanHead
          ? { branchId: fundValues.branchId }
          : { branchId: null }),
      });
    },
    onSuccess: (saved) => {
      toast.show(
        'success',
        editingFund
          ? `Đã cập nhật quỹ "${saved.name}".`
          : `Đã tạo quỹ mới "${saved.name}".`,
      );
      setFundModalOpen(false);
      setEditingFund(null);
      setFundSubmitConflict(false);
      invalidateFundsData();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      const isEditConflict = Boolean(editingFund) && err instanceof ApiError && err.status === 409;
      setFundSubmitConflict(isEditConflict);
      setFundSubmitError(formatApiError(err, { isEditConflict }));
    },
  });

  const campaignMutation = useMutation({
    mutationFn: async () => {
      const check = validateCampaignForm(campaignValues, {
        isEdit: Boolean(editingCampaign),
        originalEndDate: editingCampaign?.endDate ?? null,
      });
      if (!check.valid) {
        setCampaignErrors(check.errors);
        focusFirstInvalidField([
          Boolean(check.errors.fundId) && 'campaign-fund',
          Boolean(check.errors.name) && 'campaign-name',
          Boolean(check.errors.targetAmount) && 'campaign-target',
          Boolean(check.errors.startDate) && 'campaign-start',
          Boolean(check.errors.endDate) && 'campaign-end',
          Boolean(check.errors.audience) && 'campaign-audience',
          Boolean(check.errors.purpose) && 'campaign-purpose',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      if (editingCampaign) {
        return fundsApi.updateCampaign(editingCampaign.id, {
          name: campaignValues.name.trim(),
          purpose: campaignValues.purpose.trim() || null,
          audience: campaignValues.audience.trim() || null,
          targetAmount: check.parsedTargetAmount,
          startDate: campaignValues.startDate.trim(),
          endDate: campaignValues.endDate.trim(),
          expectedVersion: editingCampaign.version,
        });
      }
      return fundsApi.createCampaign({
        fundId: campaignValues.fundId,
        name: campaignValues.name.trim(),
        purpose: campaignValues.purpose.trim() || null,
        audience: campaignValues.audience.trim() || null,
        targetAmount: check.parsedTargetAmount,
        startDate: campaignValues.startDate.trim(),
        endDate: campaignValues.endDate.trim(),
      });
    },
    onSuccess: (saved) => {
      toast.show(
        'success',
        editingCampaign
          ? `Đã cập nhật đợt huy động "${saved.name}".`
          : `Đã tạo đợt huy động "${saved.name}".`,
      );
      setCampaignModalOpen(false);
      setEditingCampaign(null);
      setCampaignSubmitConflict(false);
      invalidateFundsData();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      const isEditConflict =
        Boolean(editingCampaign) && err instanceof ApiError && err.status === 409;
      setCampaignSubmitConflict(isEditConflict);
      setCampaignSubmitError(formatApiError(err, { isEditConflict }));
    },
  });

  const closeCampaignMutation = useMutation({
    mutationFn: async () => {
      if (!closingCampaign) throw new Error('VALIDATION_FAILED');
      const early = isClosingCampaignEarly(closingCampaign);
      const trimmedReason = closeReason.trim();
      if (early && !trimmedReason) {
        setCloseError('Vui lòng nhập lý do khi đóng đợt huy động sớm hơn ngày kết thúc.');
        focusFirstInvalidField(['close-campaign-reason']);
        throw new Error('VALIDATION_FAILED');
      }
      if (trimmedReason.length > 500) {
        setCloseError('Lý do không được vượt quá 500 ký tự.');
        focusFirstInvalidField(['close-campaign-reason']);
        throw new Error('VALIDATION_FAILED');
      }
      return fundsApi.closeCampaign(
        closingCampaign.id,
        trimmedReason ? { reason: trimmedReason } : {},
      );
    },
    onSuccess: (closed) => {
      toast.show('success', `Đã đóng đợt huy động "${closed.name}".`);
      setClosingCampaign(null);
      setCloseReason('');
      setCloseError('');
      invalidateFundsData();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setCloseError(formatApiError(err));
    },
  });

  function handleFundSubmit(event: FormEvent) {
    event.preventDefault();
    setFundErrors({});
    setFundSubmitError('');
    setFundSubmitConflict(false);
    if (!fundMutation.isPending) fundMutation.mutate();
  }

  function handleCampaignSubmit(event: FormEvent) {
    event.preventDefault();
    setCampaignErrors({});
    setCampaignSubmitError('');
    setCampaignSubmitConflict(false);
    if (!campaignMutation.isPending) campaignMutation.mutate();
  }

  function handleCloseCampaignSubmit(event: FormEvent) {
    event.preventDefault();
    setCloseError('');
    if (!closeCampaignMutation.isPending) closeCampaignMutation.mutate();
  }

  function handleViewFundCampaigns(fundId: string) {
    setSearchParams(
      (prev) => {
        const nextParams = new URLSearchParams(prev);
        nextParams.set('tab', 'campaigns');
        nextParams.set('fundId', fundId);
        return nextParams;
      },
      { replace: true },
    );
  }

  async function handleRefresh() {
    await Promise.all([
      allFundsQuery.refetch(),
      allCampaignsQuery.refetch(),
      fundsListQuery.refetch(),
      fundsSummaryQuery.refetch(),
      campaignsQuery.refetch(),
    ]);
  }

  const parsedPreviewAmount = /^\d+$/.test(campaignValues.targetAmount.trim())
    ? Number(campaignValues.targetAmount.trim())
    : null;
  const earlyClose = closingCampaign ? isClosingCampaignEarly(closingCampaign) : false;

  const tabs = [
    { id: 'funds' as FundsTab, label: 'Quỹ dòng họ', icon: <Wallet size={16} /> },
    { id: 'campaigns' as FundsTab, label: 'Đợt huy động', icon: <Target size={16} /> },
    { id: 'contributions' as FundsTab, label: 'Đóng góp', icon: <HeartHandshake size={16} /> },
    { id: 'expenses' as FundsTab, label: 'Chi & Điều chỉnh', icon: <Receipt size={16} /> },
  ];

  return (
    <div className="page-container funds-page">
      <div className="page-header funds-page-header">
        <div>
          <h1 className="page-title">Quỹ dòng họ &amp; Huy động</h1>
          <p className="page-subtitle">
            Theo dõi số dư sổ quỹ, tổng thu chi và các đợt vận động đóng góp trong phạm vi của bạn.
          </p>
        </div>

        <div className="funds-page-toolbar">
          <Button
            variant="secondary"
            size="sm"
            disabled={fundsListQuery.isFetching || campaignsQuery.isFetching}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>Làm mới</span>
          </Button>
          {manageableFunds.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => openCreateCampaignModal(campaignFundFilter || undefined)}
            >
              <Flag size={15} aria-hidden="true" />
              <span>Tạo đợt huy động</span>
            </Button>
          )}
          {canCreateFund && (
            <Button variant="primary" size="sm" onClick={openCreateFundModal}>
              <Plus size={15} aria-hidden="true" />
              <span>Tạo quỹ mới</span>
            </Button>
          )}
        </div>
      </div>

      <div className="funds-notice-banner" role="note">
        <Info size={16} aria-hidden="true" className="funds-notice-icon" />
        <span>
          Ứng dụng chỉ ghi nhận sổ quỹ minh bạch; tiền đóng góp được chuyển ngoài hệ thống và số dư
          tự động tính từ các giao dịch đã duyệt (không thể nhập hoặc sửa tay số dư).
        </span>
      </div>

      <Tabs<FundsTab>
        idPrefix="funds-page"
        label="Quản lý quỹ và đợt huy động"
        tabs={tabs}
        value={activeTab}
        onChange={handleTabChange}
      />

      {activeTab === 'funds' && (
        <div {...tabPanelProps('funds-page', 'funds')} className="stack-md">
          <div className="funds-filter-bar">
            <label className="funds-filter-field">
              <span>Phạm vi</span>
              <select
                className="ui-input"
                value={scopeFilter}
                onChange={(e) => {
                  const next = e.target.value as FundScope | '';
                  setScopeFilter(next);
                  if (next === 'CLAN') setBranchFilter('');
                }}
              >
                <option value="">Tất cả phạm vi</option>
                <option value="CLAN">Toàn họ</option>
                <option value="BRANCH">Theo chi</option>
              </select>
            </label>

            {scopeFilter !== 'CLAN' &&
              (clanHead ? visibleBranches.length > 0 : visibleBranches.length > 1) && (
                <label className="funds-filter-field">
                  <span>Chi phái</span>
                  <select
                    className="ui-input"
                    value={branchFilter}
                    onChange={(e) => setBranchFilter(e.target.value)}
                  >
                    <option value="">Tất cả chi</option>
                    {visibleBranches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

            {hasFundFilters && (
              <Button variant="ghost" size="sm" onClick={clearFundFilters}>
                <X size={14} aria-hidden="true" />
                <span>Xóa bộ lọc</span>
              </Button>
            )}
          </div>

          {(summary.fundCount > 0 || fundItems.length > 0) && (
            <div className="funds-summary-grid" aria-label="Tổng hợp quỹ theo bộ lọc">
              <div className="card funds-summary-card funds-summary-card--balance">
                <div className="funds-summary-head">
                  <span className="funds-summary-label">Tổng số dư</span>
                  <Wallet size={16} aria-hidden="true" className="funds-summary-icon--balance" />
                </div>
                <strong className="funds-summary-value funds-summary-value--primary">
                  {formatVnd(summary.balance)}
                </strong>
                <span className="funds-summary-sub">
                  Trên {summary.fundCount} quỹ theo bộ lọc
                </span>
              </div>
              <div className="card funds-summary-card funds-summary-card--income">
                <div className="funds-summary-head">
                  <span className="funds-summary-label">Tổng thu đã ghi nhận</span>
                  <TrendingUp size={16} aria-hidden="true" className="funds-summary-icon--income" />
                </div>
                <strong className="funds-summary-value">{formatVnd(summary.income)}</strong>
                <span className="funds-summary-sub">Chỉ tính khoản đã xác nhận</span>
              </div>
              <div className="card funds-summary-card funds-summary-card--expense">
                <div className="funds-summary-head">
                  <span className="funds-summary-label">Tổng chi đã ghi nhận</span>
                  <TrendingDown size={16} aria-hidden="true" className="funds-summary-icon--expense" />
                </div>
                <strong className="funds-summary-value">{formatVnd(summary.expense)}</strong>
                <span className="funds-summary-sub">Theo chứng từ công khai</span>
              </div>
            </div>
          )}

          {fundsListQuery.isLoading ? (
            <div
              className="funds-skeleton-grid"
              aria-busy="true"
              aria-label="Đang tải danh sách quỹ"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="card fund-skeleton-card" aria-hidden="true">
                  <span className="fund-skeleton-bar fund-skeleton-bar--short" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--title" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--long" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--metrics" />
                </div>
              ))}
            </div>
          ) : fundsListQuery.isError && fundItems.length === 0 ? (
            <div className="card funds-state-box">
              <p className="funds-state-title">Không thể tải danh sách quỹ</p>
              <p className="muted-text">{formatApiError(fundsListQuery.error)}</p>
              <Button variant="secondary" size="sm" onClick={() => void fundsListQuery.refetch()}>
                Thử lại
              </Button>
            </div>
          ) : fundItems.length === 0 ? (
            <div className="card funds-state-box">
              <Wallet size={28} aria-hidden="true" className="muted-text" />
              <p className="funds-state-title">
                {hasFundFilters
                  ? 'Không tìm thấy quỹ phù hợp với bộ lọc'
                  : 'Chưa có quỹ nào trong phạm vi này'}
              </p>
              <p className="muted-text">
                {hasFundFilters
                  ? 'Thử đổi phạm vi hoặc xóa bộ lọc để xem toàn bộ danh sách quỹ.'
                  : canCreateFund
                    ? 'Bạn có thể tạo quỹ mới để bắt đầu theo dõi thu chi và lập đợt huy động.'
                    : 'Khi Trưởng họ hoặc Trưởng chi tạo quỹ, thông tin quỹ sẽ hiển thị tại đây.'}
              </p>
              {hasFundFilters ? (
                <Button variant="secondary" size="sm" onClick={clearFundFilters}>
                  Xóa bộ lọc
                </Button>
              ) : (
                canCreateFund && (
                  <Button variant="primary" size="sm" onClick={openCreateFundModal}>
                    Tạo quỹ mới
                  </Button>
                )
              )}
            </div>
          ) : (
            <div className="stack-md">
              <div className="funds-grid">
                {fundItems.map((fund) => (
                  <article key={fund.id} className="card fund-card">
                    <div className="fund-card-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="fund-card-badges">
                          <span className="fund-code-badge">{fund.code}</span>
                          <span
                            className={`badge ${fund.scope === 'CLAN' ? 'badge-brand' : 'badge-info'}`}
                          >
                            {fund.scope === 'CLAN'
                              ? FUND_SCOPE_LABELS.CLAN
                              : (fund.branchName ?? FUND_SCOPE_LABELS.BRANCH)}
                          </span>
                        </div>
                        <h2 className="fund-card-title">{fund.name}</h2>
                      </div>
                    </div>

                    {fund.purpose && <p className="fund-card-purpose">{fund.purpose}</p>}

                    <dl className="fund-metrics">
                      <div className="fund-metric fund-metric--highlight">
                        <dt>Số dư hiện tại</dt>
                        <dd>{formatVnd(fund.balance)}</dd>
                      </div>
                      <div className="fund-metric">
                        <dt>Tổng thu</dt>
                        <dd>{formatVnd(fund.totalIncome)}</dd>
                      </div>
                      <div className="fund-metric">
                        <dt>Tổng chi</dt>
                        <dd>{formatVnd(fund.totalExpense)}</dd>
                      </div>
                    </dl>

                    <div className="fund-card-actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => handleViewFundCampaigns(fund.id)}
                      >
                        <Target size={14} aria-hidden="true" />
                        <span>Xem đợt huy động</span>
                      </Button>
                      {fund.canManage && (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openExpenseModal(fund.id)}
                          >
                            <Receipt size={14} aria-hidden="true" />
                            <span>Ghi khoản chi</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditFundModal(fund)}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            <span>Chỉnh sửa</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openCreateCampaignModal(fund.id)}
                          >
                            <Plus size={14} aria-hidden="true" />
                            <span>Lập đợt mới</span>
                          </Button>
                        </>
                      )}
                    </div>
                  </article>
                ))}
              </div>

              {fundsListQuery.hasNextPage && (
                <div className="funds-load-more">
                  <Button
                    variant="secondary"
                    disabled={fundsListQuery.isFetchingNextPage}
                    onClick={() => void fundsListQuery.fetchNextPage()}
                  >
                    {fundsListQuery.isFetchingNextPage ? 'Đang tải thêm…' : 'Xem thêm quỹ'}
                  </Button>
                  {fundsListQuery.isFetchNextPageError && (
                    <span className="funds-load-more-error" role="alert">
                      Không tải thêm được danh sách quỹ. Vui lòng thử lại.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'campaigns' && (
        <div {...tabPanelProps('funds-page', 'campaigns')} className="stack-md">
          <div className="funds-filter-bar">
            <label className="funds-filter-field">
              <span>Quỹ áp dụng</span>
              <select
                className="ui-input"
                value={campaignFundFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setSearchParams(
                    (prev) => {
                      const nextParams = new URLSearchParams(prev);
                      if (next) nextParams.set('fundId', next);
                      else nextParams.delete('fundId');
                      return nextParams;
                    },
                    { replace: true },
                  );
                }}
              >
                <option value="">Tất cả quỹ</option>
                {allFunds.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name} ({fund.code})
                  </option>
                ))}
              </select>
            </label>

            <label className="funds-filter-field">
              <span>Trạng thái</span>
              <select
                className="ui-input"
                value={campaignStatusFilter}
                onChange={(e) => setCampaignStatusFilter(e.target.value as CampaignStatus | '')}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="OPEN">Đang mở</option>
                <option value="UPCOMING">Sắp diễn ra</option>
                <option value="ENDED">Đã hết hạn</option>
                <option value="CLOSED">Đã đóng</option>
              </select>
            </label>

            {hasCampaignFilters && (
              <Button variant="ghost" size="sm" onClick={clearCampaignFilters}>
                <X size={14} aria-hidden="true" />
                <span>Xóa bộ lọc</span>
              </Button>
            )}
          </div>

          {campaignsQuery.isLoading ? (
            <div
              className="funds-skeleton-grid"
              aria-busy="true"
              aria-label="Đang tải danh sách đợt huy động"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="card fund-skeleton-card" aria-hidden="true">
                  <span className="fund-skeleton-bar fund-skeleton-bar--short" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--title" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--long" />
                  <span className="fund-skeleton-bar fund-skeleton-bar--metrics" />
                </div>
              ))}
            </div>
          ) : campaignsQuery.isError && campaignItems.length === 0 ? (
            <div className="card funds-state-box">
              <p className="funds-state-title">Không thể tải đợt huy động</p>
              <p className="muted-text">{formatApiError(campaignsQuery.error)}</p>
              <Button variant="secondary" size="sm" onClick={() => void campaignsQuery.refetch()}>
                Thử lại
              </Button>
            </div>
          ) : campaignItems.length === 0 ? (
            <div className="card funds-state-box">
              <Target size={28} aria-hidden="true" className="muted-text" />
              <p className="funds-state-title">
                {hasCampaignFilters
                  ? 'Không tìm thấy đợt huy động phù hợp với bộ lọc'
                  : 'Chưa có đợt huy động nào'}
              </p>
              <p className="muted-text">
                {hasCampaignFilters
                  ? 'Thử đổi quỹ/trạng thái hoặc xóa bộ lọc để xem toàn bộ đợt huy động.'
                  : manageableFunds.length > 0
                    ? 'Hãy lập đợt huy động mới để kêu gọi đóng góp theo mục tiêu và thời hạn rõ ràng.'
                    : 'Các đợt vận động thuộc phạm vi của bạn sẽ xuất hiện tại đây.'}
              </p>
              {hasCampaignFilters ? (
                <Button variant="secondary" size="sm" onClick={clearCampaignFilters}>
                  Xóa bộ lọc
                </Button>
              ) : (
                manageableFunds.length > 0 && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => openCreateCampaignModal(campaignFundFilter || undefined)}
                  >
                    Tạo đợt huy động
                  </Button>
                )
              )}
            </div>
          ) : (
            <div className="stack-md">
              <div className="funds-grid">
                {campaignItems.map((campaign) => {
                  const pct = computeCampaignProgressPercent(
                    campaign.raisedAmount,
                    campaign.targetAmount,
                  );
                  const reachedGoal =
                    campaign.targetAmount != null && campaign.raisedAmount >= campaign.targetAmount;
                  const fillClass =
                    campaign.status === 'CLOSED'
                      ? 'campaign-progress-fill campaign-progress-fill--closed'
                      : reachedGoal
                        ? 'campaign-progress-fill campaign-progress-fill--complete'
                        : 'campaign-progress-fill';
                  return (
                    <article key={campaign.id} className="card campaign-card">
                      <div className="fund-card-head">
                        <div style={{ minWidth: 0 }}>
                          <div className="fund-card-badges">
                            <span className={`badge ${CAMPAIGN_BADGE_CLASS[campaign.status]}`}>
                              {CAMPAIGN_STATUS_LABELS[campaign.status]}
                            </span>
                            <span className="badge badge-muted">{campaign.fundName}</span>
                          </div>
                          <h2 className="fund-card-title">{campaign.name}</h2>
                        </div>
                      </div>

                      {campaign.purpose && <p className="fund-card-purpose">{campaign.purpose}</p>}

                      <div className="campaign-meta-list">
                        <span className="campaign-meta-item">
                          <Calendar size={14} aria-hidden="true" />
                          <span>
                            {formatIsoDateVi(campaign.startDate)} –{' '}
                            {formatIsoDateVi(campaign.endDate)}
                          </span>
                        </span>
                        {campaign.audience && (
                          <span className="campaign-meta-item">
                            <Users size={14} aria-hidden="true" />
                            <span>{campaign.audience}</span>
                          </span>
                        )}
                      </div>

                      <div className="campaign-progress-wrap">
                        <div className="campaign-progress-meta">
                          <strong>{formatVnd(campaign.raisedAmount)}</strong>
                          <span className="muted-text">
                            {campaign.targetAmount
                              ? `/ ${formatVnd(campaign.targetAmount)} (${pct}%)`
                              : 'Không giới hạn mục tiêu'}
                          </span>
                        </div>
                        <div
                          className="campaign-progress-track"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Tiến độ ${campaign.name}`}
                        >
                          <div className={fillClass} style={{ width: `${pct}%` }} />
                        </div>
                        <div className="campaign-progress-foot">
                          <span className="campaign-progress-count">
                            {campaign.contributionCount} lượt đóng góp đã xác nhận
                          </span>
                          {campaign.targetAmount != null && (
                            <span
                              className={
                                reachedGoal ? 'campaign-remaining-ok' : 'campaign-remaining-left'
                              }
                            >
                              {reachedGoal
                                ? 'Đã đạt mục tiêu'
                                : `Còn thiếu ${formatVnd(campaign.targetAmount - campaign.raisedAmount)}`}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="fund-card-actions">
                        {(campaign.status === 'OPEN' || campaign.status === 'ENDED') && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => openContributionModal(campaign.id)}
                          >
                            <HeartHandshake size={14} aria-hidden="true" />
                            <span>Gửi đóng góp</span>
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => openHonorsModal(campaign.id)}
                        >
                          <Award size={14} aria-hidden="true" />
                          <span>Ghi nhận</span>
                        </Button>
                        {campaign.canManage && campaign.status !== 'CLOSED' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditCampaignModal(campaign)}
                            >
                              <Pencil size={14} aria-hidden="true" />
                              <span>Chỉnh sửa</span>
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => openCloseCampaignModal(campaign)}
                            >
                              <Lock size={14} aria-hidden="true" />
                              <span>Đóng đợt</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>

              {campaignsQuery.hasNextPage && (
                <div className="funds-load-more">
                  <Button
                    variant="secondary"
                    disabled={campaignsQuery.isFetchingNextPage}
                    onClick={() => void campaignsQuery.fetchNextPage()}
                  >
                    {campaignsQuery.isFetchingNextPage ? 'Đang tải thêm…' : 'Xem thêm đợt huy động'}
                  </Button>
                  {campaignsQuery.isFetchNextPageError && (
                    <span className="funds-load-more-error" role="alert">
                      Không tải thêm được đợt huy động. Vui lòng thử lại.
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'contributions' && (
        <div {...tabPanelProps('funds-page', 'contributions')} className="stack-md">
          <ContributionsSection
            canReviewAny={canCreateFund}
            isClanHead={clanHead}
            allFunds={allFunds}
            allCampaigns={allCampaigns}
            scope={contributionScopeParam}
            onScopeChange={handleContributionScopeChange}
            selectedContributionId={selectedContributionId}
            onSelectContribution={handleSelectContribution}
            onOpenCreateContribution={openContributionModal}
            onOpenHonors={openHonorsModal}
            onOpenTransaction={(txId) => handleOpenTransaction(txId)}
          />
        </div>
      )}

      {activeTab === 'expenses' && (
        <div {...tabPanelProps('funds-page', 'expenses')} className="stack-md">
          <ExpensesSection
            manageableFunds={manageableFunds}
            recentTransactions={recentTransactions}
            onOpenCreateExpense={openExpenseModal}
            onOpenTransaction={(txId) => handleOpenTransaction(txId)}
          />
        </div>
      )}

      {/* Modal Tạo / Sửa Quỹ */}
      <Modal
        isOpen={fundModalOpen}
        onClose={() => !fundMutation.isPending && setFundModalOpen(false)}
        title={editingFund ? 'Chỉnh sửa quỹ' : 'Tạo quỹ mới'}
        footer={
          <div className="funds-modal-footer">
            <Button
              variant="secondary"
              disabled={fundMutation.isPending}
              onClick={() => setFundModalOpen(false)}
            >
              Hủy
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="fund-form"
              isLoading={fundMutation.isPending}
            >
              {editingFund ? 'Lưu thay đổi' : 'Tạo quỹ'}
            </Button>
          </div>
        }
      >
        <form id="fund-form" onSubmit={handleFundSubmit} noValidate className="stack-md">
          {fundSubmitError && (
            <div className="alert alert-error" role="alert">
              <span>{fundSubmitError}</span>
              {fundSubmitConflict && (
                <div className="funds-error-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      invalidateFundsData();
                      setFundModalOpen(false);
                      setFundSubmitConflict(false);
                    }}
                  >
                    Tải lại danh sách
                  </Button>
                </div>
              )}
            </div>
          )}

          <FormField
            label="Mã quỹ"
            htmlFor="fund-code"
            errorId="fund-code-error"
            required
            hint="2–40 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới (vd: KHUYEN-HOC)."
            error={fundErrors.code}
          >
            <Input
              id="fund-code"
              value={fundValues.code}
              hasError={Boolean(fundErrors.code)}
              aria-describedby={fundErrors.code ? 'fund-code-error' : undefined}
              placeholder="VD: KHUYEN-HOC"
              onChange={(e) => {
                setFundValues((prev) => ({ ...prev, code: e.target.value.toUpperCase() }));
                if (fundErrors.code) setFundErrors((prev) => ({ ...prev, code: undefined }));
              }}
              onBlur={() => {
                const check = validateFundForm(fundValues, { isEdit: Boolean(editingFund) });
                setFundErrors((prev) => ({ ...prev, code: check.errors.code }));
              }}
            />
          </FormField>

          <FormField
            label="Tên quỹ"
            htmlFor="fund-name"
            errorId="fund-name-error"
            required
            error={fundErrors.name}
          >
            <Input
              id="fund-name"
              value={fundValues.name}
              hasError={Boolean(fundErrors.name)}
              aria-describedby={fundErrors.name ? 'fund-name-error' : undefined}
              placeholder="VD: Quỹ Khuyến học"
              onChange={(e) => {
                setFundValues((prev) => ({ ...prev, name: e.target.value }));
                if (fundErrors.name) setFundErrors((prev) => ({ ...prev, name: undefined }));
              }}
            />
          </FormField>

          <FormField
            label="Mục đích quỹ"
            htmlFor="fund-purpose"
            errorId="fund-purpose-error"
            required
            error={fundErrors.purpose}
          >
            <textarea
              id="fund-purpose"
              className={`ui-input${fundErrors.purpose ? ' has-error' : ''}`}
              rows={3}
              value={fundValues.purpose}
              aria-invalid={Boolean(fundErrors.purpose)}
              aria-describedby={fundErrors.purpose ? 'fund-purpose-error' : undefined}
              placeholder="Mô tả mục đích sử dụng quỹ để mọi thành viên nắm rõ..."
              onChange={(e) => {
                setFundValues((prev) => ({ ...prev, purpose: e.target.value }));
                if (fundErrors.purpose) setFundErrors((prev) => ({ ...prev, purpose: undefined }));
              }}
            />
          </FormField>

          {editingFund ? (
            <div className="funds-readonly-note">
              <span>Phạm vi áp dụng:</span>{' '}
              <strong>
                {editingFund.scope === 'CLAN'
                  ? 'Toàn họ'
                  : (editingFund.branchName ?? 'Theo chi')}
              </strong>
              <span className="muted-text"> (không thể đổi phạm vi sau khi tạo quỹ)</span>
            </div>
          ) : (
            <>
              <FormField label="Phạm vi quỹ" htmlFor="fund-scope" required>
                <select
                  id="fund-scope"
                  className="ui-input"
                  value={clanHead ? fundValues.scope : 'BRANCH'}
                  disabled={!clanHead}
                  onChange={(e) => {
                    const nextScope = e.target.value as FundScope;
                    setFundValues((prev) => ({
                      ...prev,
                      scope: nextScope,
                      branchId:
                        nextScope === 'BRANCH'
                          ? prev.branchId || manageableBranches[0]?.id || ''
                          : '',
                    }));
                    if (fundErrors.branchId) {
                      setFundErrors((prev) => ({ ...prev, branchId: undefined }));
                    }
                  }}
                >
                  {clanHead && <option value="CLAN">Toàn họ</option>}
                  <option value="BRANCH">Theo chi</option>
                </select>
              </FormField>

              {(fundValues.scope === 'BRANCH' || !clanHead) && (
                <FormField
                  label="Chi phái"
                  htmlFor="fund-branch"
                  errorId="fund-branch-error"
                  required
                  error={fundErrors.branchId}
                >
                  <select
                    id="fund-branch"
                    className={`ui-input${fundErrors.branchId ? ' has-error' : ''}`}
                    value={fundValues.branchId}
                    aria-invalid={Boolean(fundErrors.branchId)}
                    aria-describedby={fundErrors.branchId ? 'fund-branch-error' : undefined}
                    onChange={(e) => {
                      setFundValues((prev) => ({ ...prev, branchId: e.target.value }));
                      if (fundErrors.branchId) {
                        setFundErrors((prev) => ({ ...prev, branchId: undefined }));
                      }
                    }}
                  >
                    <option value="">-- Chọn chi phái --</option>
                    {manageableBranches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              )}
            </>
          )}

          <p className="funds-form-hint">
            Số dư ban đầu luôn là 0 ₫ và tự động cập nhật từ các giao dịch đóng góp/chi tiêu đã
            duyệt.
          </p>
        </form>
      </Modal>

      {/* Modal Tạo / Sửa Đợt huy động */}
      <Modal
        isOpen={campaignModalOpen}
        onClose={() => !campaignMutation.isPending && setCampaignModalOpen(false)}
        title={editingCampaign ? 'Chỉnh sửa đợt huy động' : 'Tạo đợt huy động mới'}
        footer={
          <div className="funds-modal-footer">
            <Button
              variant="secondary"
              disabled={campaignMutation.isPending}
              onClick={() => setCampaignModalOpen(false)}
            >
              Hủy
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="campaign-form"
              isLoading={campaignMutation.isPending}
            >
              {editingCampaign ? 'Lưu thay đổi' : 'Tạo đợt huy động'}
            </Button>
          </div>
        }
      >
        <form id="campaign-form" onSubmit={handleCampaignSubmit} noValidate className="stack-md">
          {campaignSubmitError && (
            <div className="alert alert-error" role="alert">
              <span>{campaignSubmitError}</span>
              {campaignSubmitConflict && (
                <div className="funds-error-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      invalidateFundsData();
                      setCampaignModalOpen(false);
                      setCampaignSubmitConflict(false);
                    }}
                  >
                    Tải lại danh sách
                  </Button>
                </div>
              )}
            </div>
          )}

          {editingCampaign ? (
            <div className="funds-readonly-note">
              <span>Quỹ áp dụng:</span> <strong>{editingCampaign.fundName}</strong>
            </div>
          ) : (
            <FormField
              label="Quỹ áp dụng"
              htmlFor="campaign-fund"
              errorId="campaign-fund-error"
              required
              error={campaignErrors.fundId}
            >
              <select
                id="campaign-fund"
                className={`ui-input${campaignErrors.fundId ? ' has-error' : ''}`}
                value={campaignValues.fundId}
                aria-invalid={Boolean(campaignErrors.fundId)}
                aria-describedby={campaignErrors.fundId ? 'campaign-fund-error' : undefined}
                onChange={(e) => {
                  setCampaignValues((prev) => ({ ...prev, fundId: e.target.value }));
                  if (campaignErrors.fundId) {
                    setCampaignErrors((prev) => ({ ...prev, fundId: undefined }));
                  }
                }}
              >
                <option value="">-- Chọn quỹ --</option>
                {manageableFunds.map((fund) => (
                  <option key={fund.id} value={fund.id}>
                    {fund.name} ({fund.code})
                  </option>
                ))}
              </select>
            </FormField>
          )}

          <FormField
            label="Tên đợt huy động"
            htmlFor="campaign-name"
            errorId="campaign-name-error"
            required
            error={campaignErrors.name}
          >
            <Input
              id="campaign-name"
              value={campaignValues.name}
              hasError={Boolean(campaignErrors.name)}
              aria-describedby={campaignErrors.name ? 'campaign-name-error' : undefined}
              placeholder="VD: Vận động khuyến học 2027"
              onChange={(e) => {
                setCampaignValues((prev) => ({ ...prev, name: e.target.value }));
                if (campaignErrors.name) {
                  setCampaignErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
            />
          </FormField>

          <FormField
            label="Mục tiêu (VNĐ)"
            htmlFor="campaign-target"
            errorId="campaign-target-error"
            required
            hint={
              parsedPreviewAmount && parsedPreviewAmount > 0
                ? `Hiển thị: ${formatVnd(parsedPreviewAmount)}`
                : 'Nhập số nguyên dương (VNĐ) hoặc chọn nhanh bên dưới.'
            }
            error={campaignErrors.targetAmount}
          >
            <Input
              id="campaign-target"
              type="text"
              inputMode="numeric"
              value={campaignValues.targetAmount}
              hasError={Boolean(campaignErrors.targetAmount)}
              aria-describedby={campaignErrors.targetAmount ? 'campaign-target-error' : undefined}
              placeholder="VD: 50000000"
              onChange={(e) => {
                setCampaignValues((prev) => ({ ...prev, targetAmount: e.target.value }));
                if (campaignErrors.targetAmount) {
                  setCampaignErrors((prev) => ({ ...prev, targetAmount: undefined }));
                }
              }}
              onBlur={() => {
                const check = validateCampaignForm(campaignValues, {
                  isEdit: Boolean(editingCampaign),
                  originalEndDate: editingCampaign?.endDate ?? null,
                });
                setCampaignErrors((prev) => ({ ...prev, targetAmount: check.errors.targetAmount }));
              }}
            />
            <div className="funds-preset-row" aria-label="Gợi ý nhanh mức tiền mục tiêu">
              {TARGET_AMOUNT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  className={`funds-preset-chip${
                    campaignValues.targetAmount.trim() === preset.value ? ' is-active' : ''
                  }`}
                  onClick={() => {
                    setCampaignValues((prev) => ({ ...prev, targetAmount: preset.value }));
                    if (campaignErrors.targetAmount) {
                      setCampaignErrors((prev) => ({ ...prev, targetAmount: undefined }));
                    }
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </FormField>

          <div className="funds-date-row">
            <FormField
              label="Ngày bắt đầu"
              htmlFor="campaign-start"
              errorId="campaign-start-error"
              required
              error={campaignErrors.startDate}
            >
              <Input
                id="campaign-start"
                type="date"
                value={campaignValues.startDate}
                hasError={Boolean(campaignErrors.startDate)}
                aria-describedby={campaignErrors.startDate ? 'campaign-start-error' : undefined}
                onChange={(e) => {
                  setCampaignValues((prev) => ({ ...prev, startDate: e.target.value }));
                  if (campaignErrors.startDate) {
                    setCampaignErrors((prev) => ({ ...prev, startDate: undefined }));
                  }
                }}
              />
            </FormField>

            <FormField
              label="Ngày kết thúc"
              htmlFor="campaign-end"
              errorId="campaign-end-error"
              required
              error={campaignErrors.endDate}
            >
              <Input
                id="campaign-end"
                type="date"
                value={campaignValues.endDate}
                hasError={Boolean(campaignErrors.endDate)}
                aria-describedby={campaignErrors.endDate ? 'campaign-end-error' : undefined}
                onChange={(e) => {
                  setCampaignValues((prev) => ({ ...prev, endDate: e.target.value }));
                  if (campaignErrors.endDate) {
                    setCampaignErrors((prev) => ({ ...prev, endDate: undefined }));
                  }
                }}
                onBlur={() => {
                  const check = validateCampaignForm(campaignValues, {
                    isEdit: Boolean(editingCampaign),
                    originalEndDate: editingCampaign?.endDate ?? null,
                  });
                  setCampaignErrors((prev) => ({ ...prev, endDate: check.errors.endDate }));
                }}
              />
            </FormField>
          </div>

          <FormField
            label="Đối tượng vận động"
            htmlFor="campaign-audience"
            errorId="campaign-audience-error"
            error={campaignErrors.audience}
          >
            <Input
              id="campaign-audience"
              value={campaignValues.audience}
              hasError={Boolean(campaignErrors.audience)}
              aria-describedby={campaignErrors.audience ? 'campaign-audience-error' : undefined}
              placeholder="VD: Con cháu đã đi làm (không giới hạn quyền đóng góp)"
              onChange={(e) => {
                setCampaignValues((prev) => ({ ...prev, audience: e.target.value }));
                if (campaignErrors.audience) {
                  setCampaignErrors((prev) => ({ ...prev, audience: undefined }));
                }
              }}
            />
          </FormField>

          <FormField
            label="Nội dung chi tiết"
            htmlFor="campaign-purpose"
            errorId="campaign-purpose-error"
            error={campaignErrors.purpose}
          >
            <textarea
              id="campaign-purpose"
              className={`ui-input${campaignErrors.purpose ? ' has-error' : ''}`}
              rows={3}
              value={campaignValues.purpose}
              aria-invalid={Boolean(campaignErrors.purpose)}
              aria-describedby={campaignErrors.purpose ? 'campaign-purpose-error' : undefined}
              placeholder="Mô tả kế hoạch sử dụng số tiền vận động..."
              onChange={(e) => {
                setCampaignValues((prev) => ({ ...prev, purpose: e.target.value }));
                if (campaignErrors.purpose) {
                  setCampaignErrors((prev) => ({ ...prev, purpose: undefined }));
                }
              }}
            />
          </FormField>
        </form>
      </Modal>

      {/* Modal Đóng đợt huy động */}
      <Modal
        isOpen={Boolean(closingCampaign)}
        onClose={() => !closeCampaignMutation.isPending && setClosingCampaign(null)}
        title="Đóng đợt huy động"
        footer={
          <div className="funds-modal-footer">
            <Button
              variant="secondary"
              disabled={closeCampaignMutation.isPending}
              onClick={() => setClosingCampaign(null)}
            >
              Hủy
            </Button>
            <Button
              variant="danger"
              type="submit"
              form="close-campaign-form"
              isLoading={closeCampaignMutation.isPending}
            >
              Xác nhận đóng đợt
            </Button>
          </div>
        }
      >
        {closingCampaign && (
          <form
            id="close-campaign-form"
            onSubmit={handleCloseCampaignSubmit}
            noValidate
            className="stack-md"
          >
            <div className="funds-readonly-note">
              Đang đóng đợt <strong>{closingCampaign.name}</strong> (đã ghi nhận{' '}
              <strong>{formatVnd(closingCampaign.raisedAmount)}</strong>, hạn kết thúc{' '}
              <strong>{formatIsoDateVi(closingCampaign.endDate)}</strong>).
            </div>

            {earlyClose && (
              <div className="funds-warning-box" role="note">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  Đợt huy động này chưa đến ngày kết thúc. Vui lòng ghi rõ lý do đóng sớm.
                </span>
              </div>
            )}

            <FormField
              label={earlyClose ? 'Lý do đóng sớm' : 'Ghi chú đóng đợt (tùy chọn)'}
              htmlFor="close-campaign-reason"
              errorId="close-campaign-reason-error"
              required={earlyClose}
              error={closeError}
            >
              <textarea
                id="close-campaign-reason"
                className={`ui-input${closeError ? ' has-error' : ''}`}
                rows={3}
                value={closeReason}
                aria-invalid={Boolean(closeError)}
                aria-describedby={closeError ? 'close-campaign-reason-error' : undefined}
                placeholder={
                  earlyClose
                    ? 'VD: Đã đạt đủ kinh phí sớm hơn kế hoạch...'
                    : 'Nhập ghi chú tổng kết (nếu có)...'
                }
                onChange={(e) => {
                  setCloseReason(e.target.value);
                  if (closeError) setCloseError('');
                }}
              />
            </FormField>
          </form>
        )}
      </Modal>
      <ContributionModal
        isOpen={contribModalOpen}
        onClose={() => setContribModalOpen(false)}
        campaigns={allCampaigns}
        defaultCampaignId={contribDefaultCampaignId}
      />

      <HonorsModal
        isOpen={honorsModalOpen}
        onClose={() => setHonorsModalOpen(false)}
        campaigns={allCampaigns}
        selectedCampaignId={honorsCampaignId}
        onChangeCampaignId={setHonorsCampaignId}
      />

      <ExpenseModal
        isOpen={expenseModalOpen}
        onClose={() => setExpenseModalOpen(false)}
        manageableFunds={manageableFunds}
        defaultFundId={expenseDefaultFundId}
        onCreated={(tx) => {
          rememberTransaction(tx);
        }}
      />

      <TransactionDetailModal
        transactionId={selectedTransactionId}
        manageableFundIds={manageableFundIds}
        fundBalancesById={fundBalancesById}
        onClose={() => handleOpenTransaction(null)}
        onLoadedTransaction={rememberTransaction}
        onRememberTransaction={rememberTransaction}
        onTransactionReversed={markTransactionReversed}
        onSelectTransaction={(tx) => {
          rememberTransaction(tx);
          handleOpenTransaction(tx.id);
        }}
      />
    </div>
  );
}
