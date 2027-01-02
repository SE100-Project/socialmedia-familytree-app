import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { CampaignList } from '../components/funds/CampaignList';
import { CloseCampaignDialog } from '../components/funds/CloseCampaignDialog';
import { ContributionModal } from '../components/funds/ContributionModal';
import { ExpenseModal } from '../components/funds/ExpenseModal';
import { FundFormDialog } from '../components/funds/FundFormDialog';
import {
  FundManagement,
  type FundManagementTab,
} from '../components/funds/FundManagement';
import { FundOverview } from '../components/funds/FundOverview';
import { HonorsModal } from '../components/funds/HonorsModal';
import type { LedgerTransactionMode } from '../components/funds/LedgerPanel';
import { MyContributions } from '../components/funds/MyContributions';
import { ReviewContributionDialog } from '../components/funds/ReviewContributionDialog';
import { TransactionDetailModal } from '../components/funds/TransactionDetailModal';
import {
  FUND_QUERY_KEYS,
  fundsApi,
  type CampaignView,
  type ContributionView,
  type FundView,
} from '../lib/funds-api';
import { genealogyApi } from '../lib/genealogy-api';
import { useT } from '../lib/i18n';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { useCreateIntent } from '../lib/use-create-intent';
import '../components/funds/funds.css';

export function FundsPage() {
  const { user } = useMe();
  const t = useT();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);
  const isManager = clanHead || managedBranchIds.length > 0;

  const rawTab = searchParams.get('tab');
  const rawScope = searchParams.get('scope');
  const fundIdParam = searchParams.get('fundId') ?? '';
  const contributeCampaignParam = searchParams.get('contribute');
  const selectedContributionId = searchParams.get('contributionId');
  const selectedTransactionId = searchParams.get('transactionId');

  // Điều hướng chuẩn hóa cho thành viên không có quyền quản lý (A3)
  useEffect(() => {
    if (isManager) return;
    if (rawTab === 'contributions' && rawScope === 'managed') {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('scope', 'mine');
          return next;
        },
        { replace: true },
      );
    } else if (rawTab === 'expenses') {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('tab');
          return next;
        },
        { replace: true },
      );
    }
  }, [isManager, rawTab, rawScope, setSearchParams]);

  // Xác định màn hiển thị theo A3
  type ScreenView = 'overview' | 'mine' | 'management' | 'campaigns-readonly';
  let screenView: ScreenView = 'overview';
  let managementTab: FundManagementTab = 'contributions';

  if (rawTab === 'contributions') {
    const effectiveScope =
      rawScope === 'mine'
        ? 'mine'
        : rawScope === 'managed'
          ? isManager
            ? 'managed'
            : 'mine'
          : isManager
            ? 'managed'
            : 'mine';
    if (effectiveScope === 'managed') {
      screenView = 'management';
      managementTab = 'contributions';
    } else {
      screenView = 'mine';
    }
  } else if (rawTab === 'expenses') {
    if (isManager) {
      screenView = 'management';
      managementTab = 'expenses';
    } else {
      screenView = 'overview';
    }
  } else if (rawTab === 'campaigns') {
    if (isManager) {
      screenView = 'management';
      managementTab = 'campaigns';
    } else {
      screenView = 'campaigns-readonly';
    }
  }

  // Các hộp thoại
  const [fundDialogOpen, setFundDialogOpen] = useState(false);
  const [editingFund, setEditingFund] = useState<FundView | null>(null);
  const [closingCampaign, setClosingCampaign] = useState<CampaignView | null>(null);

  const [contribModalOpen, setContribModalOpen] = useState(false);
  const [contribDefaultCampaignId, setContribDefaultCampaignId] = useState<string | undefined>();
  const [selectedContribution, setSelectedContribution] = useState<ContributionView | null>(null);
  const [honorsModalOpen, setHonorsModalOpen] = useState(false);
  const [honorsCampaignId, setHonorsCampaignId] = useState('');
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseDefaultFundId, setExpenseDefaultFundId] = useState<string | undefined>();
  const [txInitialMode, setTxInitialMode] = useState<LedgerTransactionMode>('view');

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

  const allFundsQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.options(),
    queryFn: () => fundsApi.listFunds({ limit: 100 }),
    staleTime: 30_000,
  });

  const allCampaignsQuery = useQuery({
    queryKey: FUND_QUERY_KEYS.campaignOptions(),
    queryFn: () => fundsApi.listCampaigns({ limit: 100 }),
    staleTime: 30_000,
  });

  // Mở sẵn hộp thoại đóng góp khi đi từ thẻ gây quỹ trên Bảng tin (?contribute=<campaignId>)
  // Chờ danh sách đợt huy động tải xong để tránh race condition khi chọn sẵn đợt.
  useEffect(() => {
    if (!contributeCampaignParam || allCampaignsQuery.isPending) return;
    setContribDefaultCampaignId(contributeCampaignParam);
    setContribModalOpen(true);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('contribute');
        return next;
      },
      { replace: true },
    );
  }, [contributeCampaignParam, allCampaignsQuery.isPending, setSearchParams]);

  const allFunds = useMemo(() => allFundsQuery.data?.items ?? [], [allFundsQuery.data]);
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

  function handleSelectOverviewFund(nextFundId: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextFundId) next.set('fundId', nextFundId);
        else next.delete('fundId');
        return next;
      },
      { replace: true },
    );
  }

  function handleManagementTabChange(nextTab: FundManagementTab) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', nextTab);
        if (nextTab === 'contributions') {
          next.set('scope', 'managed');
        } else {
          next.delete('scope');
          next.delete('contributionId');
        }
        if (nextTab !== 'campaigns') {
          next.delete('fundId');
        }
        if (nextTab !== 'expenses') {
          next.delete('transactionId');
        }
        return next;
      },
      { replace: true },
    );
  }

  function handleCampaignFundFilterChange(nextFundId: string) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (nextFundId) next.set('fundId', nextFundId);
        else next.delete('fundId');
        return next;
      },
      { replace: true },
    );
  }

  function handleSelectContribution(id: string | null, item?: ContributionView) {
    setSelectedContribution(id ? (item ?? null) : null);
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) {
          next.set('contributionId', id);
        } else {
          next.delete('contributionId');
        }
        return next;
      },
      { replace: true },
    );
  }

  function handleOpenTransaction(id: string | null, mode: LedgerTransactionMode = 'view') {
    setTxInitialMode(mode);
    if (id) {
      setSelectedContribution(null);
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) {
          next.set('transactionId', id);
          next.delete('contributionId');
        } else {
          next.delete('transactionId');
        }
        return next;
      },
      { replace: true },
    );
  }

  function openCreateFundDialog() {
    setEditingFund(null);
    setFundDialogOpen(true);
  }

  function openEditFundDialog(fund: FundView) {
    setEditingFund(fund);
    setFundDialogOpen(true);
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

  function openCreateCampaign(defaultFundId?: string) {
    const query = defaultFundId ? `?fundId=${encodeURIComponent(defaultFundId)}` : '';
    navigate(`/funds/campaigns/new${query}`);
  }

  function openEditCampaign(campaign: CampaignView) {
    navigate(`/funds/campaigns/${encodeURIComponent(campaign.id)}/edit`);
  }

  const wantsNewCampaign = rawTab === 'campaigns' && searchParams.get('new') === '1';

  useCreateIntent({
    ready:
      rawTab === 'campaigns'
        ? !allFundsQuery.isPending && manageableFunds.length === 0
        : true,
    allowed:
      rawTab === 'contributions'
        ? true
        : rawTab === 'expenses'
          ? isManager
          : false,
    onOpen: () => {
      if (rawTab === 'contributions') {
        openContributionModal();
      } else if (rawTab === 'expenses') {
        openExpenseModal();
      }
    },
  });

  if (wantsNewCampaign && !allFundsQuery.isPending && manageableFunds.length > 0) {
    const query = fundIdParam ? `?fundId=${encodeURIComponent(fundIdParam)}` : '';
    return <Navigate to={`/funds/campaigns/new${query}`} replace />;
  }

  return (
    <div className="page-container">
      {screenView === 'overview' && (
        <FundOverview
          funds={allFunds}
          isLoadingFunds={allFundsQuery.isLoading}
          isErrorFunds={allFundsQuery.isError}
          fundsError={allFundsQuery.error}
          onRetryFunds={() => void allFundsQuery.refetch()}
          selectedFundId={fundIdParam}
          onSelectFundId={handleSelectOverviewFund}
          allCampaigns={allCampaigns}
          canCreateFund={isManager}
          onCreateFund={openCreateFundDialog}
          onOpenContribution={openContributionModal}
          onOpenHonors={openHonorsModal}
          onOpenTransaction={(txId) => handleOpenTransaction(txId, 'view')}
        />
      )}

      {screenView === 'mine' && (
        <MyContributions
          allCampaigns={allCampaigns}
          onOpenContribution={openContributionModal}
          onOpenHonors={openHonorsModal}
          onSelectContribution={(id, item) => handleSelectContribution(id, item)}
          onOpenTransaction={(txId) => handleOpenTransaction(txId, 'view')}
        />
      )}

      {screenView === 'management' && (
        <FundManagement
          activeTab={managementTab}
          onTabChange={handleManagementTabChange}
          allFunds={allFunds}
          manageableFunds={manageableFunds}
          isLoadingFunds={allFundsQuery.isLoading}
          isErrorFunds={allFundsQuery.isError}
          fundsError={allFundsQuery.error}
          onRetryFunds={() => void allFundsQuery.refetch()}
          allCampaigns={allCampaigns}
          canCreateFund={isManager}
          isClanHead={clanHead}
          fundIdFilter={fundIdParam}
          onFundIdFilterChange={handleCampaignFundFilterChange}
          onCreateFund={openCreateFundDialog}
          onEditFund={openEditFundDialog}
          onOpenExpense={openExpenseModal}
          onCreateCampaign={openCreateCampaign}
          onEditCampaign={openEditCampaign}
          onCloseCampaign={(campaign) => setClosingCampaign(campaign)}
          onOpenContribution={openContributionModal}
          onOpenHonors={openHonorsModal}
          onSelectContribution={(id, item) => handleSelectContribution(id, item)}
          onOpenTransaction={(txId, mode) => handleOpenTransaction(txId, mode)}
        />
      )}

      {screenView === 'campaigns-readonly' && (
        <div className="fd-page">
          <header className="fd-page-head">
            <h1 className="fd-title">{t('Đợt vận động')}</h1>
          </header>
          <CampaignList
            allFunds={allFunds}
            fundIdFilter={fundIdParam}
            onFundIdFilterChange={handleCampaignFundFilterChange}
            onContribute={openContributionModal}
            onOpenHonors={openHonorsModal}
          />
        </div>
      )}

      <FundFormDialog
        isOpen={fundDialogOpen}
        editingFund={editingFund}
        clanHead={clanHead}
        managedBranchIds={managedBranchIds}
        manageableBranches={manageableBranches}
        onClose={() => {
          setFundDialogOpen(false);
          setEditingFund(null);
        }}
      />

      <CloseCampaignDialog
        campaign={closingCampaign}
        onClose={() => setClosingCampaign(null)}
      />

      <ContributionModal
        isOpen={contribModalOpen}
        onClose={() => setContribModalOpen(false)}
        campaigns={allCampaigns}
        defaultCampaignId={contribDefaultCampaignId}
      />

      <ReviewContributionDialog
        contributionId={selectedContributionId}
        initialContribution={selectedContribution}
        isClanHead={clanHead}
        allFunds={allFunds}
        allowHonorToggle={screenView === 'mine'}
        onClose={() => handleSelectContribution(null)}
        onOpenTransaction={(txId) => handleOpenTransaction(txId, 'view')}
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
      />

      <TransactionDetailModal
        transactionId={selectedTransactionId}
        initialMode={txInitialMode}
        manageableFundIds={manageableFundIds}
        fundBalancesById={fundBalancesById}
        onClose={() => handleOpenTransaction(null)}
        onSelectTransaction={(tx) => {
          handleOpenTransaction(tx.id, 'view');
        }}
      />
    </div>
  );
}
