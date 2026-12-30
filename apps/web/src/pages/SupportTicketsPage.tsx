import { ClipboardCheck, LifeBuoy, Plus, Wrench } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FeedEmptyState } from '../components/feed/FeedStates';
import '../components/calendar/calendar.css';
import '../components/genealogy/requests/requests.css';
import { CreateTicketModal } from '../components/support/CreateTicketModal';
import { TicketDetail } from '../components/support/TicketDetail';
import { readStatus } from '../components/support/ticket-model';
import { TicketList } from '../components/support/TicketList';
import '../components/support/support.css';
import { Button, Tabs, tabPanelProps } from '../components/ui';
import { useT } from '../lib/i18n';
import {
  getManagedBranchIds,
  isClanHead,
  isPureTechSupport,
  isTechSupport,
  useMe,
} from '../lib/me';
import type { TicketListScope } from '../lib/support-api';

const SCOPE_TABS: Record<TicketListScope, { label: string; icon: typeof Wrench }> = {
  technical: { label: 'Hàng đợi kỹ thuật', icon: Wrench },
  managed: { label: 'Chờ bạn xác nhận', icon: ClipboardCheck },
  mine: { label: 'Phiếu của tôi', icon: LifeBuoy },
};

export function SupportTicketsPage() {
  const t = useT();
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  const hasProfile = Boolean(user?.profileId);
  const canConfirm = hasProfile && (isClanHead(user) || getManagedBranchIds(user).length > 0);
  const scopes: TicketListScope[] = [
    ...(isTechSupport(user) ? (['technical'] as const) : []),
    ...(canConfirm ? (['managed'] as const) : []),
    ...(hasProfile ? (['mine'] as const) : []),
  ];
  const title = isPureTechSupport(user) ? t('Hỗ trợ dữ liệu') : t('Hỗ trợ');

  if (scopes.length === 0) {
    return (
      <div className="rq-page">
        <header className="rq-page-head">
          <h1 className="rq-title">{title}</h1>
        </header>
        <FeedEmptyState
          title={t('Tham gia dòng họ để gửi phiếu hỗ trợ')}
          actionLabel={t('Tham gia dòng họ')}
          actionTo="/onboarding"
        />
      </div>
    );
  }

  const scope = scopes.find((value) => value === searchParams.get('scope')) ?? scopes[0];
  const status = readStatus(searchParams.get('status'), scope);
  const ticketId = searchParams.get('ticketId');

  const hrefWith = (id: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('ticketId', id);
    else next.delete('ticketId');
    const query = next.toString();
    return query ? `/support?${query}` : '/support';
  };

  if (ticketId) {
    return (
      <TicketDetail
        key={ticketId}
        ticketId={ticketId}
        listHref={hrefWith(null)}
        listTitle={title}
      />
    );
  }

  const list = (
    <TicketList
      key={scope}
      scope={scope}
      status={status}
      ticketHref={hrefWith}
      onStatusChange={(value) =>
        setSearchParams(
          (previous) => {
            const next = new URLSearchParams(previous);
            next.set('status', value || 'ALL');
            return next;
          },
          { replace: true },
        )
      }
    />
  );

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <div className="sp-head">
          <h1 className="rq-title">{title}</h1>
          {hasProfile && (
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <Plus size={18} aria-hidden="true" />
              {t('Gửi phiếu')}
            </Button>
          )}
        </div>
      </header>

      {scopes.length > 1 ? (
        <>
          <div className="rq-tabs-wrap">
            <div className="rq-tabs-scroll">
              <Tabs<TicketListScope>
                idPrefix="support-page"
                label={t('Nhóm phiếu')}
                value={scope}
                onChange={(value) => setSearchParams({ scope: value }, { replace: true })}
                tabs={scopes.map((id) => {
                  const Icon = SCOPE_TABS[id].icon;
                  return {
                    id,
                    label: t(SCOPE_TABS[id].label),
                    icon: <Icon size={16} aria-hidden="true" />,
                  };
                })}
              />
            </div>
          </div>
          <div {...tabPanelProps('support-page', scope)}>{list}</div>
        </>
      ) : (
        list
      )}

      <CreateTicketModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        hasProfile={hasProfile}
      />
    </div>
  );
}
