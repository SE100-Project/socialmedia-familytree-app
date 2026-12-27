import { useInfiniteQuery } from '@tanstack/react-query';
import { ClipboardCheck, FileSearch, LifeBuoy, Plus, RefreshCw, Wrench, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CreateTicketModal } from '../components/support/CreateTicketModal';
import { TicketDetailModal } from '../components/support/TicketDetailModal';
import { Button, Tabs, tabPanelProps } from '../components/ui';
import { getManagedBranchIds, isClanHead, isTechSupport, useMe } from '../lib/me';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_QUERY_KEYS,
  SUPPORT_STATUS_LABELS,
  supportApi,
  type SupportTicketStatus,
  type TicketListScope,
} from '../lib/support-api';

const STATUS_BADGE_CLASS: Record<SupportTicketStatus, string> = {
  PENDING: 'badge-accent',
  CONFIRMED: 'badge-info',
  IN_PROGRESS: 'badge-brand',
  NEEDS_FURTHER: 'badge-accent',
  RESOLVED: 'badge-success',
  REJECTED: 'badge-muted',
  CANCELLED: 'badge-muted',
};

const ALL_STATUSES: SupportTicketStatus[] = [
  'PENDING',
  'CONFIRMED',
  'IN_PROGRESS',
  'NEEDS_FURTHER',
  'RESOLVED',
  'REJECTED',
  'CANCELLED',
];

const TECHNICAL_STATUSES: SupportTicketStatus[] = [
  'CONFIRMED',
  'IN_PROGRESS',
  'NEEDS_FURTHER',
  'RESOLVED',
  'REJECTED',
];

function formatDateVi(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function SupportTicketsPage() {
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();

  const hasProfile = Boolean(user?.profileId);
  const canConfirm = hasProfile && (isClanHead(user) || getManagedBranchIds(user).length > 0);
  const isTech = isTechSupport(user);

  const availableScopes = useMemo<TicketListScope[]>(() => {
    const scopes: TicketListScope[] = [];
    if (isTech) scopes.push('technical');
    if (canConfirm) scopes.push('managed');
    if (hasProfile) scopes.push('mine');
    return scopes;
  }, [isTech, canConfirm, hasProfile]);

  const rawScope = searchParams.get('scope') as TicketListScope | null;
  const activeScope: TicketListScope =
    rawScope && availableScopes.includes(rawScope)
      ? rawScope
      : (availableScopes[0] ?? 'mine');
  const selectedTicketId = searchParams.get('ticketId');

  const [statusByScope, setStatusByScope] = useState<
    Record<TicketListScope, SupportTicketStatus | ''>
  >({
    technical: 'CONFIRMED',
    managed: 'PENDING',
    mine: '',
  });
  const statusFilter = statusByScope[activeScope];
  const statusOptions = activeScope === 'technical' ? TECHNICAL_STATUSES : ALL_STATUSES;
  const [createOpen, setCreateOpen] = useState(false);

  const allowed = availableScopes.length > 0;

  const listQuery = useInfiniteQuery({
    queryKey: SUPPORT_QUERY_KEYS.list(activeScope, statusFilter),
    initialPageParam: undefined as string | undefined,
    enabled: allowed,
    queryFn: ({ pageParam }) =>
      supportApi.list({
        scope: activeScope,
        status: statusFilter || undefined,
        cursor: pageParam,
        limit: 20,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchOnMount: 'always',
  });

  const items = useMemo(
    () => listQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [listQuery.data],
  );

  function handleScopeChange(nextScope: TicketListScope) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('scope', nextScope);
        next.delete('ticketId');
        return next;
      },
      { replace: true },
    );
  }

  function handleSelectTicket(id: string | null) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set('ticketId', id);
        else next.delete('ticketId');
        return next;
      },
      { replace: true },
    );
  }

  if (!allowed) {
    return (
      <div className="page-container stack-md">
        <div className="page-header">
          <div>
            <h1 className="page-title">Phiếu hỗ trợ dữ liệu</h1>
          </div>
        </div>
        <div className="card funds-state-box">
          <LifeBuoy size={28} aria-hidden="true" className="muted-text" />
          <p className="funds-state-title">Chưa có quyền gửi phiếu hỗ trợ</p>
          <p className="muted-text">
            Bạn cần hoàn tất gia nhập dòng họ trước khi gửi phiếu yêu cầu hỗ trợ dữ liệu.
          </p>
          <Link to="/onboarding" className="ui-btn ui-btn--primary ui-btn--sm">
            Về trang tham gia dòng họ
          </Link>
        </div>
      </div>
    );
  }

  const tabs = availableScopes.map((scope) => {
    if (scope === 'technical') {
      return { id: scope, label: 'Hàng đợi kỹ thuật', icon: <Wrench size={16} /> };
    }
    if (scope === 'managed') {
      return { id: scope, label: 'Chờ xác nhận', icon: <ClipboardCheck size={16} /> };
    }
    return { id: scope, label: 'Phiếu của tôi', icon: <LifeBuoy size={16} /> };
  });

  return (
    <div className="page-container funds-page stack-md">
      <div className="page-header funds-page-header">
        <div>
          <h1 className="page-title">Phiếu hỗ trợ dữ liệu</h1>
          <p className="page-subtitle">
            Theo dõi yêu cầu đính chính hồ sơ đã mất, lỗi liên kết tài khoản và sự cố dữ liệu qua
            quy trình xác nhận minh bạch.
          </p>
        </div>
        <div className="funds-page-toolbar">
          <Button
            variant="secondary"
            size="sm"
            isLoading={listQuery.isFetching && !listQuery.isFetchingNextPage}
            onClick={() => void listQuery.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            <span>Làm mới</span>
          </Button>
          {hasProfile && (
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus size={15} aria-hidden="true" />
              <span>Gửi phiếu hỗ trợ</span>
            </Button>
          )}
        </div>
      </div>

      {tabs.length > 1 && (
        <Tabs<TicketListScope>
          idPrefix="support-page"
          label="Phạm vi phiếu hỗ trợ"
          tabs={tabs}
          value={activeScope}
          onChange={handleScopeChange}
        />
      )}

      <div {...tabPanelProps('support-page', activeScope)} className="stack-md">
        <div className="funds-filter-bar">
          <label className="funds-filter-field">
            <span>Trạng thái</span>
            <select
              className="ui-input"
              value={statusFilter}
              onChange={(e) =>
                setStatusByScope((prev) => ({
                  ...prev,
                  [activeScope]: e.target.value as SupportTicketStatus | '',
                }))
              }
            >
              <option value="">Tất cả trạng thái</option>
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {SUPPORT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
          {statusFilter && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setStatusByScope((prev) => ({ ...prev, [activeScope]: '' }))}
            >
              <X size={14} aria-hidden="true" />
              <span>Xóa bộ lọc</span>
            </Button>
          )}
        </div>

        {listQuery.isLoading ? (
          <div className="funds-skeleton-grid" aria-busy="true" aria-label="Đang tải phiếu hỗ trợ">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="card fund-skeleton-card" aria-hidden="true">
                <span className="fund-skeleton-bar fund-skeleton-bar--short" />
                <span className="fund-skeleton-bar fund-skeleton-bar--title" />
                <span className="fund-skeleton-bar fund-skeleton-bar--long" />
              </div>
            ))}
          </div>
        ) : listQuery.isError && items.length === 0 ? (
          <div className="card funds-state-box">
            <p className="funds-state-title">Không thể tải danh sách phiếu hỗ trợ</p>
            <p className="muted-text">
              {listQuery.error instanceof Error ? listQuery.error.message : 'Vui lòng thử lại.'}
            </p>
            <Button variant="secondary" size="sm" onClick={() => void listQuery.refetch()}>
              Thử lại
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="card funds-state-box">
            <LifeBuoy size={28} aria-hidden="true" className="muted-text" />
            <p className="funds-state-title">
              {statusFilter
                ? 'Không có phiếu hỗ trợ phù hợp với trạng thái đã chọn'
                : 'Chưa có phiếu hỗ trợ nào'}
            </p>
            <p className="muted-text">
              {activeScope === 'technical'
                ? 'Chỉ những phiếu đã được Trưởng chi hoặc Trưởng họ xác nhận mới chuyển tới hàng đợi kỹ thuật.'
                : activeScope === 'managed'
                  ? 'Các phiếu yêu cầu can thiệp dữ liệu trong phạm vi của bạn sẽ xuất hiện tại đây.'
                  : 'Khi cần hỗ trợ sửa hồ sơ đã mất hoặc lỗi dữ liệu, bạn có thể gửi phiếu mới.'}
            </p>
            {statusFilter && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setStatusByScope((prev) => ({ ...prev, [activeScope]: '' }))}
              >
                Xóa bộ lọc
              </Button>
            )}
          </div>
        ) : (
          <div className="stack-md">
            <div className="contrib-list">
              {items.map((ticket) => {
                const isTakeover =
                  ticket.status === 'IN_PROGRESS' && ticket.availableActions.includes('accept');
                return (
                  <article key={ticket.id} className="card contrib-card">
                    <div className="contrib-card-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="fund-card-badges">
                          <span className={`badge ${STATUS_BADGE_CLASS[ticket.status]}`}>
                            {SUPPORT_STATUS_LABELS[ticket.status]}
                          </span>
                          <span className="badge badge-muted">
                            {SUPPORT_CATEGORY_LABELS[ticket.category]}
                          </span>
                          {isTakeover && (
                            <span className="badge badge-accent">Cần tiếp quản</span>
                          )}
                        </div>
                        <h2 className="contrib-card-title">{ticket.title}</h2>
                        <p className="contrib-card-meta">
                          Người gửi: <strong>{ticket.requesterName}</strong>
                          {ticket.targetProfileName ? ` · Hồ sơ: ${ticket.targetProfileName}` : ''}{' '}
                          · {formatDateVi(ticket.createdAt)}
                        </p>
                      </div>
                    </div>
                    <p className="contrib-card-content">{ticket.description}</p>
                    <div className="fund-card-actions">
                      <Button
                        variant={ticket.availableActions.length > 0 ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => handleSelectTicket(ticket.id)}
                      >
                        <FileSearch size={14} aria-hidden="true" />
                        <span>
                          {isTakeover
                            ? 'Tiếp quản xử lý'
                            : ticket.availableActions.length > 0
                              ? 'Xem & xử lý'
                              : 'Xem chi tiết'}
                        </span>
                      </Button>
                    </div>
                  </article>
                );
              })}
            </div>

            {listQuery.hasNextPage && (
              <div className="funds-load-more">
                <Button
                  variant="secondary"
                  disabled={listQuery.isFetchingNextPage}
                  onClick={() => void listQuery.fetchNextPage()}
                >
                  {listQuery.isFetchingNextPage ? 'Đang tải thêm…' : 'Xem thêm phiếu'}
                </Button>
                {listQuery.isFetchNextPageError && (
                  <span className="funds-load-more-error" role="alert">
                    Không tải thêm được danh sách phiếu. Vui lòng thử lại.
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <CreateTicketModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        hasProfile={hasProfile}
      />

      <TicketDetailModal ticketId={selectedTicketId} onClose={() => handleSelectTicket(null)} />
    </div>
  );
}
