import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuditDetailDialog } from '../components/audit/AuditDetailDialog';
import { AuditTable } from '../components/audit/AuditTable';
import '../components/genealogy/requests/requests.css';
import { HealthCard } from '../components/tech/HealthCard';
import '../components/tech/tech.css';
import { Button, Spinner } from '../components/ui';
import { useWorkQueue } from '../components/work/use-work-queue';
import { buildWorkItems, sortWorkItems } from '../components/work/work-queue';
import { WorkItemRow } from '../components/work/WorkItemRow';
import '../components/work/work.css';
import { auditApi, type AuditLogItem } from '../lib/audit-api';
import { getTodayVietnamDateKey } from '../lib/date';
import type { MemberProfile } from '../lib/genealogy-api';
import { useLanguage, useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';

const TICKETS_SHOWN = 5;
const LOGS_SHOWN = 8;
// Kỹ thuật viên không đọc được hồ sơ và chi; phiếu hỗ trợ đã kèm sẵn tên.
const NO_PROFILES = new Map<string, MemberProfile>();
const NO_BRANCHES = new Map<string, string>();

export function TechDashboardPage() {
  const t = useT();

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <h1 className="rq-title">{t('Tổng quan')}</h1>
      </header>
      <div className="rq-two-col tc-columns">
        <div className="rq-col-main">
          <TicketsCard />
          <RecentLogsCard />
        </div>
        <div className="rq-col-aside">
          <HealthCard />
          <section className="tc-note">
            <Info size={20} aria-hidden="true" />
            <div>
              <p className="tc-note-title">{t('Bạn không xem được dữ liệu dòng họ')}</p>
              <p>{t('Chỉ mở khi có phiếu hỗ trợ.')}</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function LoadFailed({
  message,
  isFetching,
  onRetry,
}: {
  message: string;
  isFetching: boolean;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div role="alert" className="wk-failed">
      <span>{message}</span>
      <Button type="button" size="sm" variant="secondary" isLoading={isFetching} onClick={onRetry}>
        {t('Thử lại')}
      </Button>
    </div>
  );
}

function TicketsCard() {
  const t = useT();
  const language = useLanguage();
  const { queries, sources } = useWorkQueue();
  const { support } = queries;
  const items = useMemo(
    () =>
      sortWorkItems(
        buildWorkItems(
          { support: sources.support },
          { t, language, profileById: NO_PROFILES, branchNameById: NO_BRANCHES },
          'technical',
        ),
      ).slice(0, TICKETS_SHOWN),
    [sources.support, t, language],
  );
  const today = getTodayVietnamDateKey();

  return (
    <section className="rq-card wk-card" aria-labelledby="tech-tickets-title">
      <div className="tc-card-head">
        <h2 id="tech-tickets-title" className="rq-card-title">
          {t('Cần bạn xử lý')}
        </h2>
        <Link to="/support?scope=technical" className="tc-link">
          {t('Xem tất cả')}
        </Link>
      </div>
      {items.length > 0 ? (
        <ul className="wk-list">
          {items.map((item) => (
            <WorkItemRow key={item.id} item={{ ...item, actionLabel: 'Mở phiếu' }} today={today} />
          ))}
        </ul>
      ) : support.isLoading ? (
        <Spinner />
      ) : support.isError ? (
        <LoadFailed
          message={translateServerMessage(t, support.error.message)}
          isFetching={support.isFetching}
          onRetry={() => void support.refetch()}
        />
      ) : (
        <p className="tc-empty">{t('Không có phiếu nào đang chờ')}</p>
      )}
    </section>
  );
}

function RecentLogsCard() {
  const t = useT();
  const [selected, setSelected] = useState<AuditLogItem | null>(null);
  const logs = useQuery({
    queryKey: ['audit-logs', 'tech-overview'],
    queryFn: () => auditApi.list({ limit: LOGS_SHOWN }),
  });
  const items = logs.data?.items ?? [];

  return (
    <section className="rq-card" aria-labelledby="tech-logs-title">
      <div className="tc-card-head">
        <h2 id="tech-logs-title" className="rq-card-title">
          {t('Việc gần đây')}
        </h2>
        <Link to="/audit-logs" className="tc-link">
          {t('Xem nhật ký')}
        </Link>
      </div>
      {items.length > 0 ? (
        <AuditTable items={items} label={t('Việc gần đây')} onOpen={setSelected} />
      ) : logs.isLoading ? (
        <Spinner />
      ) : logs.isError ? (
        <LoadFailed
          message={translateServerMessage(t, logs.error.message || 'Không tải được nhật ký.')}
          isFetching={logs.isFetching}
          onRetry={() => void logs.refetch()}
        />
      ) : (
        <p className="tc-empty">{t('Chưa có việc nào được ghi lại.')}</p>
      )}
      {selected && (
        <AuditDetailDialog key={selected.id} item={selected} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}
