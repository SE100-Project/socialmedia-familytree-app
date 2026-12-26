import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  ClipboardList,
  Clock,
  Filter,
  Lock,
  RefreshCw,
  RotateCcw,
  User,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, FormField, Input, Spinner } from '../components/ui';
import {
  auditApi,
  buildAuditDiffRows,
  CLAN_ACTION_OPTIONS,
  CLAN_ENTITY_OPTIONS,
  formatActionLabel,
  formatAuditDateTime,
  formatEntityTypeLabel,
  TECH_ACTION_OPTIONS,
  TECH_ENTITY_OPTIONS,
  type AuditLogItem,
} from '../lib/audit-api';
import { genealogyApi } from '../lib/genealogy-api';
import { canViewAuditLogs, formatRoleLabel, isPureTechSupport, useMe } from '../lib/me';

export function AuditLogsPage() {
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const pureTech = isPureTechSupport(user);
  const allowed = canViewAuditLogs(user);

  const entityOptions = pureTech ? TECH_ENTITY_OPTIONS : CLAN_ENTITY_OPTIONS;
  const actionOptions = pureTech ? TECH_ACTION_OPTIONS : CLAN_ACTION_OPTIONS;

  const rawEntity = (searchParams.get('entityType') ?? '').trim().toUpperCase();
  const entityType = entityOptions.some((opt) => opt.value === rawEntity) ? rawEntity : '';
  const [action, setAction] = useState('');
  const [branchId, setBranchId] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const dateRangeInvalid = Boolean(fromDate && toDate && fromDate > toDate);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: () => genealogyApi.listBranches(50),
    enabled: allowed && !pureTech,
  });

  const logsQuery = useInfiniteQuery({
    queryKey: ['audit-logs', 'list', { entityType, action, branchId, fromDate, toDate, pureTech }],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      auditApi.list({
        entityType: entityType || undefined,
        action: action || undefined,
        branchId: !pureTech && branchId ? branchId : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        cursor: pageParam,
        limit: 20,
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: allowed && !dateRangeInvalid,
  });

  const items = useMemo(
    () => logsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [logsQuery.data],
  );

  const activeSelectedId = selectedId ?? items[0]?.id ?? null;

  const detailQuery = useQuery({
    queryKey: ['audit-logs', 'detail', activeSelectedId],
    queryFn: () => auditApi.getById(activeSelectedId!),
    enabled: allowed && Boolean(activeSelectedId),
  });

  const activeLog: AuditLogItem | null =
    detailQuery.data ?? items.find((item) => item.id === activeSelectedId) ?? null;

  const diffRows = activeLog ? buildAuditDiffRows(activeLog.before, activeLog.after) : [];

  function onResetFilters() {
    setAction('');
    setBranchId('');
    setFromDate('');
    setToDate('');
    setSelectedId(null);
    if (searchParams.toString()) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('entityType');
          return next;
        },
        { replace: true },
      );
    }
  }

  if (!allowed) {
    return (
      <div className="stack-md">
        <div className="page-header">
          <div>
            <h1 className="page-title">Nhật ký hoạt động</h1>
          </div>
        </div>
        <div role="alert" className="alert alert-error">
          Chỉ Trưởng họ, Trưởng chi hoặc Kỹ thuật viên mới có quyền tra cứu nhật ký hoạt động.
        </div>
      </div>
    );
  }

  const hasFilters = Boolean(entityType || action || branchId || fromDate || toDate);

  return (
    <div className="stack-md">
      <div className="page-header">
        <div>
          <h1 className="page-title">
            {pureTech ? 'Nhật ký Hệ thống' : 'Nhật ký Hoạt động Gia tộc'}
          </h1>
          <p className="page-subtitle">
            {pureTech
              ? 'Tra cứu lịch sử thay đổi về tài khoản, phân quyền và vận hành hệ thống trong phạm vi được phân công.'
              : 'Theo dõi minh bạch mọi thay đổi quan trọng về hồ sơ, quan hệ gia phả, phê duyệt và quản lý chi phái.'}
          </p>
        </div>
        <div className="row-wrap">
          <span className="badge badge-brand">{formatRoleLabel(user)}</span>
          <Button
            variant="secondary"
            size="sm"
            isLoading={logsQuery.isFetching && !logsQuery.isFetchingNextPage}
            onClick={() => void logsQuery.refetch()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            Làm mới
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <section className="card stack-sm" aria-label="Bộ lọc nhật ký">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div className="row-wrap" style={{ gap: 8 }}>
            <Filter size={16} color="var(--brand-primary)" aria-hidden="true" />
            <strong style={{ fontSize: '0.94rem' }}>Bộ lọc tra cứu</strong>
          </div>
          {hasFilters && (
            <Button size="sm" variant="ghost" onClick={onResetFilters}>
              <RotateCcw size={14} aria-hidden="true" />
              Đặt lại bộ lọc
            </Button>
          )}
        </div>

        <div className="filter-bar">
          <FormField label="Nhóm đối tượng" htmlFor="audit-filter-entity">
            <select
              id="audit-filter-entity"
              className="select-input"
              value={entityType}
              onChange={(e) => {
                const nextEntity = e.target.value;
                setSearchParams(
                  (prev) => {
                    const next = new URLSearchParams(prev);
                    if (nextEntity) next.set('entityType', nextEntity);
                    else next.delete('entityType');
                    return next;
                  },
                  { replace: true },
                );
                setSelectedId(null);
              }}
            >
              {entityOptions.map((opt) => (
                <option key={opt.value || 'ALL'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </FormField>

          <FormField label="Loại thao tác" htmlFor="audit-filter-action">
            <select
              id="audit-filter-action"
              className="select-input"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setSelectedId(null);
              }}
            >
              {actionOptions.map((opt) => (
                <option key={opt.value || 'ALL'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </FormField>

          {!pureTech && (
            <FormField label="Chi phái" htmlFor="audit-filter-branch">
              <select
                id="audit-filter-branch"
                className="select-input"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                  setSelectedId(null);
                }}
              >
                <option value="">Tất cả chi phái trong phạm vi</option>
                {(branchesQuery.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </FormField>
          )}

          <FormField label="Từ ngày" htmlFor="audit-filter-from">
            <Input
              id="audit-filter-from"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setSelectedId(null);
              }}
            />
          </FormField>

          <FormField label="Đến ngày" htmlFor="audit-filter-to">
            <Input
              id="audit-filter-to"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setSelectedId(null);
              }}
            />
          </FormField>
        </div>

        {dateRangeInvalid && (
          <div role="alert" className="alert alert-error">
            Ngày bắt đầu không được lớn hơn ngày kết thúc. Vui lòng chọn lại khoảng thời gian.
          </div>
        )}
      </section>

      {logsQuery.isError && (
        <div
          role="alert"
          className="alert alert-error row-wrap"
          style={{ justifyContent: 'space-between' }}
        >
          <span>
            {(logsQuery.error as Error)?.message || 'Không tải được dữ liệu nhật ký hoạt động.'}
          </span>
          <Button size="sm" variant="secondary" onClick={() => void logsQuery.refetch()}>
            Thử lại
          </Button>
        </div>
      )}

      {/* Master-Detail Split View */}
      <div className="audit-split-grid">
        {/* Left: Log Table */}
        <section className="card stack-md" style={{ minWidth: 0 }} aria-label="Danh sách nhật ký">
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Danh sách bản ghi
            </h2>
            <span className="badge badge-muted">
              Đang hiển thị {items.length.toLocaleString('vi-VN')} bản ghi
            </span>
          </div>

          {logsQuery.isLoading ? (
            <Spinner />
          ) : items.length === 0 ? (
            <div className="empty-state-panel">
              <div className="empty-state-icon" aria-hidden="true">
                <ClipboardList size={24} />
              </div>
              <h3>Chưa tìm thấy bản ghi phù hợp</h3>
              <p>
                {hasFilters
                  ? 'Thử bỏ bớt điều kiện lọc hoặc mở rộng khoảng thời gian để xem nhiều kết quả hơn.'
                  : pureTech
                    ? 'Hiện chưa có sự kiện kỹ thuật nào phát sinh trong phạm vi bạn phụ trách.'
                    : 'Chưa có hoạt động nào được ghi nhận trong phạm vi quản lý của bạn.'}
              </p>
              {hasFilters && (
                <Button size="sm" variant="secondary" onClick={onResetFilters}>
                  Xóa bộ lọc
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="ui-table-wrap">
                <table className="ui-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Nhóm</th>
                      <th>Thao tác</th>
                      <th>Người thực hiện</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const isSelected = activeSelectedId === item.id;
                      return (
                        <tr
                          key={item.id}
                          className={`audit-row${isSelected ? ' is-selected' : ''}`}
                          onClick={() => setSelectedId(item.id)}
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedId(item.id);
                            }
                          }}
                        >
                          <td style={{ whiteSpace: 'nowrap', fontSize: '0.85rem' }}>
                            {formatAuditDateTime(item.at)}
                          </td>
                          <td>
                            <span className="badge badge-brand">
                              {formatEntityTypeLabel(item.entityType)}
                            </span>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{formatActionLabel(item.action)}</div>
                            {item.reason && (
                              <div
                                style={{
                                  fontSize: '0.81rem',
                                  color: 'var(--text-secondary)',
                                  marginTop: 2,
                                }}
                              >
                                {item.reason}
                              </div>
                            )}
                          </td>
                          <td>
                            <code>{item.actor?.accountCode ?? 'Hệ thống'}</code>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {logsQuery.hasNextPage && (
                <div style={{ textAlign: 'center' }}>
                  <Button
                    variant="secondary"
                    isLoading={logsQuery.isFetchingNextPage}
                    onClick={() => void logsQuery.fetchNextPage()}
                  >
                    Xem thêm bản ghi cũ hơn
                  </Button>
                </div>
              )}
            </>
          )}
        </section>

        {/* Right: Selected Record Details */}
        <aside className="card stack-md audit-detail-panel" aria-label="Chi tiết bản ghi đã chọn">
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Chi tiết thay đổi
            </h2>
            {activeLog && (
              <span className="badge badge-brand">
                {formatEntityTypeLabel(activeLog.entityType)}
              </span>
            )}
          </div>

          {!activeLog ? (
            <div className="empty-state-panel" style={{ padding: '28px 16px' }}>
              <p style={{ margin: 0 }}>
                Chọn một dòng trong danh sách bên trái để xem chi tiết thông tin trước và sau khi
                thay đổi.
              </p>
            </div>
          ) : detailQuery.isLoading && !detailQuery.data ? (
            <Spinner />
          ) : (
            <>
              <div className="stack-sm">
                <div style={{ fontSize: '1.05rem', fontWeight: 700 }}>
                  {formatActionLabel(activeLog.action)}
                </div>
                <div className="audit-meta-chips">
                  <span className="badge badge-muted">
                    <Clock size={13} aria-hidden="true" />
                    {formatAuditDateTime(activeLog.at)}
                  </span>
                  <span className="badge badge-muted">
                    <User size={13} aria-hidden="true" />
                    {activeLog.actor?.accountCode ?? 'Hệ thống tự động'}
                  </span>
                </div>
              </div>

              {activeLog.reason && (
                <div className="alert alert-info">
                  <strong>Lý do / ghi chú:</strong> {activeLog.reason}
                </div>
              )}

              <div className="stack-sm">
                <strong style={{ fontSize: '0.9rem' }}>Đối chiếu trước và sau thay đổi</strong>
                {diffRows.length > 0 ? (
                  <div className="ui-table-wrap">
                    <table className="ui-table" style={{ minWidth: 280 }}>
                      <thead>
                        <tr>
                          <th>Mục thông tin</th>
                          <th>Trước</th>
                          <th>Sau</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diffRows.map((row) => (
                          <tr key={row.key}>
                            <td>
                              <strong>{row.label}</strong>
                            </td>
                            <td style={{ color: 'var(--text-secondary)' }}>{row.beforeText}</td>
                            <td
                              style={{
                                color: row.changed ? 'var(--brand-primary)' : 'var(--text-primary)',
                                fontWeight: row.changed ? 600 : 400,
                              }}
                            >
                              {row.afterText}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
                    Thao tác này không có thay đổi trường thông tin hiển thị thêm.
                  </p>
                )}
              </div>

              <div className="privacy-footnote">
                <Lock size={14} aria-hidden="true" />
                <span>
                  Mọi thông tin nhạy cảm (mật khẩu, khóa bảo mật) luôn được hệ thống tự động ẩn để
                  đảm bảo an toàn.
                </span>
              </div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
