import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { JoinRequestInboxItem, MemberProfile, RequestStatus } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { MiniTree, type MiniTreeNode } from '../genealogy/requests/MiniTree';
import { formatNodeSubtitle } from '../genealogy/requests/request-model';
import { Button, Spinner, StatusBadge } from '../ui';
import { EscalateJoinDialog } from './EscalateJoinDialog';
import { fetchJoinRequest, findLoadedJoinRequest } from './find-join-request';
import {
  branchLabel,
  buildJoinHref,
  compareWithProfile,
  formatDateKey,
  formatStructuredRelation,
  GENDER_LABELS,
  JOIN_STATUS_META,
  requesterName,
} from './join-model';
import { JoinDecisionPanel } from './JoinDecisionPanel';
import { RejectJoinDialog } from './RejectJoinDialog';
import { useJoinDecision, type JoinDecision } from './use-join-decision';

export function JoinRequestDetail({
  requestId,
  listStatus,
}: {
  requestId: string;
  listStatus: RequestStatus;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['join-requests', 'detail', requestId],
    queryFn: () => fetchJoinRequest(requestId),
    initialData: () => findLoadedJoinRequest(queryClient, requestId)?.item,
    initialDataUpdatedAt: () => findLoadedJoinRequest(queryClient, requestId)?.updatedAt,
    staleTime: 60_000,
  });
  const request = query.data;

  return (
    <div className="rq-page jr-page">
      <header className="rq-page-head">
        <Link to={buildJoinHref(listStatus)} className="rq-back-link">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{t('Đơn gia nhập')}</span>
        </Link>
        {request && (
          <div className="rq-title-row">
            <h1 className="rq-title">
              {t('Đơn gia nhập của {name}', { name: requesterName(request) })}
            </h1>
            <StatusBadge status={request.status} {...JOIN_STATUS_META[request.status]} />
          </div>
        )}
      </header>

      {request ? (
        <JoinRequestBody
          key={`${request.id}-${request.status}`}
          request={request}
          listStatus={listStatus}
        />
      ) : query.isLoading ? (
        <Spinner />
      ) : (
        <div role="alert" className="rq-error-card">
          <span className="rq-error-icon" aria-hidden="true">
            <CircleAlert size={36} />
          </span>
          <h1 className="rq-error-title">
            {query.isError ? t('Chưa tải được đơn gia nhập') : t('Không tìm thấy đơn này')}
          </h1>
          {query.isError && (
            <>
              <p className="rq-error-desc">{translateServerMessage(t, query.error.message)}</p>
              <Button type="button" onClick={() => void query.refetch()}>
                {t('Thử lại')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function JoinRequestBody({
  request,
  listStatus,
}: {
  request: JoinRequestInboxItem;
  listStatus: RequestStatus;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [dialog, setDialog] = useState<'reject' | 'escalate' | null>(null);
  const decision = useJoinDecision(request, () => {
    navigate(buildJoinHref(listStatus));
    queryClient.removeQueries({ queryKey: ['join-requests', 'detail', request.id] });
  });
  const pending = request.status === 'PENDING';
  const closeDialog = () => {
    setDialog(null);
    decision.clearError();
  };

  return (
    <div className="rq-two-col jr-columns">
      <div className="rq-col-main">
        {pending && decision.chosenProfile ? (
          <CompareCard request={request} profile={decision.chosenProfile} />
        ) : (
          <DeclaredCard request={request} />
        )}
        <RequestInfoCard request={request} branchNameById={decision.branchNameById} />
      </div>
      <div className="rq-col-aside">
        {pending ? (
          <>
            <JoinDecisionPanel
              request={request}
              decision={decision}
              onReject={() => {
                decision.clearError();
                setDialog('reject');
              }}
              onEscalate={() => {
                decision.clearError();
                setDialog('escalate');
              }}
            />
            {!decision.alreadyPlaced && <PositionCard decision={decision} />}
          </>
        ) : (
          <ResultCard request={request} />
        )}
      </div>

      {dialog === 'reject' && (
        <RejectJoinDialog
          isPending={decision.reject.isPending}
          serverError={decision.error?.message}
          onSubmit={(reason) => decision.reject.mutate(reason)}
          onClose={closeDialog}
        />
      )}
      {dialog === 'escalate' && (
        <EscalateJoinDialog
          isPending={decision.escalate.isPending}
          serverError={decision.error?.message}
          onSubmit={(reason) => decision.escalate.mutate(reason)}
          onClose={closeDialog}
        />
      )}
    </div>
  );
}

function CompareCard({
  request,
  profile,
}: {
  request: JoinRequestInboxItem;
  profile: MemberProfile;
}) {
  const t = useT();
  const { rows, matched, comparable } = compareWithProfile(t, request, profile);
  return (
    <section className="rq-card" aria-labelledby="join-compare-title">
      <div className="jr-card-head">
        <h2 id="join-compare-title" className="rq-card-title">
          {t('So với hồ sơ có sẵn trên cây')}
        </h2>
        {comparable > 0 && (
          <span className={`badge badge-${matched === comparable ? 'success' : 'warning'}`}>
            {t('Khớp {matched} trên {total}', { matched, total: comparable })}
          </span>
        )}
      </div>
      <table className="jr-compare">
        <thead>
          <tr>
            <th scope="col">{t('Thông tin')}</th>
            <th scope="col">{t('Người xin khai')}</th>
            <th scope="col">{t('Hồ sơ trên cây')}</th>
            <th scope="col">
              <span className="visually-hidden">{t('Kết quả so khớp')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className={`is-${row.state}`}>
              <th scope="row">{t(row.label)}</th>
              <td className="jr-compare-declared">{row.declared || t('Chưa khai')}</td>
              <td className="jr-compare-tree" data-label={`${t('Trên cây')}: `}>
                {row.onTree || t('Chưa có')}
              </td>
              <td className="jr-compare-state">
                {row.state === 'same' ? (
                  <span className="badge badge-success">
                    <Check size={14} aria-hidden="true" />
                    {t('Khớp')}
                  </span>
                ) : row.state === 'different' ? (
                  <span className="badge badge-warning">
                    <CircleAlert size={14} aria-hidden="true" />
                    {t('Khác nhau')}
                  </span>
                ) : (
                  <span className="badge badge-muted">{t('Chưa có')}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="jr-info-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function DeclaredCard({ request }: { request: JoinRequestInboxItem }) {
  const t = useT();
  const { displayName, gender, birthDate } = request.requester;
  return (
    <section className="rq-card" aria-labelledby="join-declared-title">
      <h2 id="join-declared-title" className="rq-card-title">
        {t('Người xin khai')}
      </h2>
      <dl className="jr-info">
        <InfoRow label={t('Họ và tên')} value={displayName?.trim() || t('Chưa khai')} />
        <InfoRow
          label={t('Giới tính')}
          value={gender ? t(GENDER_LABELS[gender]) : t('Chưa khai')}
        />
        <InfoRow label={t('Ngày sinh')} value={formatDateKey(birthDate) || t('Chưa khai')} />
      </dl>
    </section>
  );
}

function RequestInfoCard({
  request,
  branchNameById,
}: {
  request: JoinRequestInboxItem;
  branchNameById: Map<string, string>;
}) {
  const t = useT();
  const structured = Boolean(request.relationKind && request.relationKind !== 'OTHER');
  return (
    <section className="rq-card" aria-labelledby="join-info-title">
      <h2 id="join-info-title" className="rq-card-title">
        {t('Thông tin đơn')}
      </h2>
      <dl className="jr-info">
        <InfoRow label={t('Quan hệ đã khai')} value={formatStructuredRelation(t, request)} />
        <InfoRow
          label={t('Lời nhắn')}
          value={structured ? request.declaredRelation : undefined}
        />
        <InfoRow
          label={request.kind === 'BY_CLAN_CODE' ? t('Mã gia phả') : t('Mã người thân')}
          value={request.referenceCode}
        />
        <InfoRow
          label={t('Chi muốn vào')}
          value={branchLabel(t, branchNameById, request.targetScope.branchId)}
        />
        <InfoRow label={t('Mã tài khoản')} value={request.requester.accountCode} />
        <InfoRow label={t('Điện thoại')} value={request.requester.phone} />
        <InfoRow label={t('Email')} value={request.requester.email} />
        <InfoRow label={t('Ngày gửi')} value={formatDateDMY(request.createdAt)} />
      </dl>
    </section>
  );
}

function PositionCard({ decision }: { decision: JoinDecision }) {
  const t = useT();
  const { draft, mode, chosenProfile, relative } = decision;
  const connected = draft.placementMode === 'CONNECT' && relative;

  let tree = null;
  if (connected) {
    const newcomer: MiniTreeNode = {
      name:
        (mode === 'existing' ? chosenProfile?.fullName : draft.fullName.trim()) || t('Người mới'),
      subtitle: formatNodeSubtitle(
        mode === 'existing' ? chosenProfile?.birthDate : draft.birthDate,
        decision.expectedGeneration,
        t,
      ),
      isNew: true,
    };
    const relativeNode: MiniTreeNode = {
      name: relative.fullName,
      subtitle: formatNodeSubtitle(undefined, relative.generation, t),
      isDeceased: relative.status === 'DECEASED',
    };
    const newcomerFirst = draft.relation === 'PARENT_OF';
    tree = (
      <MiniTree
        relation={draft.relation === 'SPOUSE_OF' ? 'SPOUSE' : 'PARENT_CHILD'}
        first={newcomerFirst ? newcomer : relativeNode}
        second={newcomerFirst ? relativeNode : newcomer}
      />
    );
  }

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="join-position-title">
      <h2 id="join-position-title" className="rq-card-title rq-card-title--aside">
        {t('Vị trí sau khi duyệt')}
      </h2>
      {tree ?? <p className="jr-empty">{t('Chưa nối vào cây')}</p>}
    </section>
  );
}

function ResultCard({ request }: { request: JoinRequestInboxItem }) {
  const t = useT();
  const { decision, status } = request;
  return (
    <section className="rq-card rq-card--aside" aria-labelledby="join-result-title">
      <h2 id="join-result-title" className="rq-card-title rq-card-title--aside">
        {t('Kết quả')}
      </h2>
      <dl className="jr-info">
        <InfoRow label={t('Trạng thái')} value={t(JOIN_STATUS_META[status].label)} />
        <InfoRow
          label={t('Ngày xử lý')}
          value={decision?.decidedAt ? formatDateDMY(decision.decidedAt) : undefined}
        />
        <InfoRow
          label={status === 'REJECTED' ? t('Lý do từ chối') : t('Ghi chú')}
          value={decision?.reason}
        />
      </dl>
    </section>
  );
}
