import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Crown,
  Database,
  Eye,
  KeyRound,
  LifeBuoy,
  Lock,
  RefreshCw,
  Server,
  Shield,
  ShieldCheck,
  UserCog,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Modal, Spinner, useToast } from '../components/ui';
import { api } from '../lib/api';
import {
  auditApi,
  buildAuditDiffRows,
  formatActionLabel,
  formatAuditDateTime,
  formatEntityTypeLabel,
  type AuditLogItem,
} from '../lib/audit-api';
import { formatRoleLabel, useMe } from '../lib/me';

interface HealthCheckSample {
  id: string;
  checkedAt: string;
  ok: boolean;
  latencyMs: number;
}

export function TechDashboardPage() {
  const { user } = useMe();
  const toast = useToast();
  const [copiedCode, setCopiedCode] = useState(false);
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null);
  const [checkHistory, setCheckHistory] = useState<HealthCheckSample[]>([]);

  const healthQuery = useQuery({
    queryKey: ['health', 'tech'],
    queryFn: async () => {
      const start = performance.now();
      const res = await api<{ status: string }>('/health');
      const latencyMs = Math.max(1, Math.round(performance.now() - start));
      const checkedAt = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return { ok: res.status === 'ok', latencyMs, checkedAt };
    },
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    const sample = healthQuery.data;
    if (!sample || healthQuery.dataUpdatedAt === 0) return;
    setCheckHistory((prev) => [
      {
        id: `${healthQuery.dataUpdatedAt}`,
        checkedAt: sample.checkedAt,
        ok: sample.ok,
        latencyMs: sample.latencyMs,
      },
      ...prev.filter((item) => item.id !== `${healthQuery.dataUpdatedAt}`).slice(0, 4),
    ]);
  }, [healthQuery.data, healthQuery.dataUpdatedAt]);

  const recentLogsQuery = useQuery({
    queryKey: ['audit-logs', 'tech-overview'],
    queryFn: () => auditApi.list({ limit: 8 }),
  });

  const detailQuery = useQuery({
    queryKey: ['audit-logs', 'detail', selectedLog?.id],
    queryFn: () => auditApi.getById(selectedLog!.id),
    enabled: Boolean(selectedLog?.id),
  });

  const logs = recentLogsQuery.data?.items ?? [];
  const accountAndRoleCount = logs.filter(
    (item) => item.entityType === 'ACCOUNT' || item.entityType === 'ROLE_ASSIGNMENT',
  ).length;
  const assignedClanCount = new Set(
    (user?.roles ?? []).filter((r) => r.type === 'TECH_SUPPORT').map((r) => r.clanId),
  ).size;

  const isHealthy = healthQuery.data?.ok === true && !healthQuery.isError;
  const activeDetail = detailQuery.data ?? selectedLog;
  const detailDiffRows = activeDetail
    ? buildAuditDiffRows(activeDetail.before, activeDetail.after)
    : [];

  async function onCopyAccountCode() {
    if (!user?.accountCode) return;
    try {
      await navigator.clipboard.writeText(user.accountCode);
      setCopiedCode(true);
      toast.show('success', 'Đã sao chép mã tài khoản của bạn.');
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      toast.show('info', `Mã tài khoản của bạn: ${user.accountCode}`);
    }
  }

  async function onRefreshAll() {
    await Promise.all([healthQuery.refetch(), recentLogsQuery.refetch()]);
    toast.show('success', 'Đã cập nhật tình trạng hệ thống mới nhất.');
  }

  return (
    <div className="stack-lg">
      {/* Operational Hero Banner */}
      <section className="hero-banner hero-banner--tech">
        <div className="hero-banner-content">
          <div className="hero-eyebrow">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Không gian Vận hành &amp; Hỗ trợ Kỹ thuật</span>
          </div>
          <h1 className="hero-title">Trung tâm Vận hành Hệ thống</h1>
          <p className="hero-subtitle">
            Theo dõi trạng thái hoạt động của máy chủ, kết nối cơ sở dữ liệu và tra cứu nhật ký
            tài khoản, phân quyền trong phạm vi được phân công.
          </p>
        </div>

        <div className="hero-actions">
          <Button
            variant="secondary"
            isLoading={healthQuery.isFetching || recentLogsQuery.isFetching}
            onClick={() => void onRefreshAll()}
          >
            <RefreshCw size={16} aria-hidden="true" />
            Kiểm tra hệ thống
          </Button>
          <Link to="/support?scope=technical" className="ui-btn ui-btn--secondary ui-btn--md">
            <LifeBuoy size={16} aria-hidden="true" />
            Phiếu hỗ trợ
          </Link>
          <Link to="/tech/succession" className="ui-btn ui-btn--secondary ui-btn--md">
            <Crown size={16} aria-hidden="true" />
            Kế nhiệm Trưởng họ
          </Link>
          <Link to="/audit-logs" className="ui-btn ui-btn--primary ui-btn--md">
            <ClipboardList size={16} aria-hidden="true" />
            Mở nhật ký hệ thống
          </Link>
        </div>
      </section>

      {/* 4-Column KPI Row */}
      <section className="grid-stats grid-stats--4" aria-label="Chỉ số vận hành hệ thống">
        <article className="stat-card stat-card--interactive">
          <div className="stat-card-top">
            <span className="stat-label">Trạng thái máy chủ</span>
            <span className={`stat-icon ${isHealthy ? 'stat-icon--success' : 'stat-icon--danger'}`}>
              <Activity size={17} aria-hidden="true" />
            </span>
          </div>
          <div className="stat-value" style={{ fontSize: '1.25rem' }}>
            {healthQuery.isLoading
              ? 'Đang kiểm tra…'
              : isHealthy
                ? 'Hoạt động ổn định'
                : 'Cần kiểm tra'}
          </div>
          <span className="stat-hint">
            {healthQuery.data
              ? `Phản hồi ${healthQuery.data.latencyMs} mili-giây · lúc ${healthQuery.data.checkedAt}`
              : 'Kiểm tra kết nối dịch vụ và dữ liệu'}
          </span>
        </article>

        <article className="stat-card stat-card--interactive">
          <div className="stat-card-top">
            <span className="stat-label">Bản ghi nhật ký gần đây</span>
            <span className="stat-icon stat-icon--brand">
              <ClipboardList size={17} aria-hidden="true" />
            </span>
          </div>
          <div className="stat-value">
            {recentLogsQuery.isLoading ? '—' : logs.length.toLocaleString('vi-VN')}
          </div>
          <span className="stat-hint">
            {recentLogsQuery.data?.nextCursor
              ? 'Còn thêm bản ghi cũ hơn trong sổ nhật ký'
              : 'Trong 8 sự kiện kỹ thuật mới nhất'}
          </span>
        </article>

        <article className="stat-card stat-card--interactive">
          <div className="stat-card-top">
            <span className="stat-label">Tài khoản &amp; Phân quyền</span>
            <span className="stat-icon stat-icon--accent">
              <UserCog size={17} aria-hidden="true" />
            </span>
          </div>
          <div className="stat-value">
            {recentLogsQuery.isLoading ? '—' : accountAndRoleCount.toLocaleString('vi-VN')}
          </div>
          <span className="stat-hint">Sự kiện khóa tài khoản, đổi hoặc thu hồi quyền</span>
        </article>

        <article className="stat-card stat-card--interactive">
          <div className="stat-card-top">
            <span className="stat-label">Phạm vi phụ trách</span>
            <span className="stat-icon stat-icon--info">
              <Shield size={17} aria-hidden="true" />
            </span>
          </div>
          <div className="stat-value">{assignedClanCount} dòng họ</div>
          <span className="stat-hint">
            Tài khoản:{' '}
            {user?.status === 'ACTIVE'
              ? 'Đang hoạt động'
              : user?.status === 'LOCKED'
                ? 'Đã khóa'
                : 'Sẵn sàng'}
          </span>
        </article>
      </section>

      {/* Main 2-Column Desktop Workspace */}
      <div className="workspace-grid">
        {/* Left Column: Recent Technical Audit Logs + System Health Monitor */}
        <div className="stack-md" style={{ minWidth: 0 }}>
          <section className="card stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="card-title" style={{ marginBottom: 2 }}>
                  Nhật ký kỹ thuật gần đây
                </h2>
                <p className="page-subtitle" style={{ marginTop: 0, fontSize: '0.86rem' }}>
                  Tự động ghi nhận mọi biến động quan trọng về tài khoản, phân quyền và cấu hình hệ
                  thống.
                </p>
              </div>
              <Link to="/audit-logs" className="ui-btn ui-btn--ghost ui-btn--sm">
                Xem tất cả
                <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </div>

            {recentLogsQuery.isLoading ? (
              <Spinner />
            ) : recentLogsQuery.isError ? (
              <div role="alert" className="alert alert-error row-wrap" style={{ justifyContent: 'space-between' }}>
                <span>
                  {(recentLogsQuery.error as Error)?.message ||
                    'Không tải được danh sách nhật ký kỹ thuật.'}
                </span>
                <Button size="sm" variant="secondary" onClick={() => void recentLogsQuery.refetch()}>
                  Thử lại
                </Button>
              </div>
            ) : logs.length === 0 ? (
              <div className="empty-state-panel">
                <div className="empty-state-icon" aria-hidden="true">
                  <ClipboardList size={24} />
                </div>
                <h3>Chưa có sự kiện kỹ thuật nào được ghi nhận</h3>
                <p>
                  Khi phát sinh thao tác khóa tài khoản, thu hồi vai trò, khởi tạo dòng họ hoặc xử
                  lý hỗ trợ trong phạm vi phụ trách, bản ghi sẽ hiển thị ngay tại đây.
                </p>
                <div className="row-wrap" style={{ justifyContent: 'center' }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    isLoading={recentLogsQuery.isFetching}
                    onClick={() => void recentLogsQuery.refetch()}
                  >
                    <RefreshCw size={15} aria-hidden="true" />
                    Làm mới danh sách
                  </Button>
                  <Link to="/audit-logs" className="ui-btn ui-btn--ghost ui-btn--sm">
                    Mở bộ lọc tra cứu
                  </Link>
                </div>
              </div>
            ) : (
              <div className="ui-table-wrap">
                <table className="ui-table">
                  <thead>
                    <tr>
                      <th>Thời gian</th>
                      <th>Nhóm</th>
                      <th>Thao tác</th>
                      <th>Người thực hiện</th>
                      <th style={{ width: 96 }}>Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((item) => (
                      <tr key={item.id}>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.86rem' }}>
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
                            <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                              {item.reason}
                            </div>
                          )}
                        </td>
                        <td>
                          <code>{item.actor?.accountCode ?? 'Hệ thống'}</code>
                        </td>
                        <td>
                          <Button size="sm" variant="ghost" onClick={() => setSelectedLog(item)}>
                            <Eye size={14} aria-hidden="true" />
                            Xem
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Service Component Health & Check History */}
          <section className="card stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="card-title" style={{ marginBottom: 2 }}>
                  Giám sát thành phần hệ thống
                </h2>
                <p className="page-subtitle" style={{ marginTop: 0, fontSize: '0.86rem' }}>
                  Kiểm tra nhanh khả năng kết nối của các thành phần nền tảng đang vận hành.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                isLoading={healthQuery.isFetching}
                onClick={() => void healthQuery.refetch()}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Kiểm tra lại
              </Button>
            </div>

            <div className="health-grid">
              <div className="health-item">
                <div className="health-item-icon">
                  <Server size={18} aria-hidden="true" />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="health-item-title">Dịch vụ ứng dụng</div>
                  <div className="health-item-desc">Tiếp nhận và xử lý yêu cầu người dùng</div>
                </div>
                <span className={`badge ${isHealthy ? 'badge-success' : 'badge-danger'}`}>
                  {isHealthy ? (
                    <>
                      <CheckCircle2 size={13} aria-hidden="true" /> Bình thường
                    </>
                  ) : (
                    <>
                      <XCircle size={13} aria-hidden="true" /> Gián đoạn
                    </>
                  )}
                </span>
              </div>

              <div className="health-item">
                <div className="health-item-icon">
                  <Database size={18} aria-hidden="true" />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="health-item-title">Cơ sở dữ liệu gia phả</div>
                  <div className="health-item-desc">Lưu trữ hồ sơ, tài khoản và nhật ký</div>
                </div>
                <span className={`badge ${isHealthy ? 'badge-success' : 'badge-danger'}`}>
                  {isHealthy ? (
                    <>
                      <CheckCircle2 size={13} aria-hidden="true" /> Đã kết nối
                    </>
                  ) : (
                    <>
                      <XCircle size={13} aria-hidden="true" /> Mất kết nối
                    </>
                  )}
                </span>
              </div>

              <div className="health-item">
                <div className="health-item-icon">
                  <ClipboardList size={18} aria-hidden="true" />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="health-item-title">Sổ nhật ký chỉ thêm</div>
                  <div className="health-item-desc">Ghi nhận vết thay đổi không thể sửa xóa</div>
                </div>
                <span
                  className={`badge ${recentLogsQuery.isError ? 'badge-danger' : 'badge-success'}`}
                >
                  {recentLogsQuery.isError ? 'Cần kiểm tra' : 'Sẵn sàng'}
                </span>
              </div>

              <div className="health-item">
                <div className="health-item-icon">
                  <KeyRound size={18} aria-hidden="true" />
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="health-item-title">Phiên làm việc hiện tại</div>
                  <div className="health-item-desc">Xác thực đúng vai trò Kỹ thuật viên</div>
                </div>
                <span className="badge badge-success">Đang hoạt động</span>
              </div>
            </div>

            {checkHistory.length > 0 && (
              <div className="health-history">
                <span className="health-history-label">Lần kiểm tra gần đây:</span>
                <div className="row-wrap" style={{ gap: 6 }}>
                  {checkHistory.map((sample) => (
                    <span
                      key={sample.id}
                      className={`badge ${sample.ok ? 'badge-muted' : 'badge-danger'}`}
                    >
                      {sample.checkedAt} · {sample.ok ? `${sample.latencyMs}ms` : 'Lỗi'}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Account Info, Quick Actions, Privacy Scope */}
        <aside className="stack-md" aria-label="Thông tin và lối tắt kỹ thuật viên">
          <section className="card stack-md">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 className="card-title" style={{ marginBottom: 0 }}>
                Hồ sơ Kỹ thuật viên
              </h2>
              <span className="badge badge-brand">{formatRoleLabel(user)}</span>
            </div>

            <div className="code-highlight-box">
              <div>
                <span className="code-highlight-label">Mã tài khoản</span>
                <strong className="code-highlight-value">{user?.accountCode ?? '—'}</strong>
              </div>
              {user?.accountCode && (
                <Button size="sm" variant="secondary" onClick={() => void onCopyAccountCode()}>
                  {copiedCode ? (
                    <>
                      <Check size={14} aria-hidden="true" />
                      Đã chép
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" />
                      Sao chép
                    </>
                  )}
                </Button>
              )}
            </div>

            <div className="info-kv-list">
              <div className="info-kv-row">
                <span>Email</span>
                <strong>{user?.email ?? 'Chưa cập nhật'}</strong>
              </div>
              <div className="info-kv-row">
                <span>Số điện thoại</span>
                <strong>{user?.phone ?? 'Chưa cập nhật'}</strong>
              </div>
              <div className="info-kv-row">
                <span>Trạng thái</span>
                <span className="badge badge-success">
                  {user?.status === 'LOCKED' ? 'Đã khóa' : 'Đang hoạt động'}
                </span>
              </div>
            </div>
          </section>

          <section className="card stack-sm">
            <h2 className="card-title" style={{ marginBottom: 4 }}>
              Lối tắt vận hành nhanh
            </h2>
            <nav className="quick-action-list" aria-label="Lối tắt vận hành">
              <Link to="/audit-logs" className="quick-action-item">
                <span className="feed-nav-icon" aria-hidden="true">
                  <ClipboardList size={18} />
                </span>
                <div className="quick-action-copy">
                  <strong>Tra cứu nhật ký hệ thống</strong>
                  <span>Lọc theo nhóm sự kiện, thao tác và ngày</span>
                </div>
                <ArrowRight size={16} className="quick-action-arrow" aria-hidden="true" />
              </Link>

              <Link to="/audit-logs?entityType=ACCOUNT" className="quick-action-item">
                <span className="feed-nav-icon" aria-hidden="true">
                  <UserCog size={18} />
                </span>
                <div className="quick-action-copy">
                  <strong>Biến động tài khoản</strong>
                  <span>Xem lịch sử khóa hoặc thay đổi tài khoản</span>
                </div>
                <ArrowRight size={16} className="quick-action-arrow" aria-hidden="true" />
              </Link>

              <Link to="/audit-logs?entityType=ROLE_ASSIGNMENT" className="quick-action-item">
                <span className="feed-nav-icon" aria-hidden="true">
                  <ShieldCheck size={18} />
                </span>
                <div className="quick-action-copy">
                  <strong>Nhật ký phân quyền</strong>
                  <span>Kiểm tra lịch sử bổ nhiệm và thu hồi quyền</span>
                </div>
                <ArrowRight size={16} className="quick-action-arrow" aria-hidden="true" />
              </Link>

              <Link to="/account" className="quick-action-item">
                <span className="feed-nav-icon" aria-hidden="true">
                  <Shield size={18} />
                </span>
                <div className="quick-action-copy">
                  <strong>Bảo mật tài khoản</strong>
                  <span>Đổi mật khẩu và thiết lập mã xác thực</span>
                </div>
                <ArrowRight size={16} className="quick-action-arrow" aria-hidden="true" />
              </Link>
            </nav>
          </section>

          <section className="card stack-sm privacy-scope-card">
            <div className="row-wrap" style={{ gap: 8 }}>
              <Lock size={17} color="var(--brand-primary)" aria-hidden="true" />
              <h2 className="card-title" style={{ marginBottom: 0, fontSize: '0.98rem' }}>
                Nguyên tắc bảo mật &amp; phân tách dữ liệu
              </h2>
            </div>
            <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              Để bảo vệ quyền riêng tư nội bộ của dòng họ, tài khoản Kỹ thuật viên được tách biệt
              khỏi dữ liệu sinh hoạt gia đình:
            </p>
            <ul className="scope-bullet-list">
              <li>
                <strong>Được phép:</strong> Giám sát tình trạng hệ thống, xem nhật ký kỹ thuật (tài
                khoản, phân quyền, dòng họ) và quản lý bảo mật cá nhân.
              </li>
              <li>
                <strong>Không truy cập:</strong> Cây gia phả, thông tin cá nhân thành viên, bài viết
                nội bộ và phê duyệt yêu cầu gia nhập của dòng họ.
              </li>
            </ul>
          </section>
        </aside>
      </div>

      {/* Audit Log Detail Modal */}
      <Modal
        isOpen={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        title="Chi tiết bản ghi nhật ký"
        footer={
          <Button variant="secondary" onClick={() => setSelectedLog(null)}>
            Đóng
          </Button>
        }
      >
        {detailQuery.isLoading ? (
          <Spinner />
        ) : activeDetail ? (
          <div className="stack-md">
            <div className="info-kv-list">
              <div className="info-kv-row">
                <span>Thời điểm</span>
                <strong>{formatAuditDateTime(activeDetail.at)}</strong>
              </div>
              <div className="info-kv-row">
                <span>Nhóm đối tượng</span>
                <span className="badge badge-brand">
                  {formatEntityTypeLabel(activeDetail.entityType)}
                </span>
              </div>
              <div className="info-kv-row">
                <span>Thao tác</span>
                <strong>{formatActionLabel(activeDetail.action)}</strong>
              </div>
              <div className="info-kv-row">
                <span>Người thực hiện</span>
                <code>{activeDetail.actor?.accountCode ?? 'Hệ thống'}</code>
              </div>
              {activeDetail.reason && (
                <div className="info-kv-row">
                  <span>Lý do / ghi chú</span>
                  <strong>{activeDetail.reason}</strong>
                </div>
              )}
            </div>

            {detailDiffRows.length > 0 ? (
              <div className="stack-sm">
                <strong style={{ fontSize: '0.9rem' }}>Nội dung thay đổi</strong>
                <div className="ui-table-wrap">
                  <table className="ui-table" style={{ minWidth: 320 }}>
                    <thead>
                      <tr>
                        <th>Mục thông tin</th>
                        <th>Trước</th>
                        <th>Sau</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailDiffRows.map((row) => (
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
              </div>
            ) : (
              <p style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
                Bản ghi này không có trường dữ liệu chi tiết bổ sung.
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
