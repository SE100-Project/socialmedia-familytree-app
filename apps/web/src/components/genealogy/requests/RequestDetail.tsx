import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  CloudOff,
  Lock,
  MessageSquareText,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { MemberProfile } from '../../../lib/genealogy-api';
import { useLanguage, useT } from '../../../lib/i18n';
import { formatFullDateTime } from '../../../lib/i18n/relative-time';
import { useMe } from '../../../lib/me';
import { mediaApi } from '../../../lib/media-api';
import { displayMemberName } from '../../../lib/member-name';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../../lib/update-requests-api';
import { Avatar, Button, Spinner, Stepper } from '../../ui';
import { MiniTree, type MiniTreeNode } from './MiniTree';
import { RequestStatusBadge, type RequestListTab, type RequestStatusFilter } from './RequestList';
import { RequestReviewCard } from './RequestReviewCard';
import { RequestThread } from './RequestThread';
import {
  extractRequestError,
  extractYear,
  formatIsoDateDMY,
  formatRequestErrorDisplay,
  getApproverRole,
  getDiffRows,
  getLatestMoreInfoMessage,
  getProfileNameSafe,
  formatNodeSubtitle,
  getMarriageRequestInfo,
  getRelativeOperation,
  getRequestTitle,
  isPlainObject,
  needsMoreInfo,
} from './request-model';
import { invalidateRequestQueries } from './use-request-lookups';
import './requests.css';

const PREVIEWABLE_MEDIA_ID_RE =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|mock-media-[\w-]+)$/i;

function PortraitDiffPreview({ mediaId }: { mediaId: string | null | undefined }) {
  const t = useT();
  const validId = mediaId && PREVIEWABLE_MEDIA_ID_RE.test(mediaId) ? mediaId : null;
  const urlQuery = useQuery({
    queryKey: ['media-thumb', validId],
    queryFn: () => mediaApi.getDownloadUrl(validId!, 'thumb'),
    enabled: Boolean(validId),
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  if (!mediaId) return <span className="rq-diff-old--plain">{t('Chưa có ảnh')}</span>;
  if (!validId) return <span className="rq-diff-old--plain">{t('Ảnh đã tải lên')}</span>;
  if (urlQuery.isLoading) return <span className="rq-diff-old--plain">{t('Đang tải ảnh…')}</span>;
  if (urlQuery.isError || !urlQuery.data?.url) {
    return <span className="rq-diff-old--plain">{t('Ảnh đã tải lên')}</span>;
  }
  return <Avatar src={urlQuery.data.url} name={t('Ảnh chân dung')} size="lg" />;
}

export interface RequestDetailProps {
  requestId: string;
  tab: RequestListTab;
  statusFilter: RequestStatusFilter;
  profileById: Map<string, MemberProfile>;
  branchNameById: Map<string, string>;
}

function buildListHref(tab: RequestListTab, statusFilter: RequestStatusFilter): string {
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (statusFilter) params.set('status', statusFilter);
  return `/update-requests?${params.toString()}`;
}

export function RequestDetail({
  requestId,
  tab,
  statusFilter,
  profileById,
  branchNameById,
}: RequestDetailProps) {
  const { user } = useMe();
  const t = useT();
  const lang = useLanguage();
  const queryClient = useQueryClient();

  const detailQuery = useQuery({
    queryKey: ['profile-update-request', requestId],
    queryFn: () => updateRequestsApi.getRequest(requestId),
    enabled: Boolean(requestId),
    staleTime: 0,
  });

  const listHref = buildListHref(tab, statusFilter);
  const backLabel = tab === 'inbox' ? t('Duyệt phả hệ') : t('Đề nghị của tôi');

  if (detailQuery.isLoading) {
    return (
      <div className="rq-page">
        <div className="rq-page-head">
          <Link to={listHref} className="rq-back-link">
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        </div>
        <Spinner />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="rq-page">
        <div className="rq-page-head">
          <Link to={listHref} className="rq-back-link">
            <ArrowLeft size={18} aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        </div>
        <div role="alert" className="rq-error-card">
          <span className="rq-error-icon" aria-hidden="true">
            <CloudOff size={36} />
          </span>
          <h2 className="rq-error-title">{t('Chưa tải được chi tiết đề nghị')}</h2>
          <p className="rq-error-desc">
            {detailQuery.error
              ? formatRequestErrorDisplay(extractRequestError(detailQuery.error), t)
              : t('Không tìm thấy dữ liệu.')}
          </p>
          <Button type="button" variant="primary" onClick={() => void detailQuery.refetch()}>
            <RefreshCw size={18} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      </div>
    );
  }

  const req: ProfileUpdateRequestView = detailQuery.data;
  const isSelfRequest = Boolean(user && req.requesterId === user.id);
  const senderLabel = isSelfRequest
    ? t('Bạn')
    : req.requesterName
      ? displayMemberName(t, req.requesterName)
      : t('Thành viên trong họ');
  const approverRole = getApproverRole(req);
  const title = getRequestTitle(req, profileById, t);
  const proposed = isPlainObject(req.proposed) ? req.proposed : {};
  const before = isPlainObject(req.before) ? req.before : null;
  const diffRows = getDiffRows(req, profileById, branchNameById, t);

  const showStepper = req.status === 'PENDING' || req.status === 'APPROVED';
  const stepperSteps = [
    t('Đã gửi'),
    approverRole === 'BRANCH_HEAD' ? t('Trưởng chi duyệt') : t('Trưởng họ duyệt'),
    t('Cập nhật cây'),
  ];
  const stepperCurrent = req.status === 'APPROVED' ? 3 : 1;

  // Dải thông báo trên cùng cột trái (tối đa một dải theo thứ tự ưu tiên A4)
  const moreInfoText = isSelfRequest && needsMoreInfo(req) ? getLatestMoreInfoMessage(req) : null;
  let banner: {
    tone: 'warning' | 'brand' | 'danger' | 'success';
    icon: typeof AlertTriangle;
    title: string;
    body?: string | null;
  } | null = null;

  if (req.status === 'PENDING' && req.routing?.noReviewer) {
    banner = {
      tone: 'warning',
      icon: AlertTriangle,
      title: t('Chưa có ai duyệt được đề nghị này. Trưởng họ cần chỉ định một Trưởng chi.'),
    };
  } else if (req.status === 'PENDING' && moreInfoText !== null) {
    banner = {
      tone: 'brand',
      icon: MessageSquareText,
      title: t('Người duyệt cần thêm thông tin'),
      body: moreInfoText || undefined,
    };
  } else if (req.status === 'REJECTED') {
    banner = {
      tone: 'danger',
      icon: XCircle,
      title: t('Đề nghị bị từ chối'),
      body: req.decision?.reason,
    };
  } else if (req.status === 'APPROVED' && req.decision?.reason) {
    banner = {
      tone: 'success',
      icon: CheckCircle2,
      title: t('Đã duyệt'),
      body: req.decision.reason,
    };
  }

  // Xác định cấu trúc cột trái theo loại đề nghị
  const relativeOp = req.type === 'ADD_RELATIVE' ? getRelativeOperation(proposed) : null;
  const marriage = getMarriageRequestInfo(req);
  const isTreePlacementRequest =
    req.type === 'ADD_CHILD' ||
    req.type === 'ADD_SPOUSE' ||
    (req.type === 'ADD_RELATIVE' && relativeOp === 'CREATE_RELATIONSHIP');
  const isNewPersonRequest =
    ((req.type === 'ADD_CHILD' || req.type === 'ADD_SPOUSE') && isPlainObject(proposed.profile)) ||
    (req.type === 'ADD_RELATIVE' && relativeOp === 'CREATE_PROFILE');
  const showDiffTable =
    req.type === 'EDIT_PROFILE' || req.type === 'REMOVE_PROFILE' || marriage !== null;
  const isMarkDeceased = req.type === 'MARK_DECEASED';

  // Xây dữ liệu MiniTree khi thuộc nhóm nối/thêm trên cây
  let miniTreeData: {
    relation: 'PARENT_CHILD' | 'SPOUSE';
    first: MiniTreeNode;
    second: MiniTreeNode;
    marital?: 'married' | 'divorced';
  } | null = null;

  if (marriage) {
    const toNode = (id: string | null): MiniTreeNode => {
      const profile = id ? profileById.get(id) : undefined;
      return {
        name: getProfileNameSafe(id, profileById, null, t) ?? t('Thành viên trong họ'),
        subtitle: formatNodeSubtitle(profile?.birthDate, profile?.generation, t),
        isSelf: Boolean(user?.profileId && id === user.profileId),
        isDeceased: profile?.status === 'DECEASED',
      };
    };
    if (marriage.fromId && marriage.toId) {
      miniTreeData = {
        relation: 'SPOUSE',
        first: toNode(marriage.fromId),
        second: toNode(marriage.toId),
        marital: marriage.operation === 'RECORD_DIVORCE' ? 'divorced' : 'married',
      };
    }
  }

  if (isTreePlacementRequest) {
    if (req.type === 'ADD_CHILD' || req.type === 'ADD_SPOUSE') {
      const relation = req.type === 'ADD_CHILD' ? 'PARENT_CHILD' : 'SPOUSE';
      const subjectProfile = req.subjectId ? profileById.get(req.subjectId) : undefined;
      const subjectSnap = isPlainObject(before?.subject) ? before.subject : null;
      const firstNode: MiniTreeNode = {
        name:
          getProfileNameSafe(req.subjectId, profileById, subjectSnap, t) ?? t('Thành viên trong họ'),
        subtitle: formatNodeSubtitle(
          subjectProfile?.birthDate ?? subjectSnap?.birthDate,
          subjectProfile?.generation ?? subjectSnap?.generation,
          t,
        ),
        isSelf: Boolean(user?.profileId && req.subjectId === user.profileId),
        isDeceased: (subjectProfile?.status ?? subjectSnap?.status) === 'DECEASED',
      };

      if (isPlainObject(proposed.profile)) {
        const p = proposed.profile;
        const rawGen =
          typeof p.generation === 'number'
            ? p.generation
            : relation === 'PARENT_CHILD' && subjectProfile?.generation != null
              ? subjectProfile.generation + 1
              : subjectProfile?.generation ?? null;
        const secondNode: MiniTreeNode = {
          name: typeof p.fullName === 'string' && p.fullName.trim() ? p.fullName.trim() : t('Người mới'),
          subtitle: formatNodeSubtitle(p.birthDate, rawGen, t),
          isNew: true,
        };
        miniTreeData = { relation, first: firstNode, second: secondNode };
      } else if (typeof proposed.targetProfileId === 'string') {
        const targetId = proposed.targetProfileId;
        const targetProfile = profileById.get(targetId);
        const targetSnap = isPlainObject(before?.targetProfile) ? before.targetProfile : null;
        const secondNode: MiniTreeNode = {
          name: getProfileNameSafe(targetId, profileById, targetSnap, t) ?? t('Thành viên trong họ'),
          subtitle: formatNodeSubtitle(
            targetProfile?.birthDate ?? targetSnap?.birthDate,
            targetProfile?.generation ?? targetSnap?.generation,
            t,
          ),
          isSelf: Boolean(user?.profileId && targetId === user.profileId),
          isDeceased: (targetProfile?.status ?? targetSnap?.status) === 'DECEASED',
        };
        miniTreeData = { relation, first: firstNode, second: secondNode };
      }
    } else if (req.type === 'ADD_RELATIVE' && relativeOp === 'CREATE_RELATIONSHIP') {
      const rel = isPlainObject(proposed.relationship) ? proposed.relationship : proposed;
      const relation = rel.type === 'PARENT_CHILD' ? 'PARENT_CHILD' : 'SPOUSE';
      const fromId = typeof rel.fromId === 'string' ? rel.fromId : null;
      const toId = typeof rel.toId === 'string' ? rel.toId : null;
      const fromProfile = fromId ? profileById.get(fromId) : undefined;
      const toProfile = toId ? profileById.get(toId) : undefined;
      const fromSnap = isPlainObject(before?.fromProfile) ? before.fromProfile : null;
      const toSnap = isPlainObject(before?.toProfile) ? before.toProfile : null;

      miniTreeData = {
        relation,
        first: {
          name: getProfileNameSafe(fromId, profileById, fromSnap, t) ?? t('Thành viên trong họ'),
          subtitle: formatNodeSubtitle(
            fromProfile?.birthDate ?? fromSnap?.birthDate,
            fromProfile?.generation ?? fromSnap?.generation,
            t,
          ),
          isSelf: Boolean(user?.profileId && fromId === user.profileId),
          isDeceased: (fromProfile?.status ?? fromSnap?.status) === 'DECEASED',
        },
        second: {
          name: getProfileNameSafe(toId, profileById, toSnap, t) ?? t('Thành viên trong họ'),
          subtitle: formatNodeSubtitle(
            toProfile?.birthDate ?? toSnap?.birthDate,
            toProfile?.generation ?? toSnap?.generation,
            t,
          ),
          isSelf: Boolean(user?.profileId && toId === user.profileId),
          isDeceased: (toProfile?.status ?? toSnap?.status) === 'DECEASED',
        },
      };
    }
  }

  // Dữ liệu thẻ "Khi được duyệt" cho MARK_DECEASED
  const deceasedSubject = req.subjectId ? profileById.get(req.subjectId) : undefined;
  const deceasedName =
    getProfileNameSafe(req.subjectId, profileById, before, t) ?? t('Thành viên trong họ');
  const deceasedBirthYear = extractYear(deceasedSubject?.birthDate ?? before?.birthDate);
  const proposedDeathDate = typeof proposed.deathDate === 'string' ? proposed.deathDate : '';
  const deceasedDeathYear = extractYear(proposedDeathDate);
  const deceasedCalendar = proposed.deathCalendar === 'LUNAR' ? t('Âm lịch') : t('Dương lịch');
  const deceasedBurial =
    typeof proposed.burialPlace === 'string' && proposed.burialPlace.trim()
      ? proposed.burialPlace.trim()
      : null;
  const deceasedHasAccount = Boolean(deceasedSubject?.hasAccount || deceasedSubject?.accountId);

  const BannerIcon = banner?.icon;

  return (
    <div className="rq-page">
      <header className="rq-page-head">
        <Link to={listHref} className="rq-back-link">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>{backLabel}</span>
        </Link>

        <div className="rq-title-row">
          <h1 className="rq-title">{title}</h1>
          <RequestStatusBadge request={req} tab={tab} />
        </div>
      </header>

      {showStepper && (
        <div className="rq-stepper-wrap">
          <Stepper
            steps={stepperSteps}
            current={stepperCurrent}
            ariaLabel={t('Tiến trình xử lý đề nghị')}
          />
        </div>
      )}

      <div className="rq-two-col">
        <div className="rq-col-main">
          {banner && BannerIcon && (
            <div role="status" className={`rq-banner rq-banner--${banner.tone}`}>
              <BannerIcon size={20} aria-hidden="true" className="rq-banner-icon" />
              <div className="rq-banner-body">
                <span className="rq-banner-title">{banner.title}</span>
                {banner.body && <span>{banner.body}</span>}
              </div>
            </div>
          )}

          {miniTreeData && (
            <section className="rq-card" aria-label={t('Vị trí trên cây')}>
              <h2 className="rq-card-title">{t('Vị trí trên cây')}</h2>
              <MiniTree
                relation={miniTreeData.relation}
                first={miniTreeData.first}
                second={miniTreeData.second}
                marital={miniTreeData.marital}
                ariaLabel={t('Vị trí trên cây')}
              />
              {!isNewPersonRequest && !showDiffTable && diffRows.length > 0 && (
                <dl className="rq-kv-list rq-kv-list--spaced">
                  {diffRows.map((row) => (
                    <div key={row.field} className="rq-kv-row">
                      <dt>{row.label}</dt>
                      <dd>{row.afterVal}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          )}

          {isNewPersonRequest && diffRows.length > 0 && (
            <section className="rq-card" aria-label={t('Thông tin người mới')}>
              <h2 className="rq-card-title">{t('Thông tin người mới')}</h2>
              <dl className="rq-kv-list">
                {diffRows.map((row) => (
                  <div key={row.field} className="rq-kv-row">
                    <dt>{row.label}</dt>
                    <dd>
                      {row.field === 'portraitMediaId' ? (
                        <PortraitDiffPreview mediaId={row.afterMediaId} />
                      ) : (
                        row.afterVal
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          {showDiffTable && (
            <section className="rq-card" aria-label={t('Thay đổi đề nghị')}>
              <h2 className="rq-card-title">{t('Thay đổi đề nghị')}</h2>
              <table className="rq-diff-table" role="table" aria-label={t('Thay đổi đề nghị')}>
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">{t('Thông tin')}</th>
                    <th scope="col" role="columnheader">{t('Trên cây hiện tại')}</th>
                    <th scope="col" role="columnheader">{t('Đề nghị sửa thành')}</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {diffRows.map((row) => (
                    <tr key={row.field} role="row">
                      <th scope="row" role="rowheader">{row.label}</th>
                      <td role="cell" data-label={t('Trên cây hiện tại')}>
                        {row.field === 'portraitMediaId' ? (
                          <PortraitDiffPreview mediaId={row.beforeMediaId} />
                        ) : row.changed && row.beforeVal !== '—' ? (
                          <span className="rq-diff-old">{row.beforeVal}</span>
                        ) : (
                          <span className="rq-diff-old--plain">{row.beforeVal}</span>
                        )}
                      </td>
                      <td role="cell" data-label={t('Đề nghị sửa thành')}>
                        {row.field === 'portraitMediaId' ? (
                          row.beforeMediaId && !row.afterMediaId ? (
                            <span className="rq-diff-new">{t('Gỡ ảnh')}</span>
                          ) : (
                            <PortraitDiffPreview mediaId={row.afterMediaId} />
                          )
                        ) : row.changed ? (
                          <span className="rq-diff-new">{row.afterVal}</span>
                        ) : (
                          row.afterVal
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {isMarkDeceased && (
            <section className="rq-card" aria-label={t('Khi được duyệt')}>
              <h2 className="rq-card-title">{t('Khi được duyệt')}</h2>
              <div className="rq-death-preview-wrap">
                <div className="rq-death-preview">
                  <div className="rq-minitree-node">
                    <Avatar name={deceasedName} size={32} tone="lam" decorative />
                    <div className="rq-minitree-text">
                      <span className="rq-minitree-name">{deceasedName}</span>
                      {deceasedBirthYear && (
                        <span className="rq-minitree-sub">{deceasedBirthYear}</span>
                      )}
                    </div>
                  </div>
                  <ArrowRight size={20} aria-hidden="true" className="rq-death-arrow" />
                  <div className="rq-minitree-node rq-minitree-node--deceased">
                    <Avatar name={deceasedName} size={32} tone="lam" decorative />
                    <div className="rq-minitree-text">
                      <span className="rq-minitree-name">{deceasedName}</span>
                      {(deceasedBirthYear || deceasedDeathYear) && (
                        <span className="rq-minitree-sub">
                          {deceasedBirthYear && deceasedDeathYear
                            ? t('{from} đến {to}', { from: deceasedBirthYear, to: deceasedDeathYear })
                            : (deceasedDeathYear ?? deceasedBirthYear)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <ul className="rq-death-list">
                {proposedDeathDate && (
                  <li className="rq-death-item">
                    <Calendar size={18} aria-hidden="true" className="rq-death-item-icon" />
                    <span>
                      {deceasedBurial
                        ? t('Ngày mất {date} ({calendar}), nơi an táng: {place}', {
                            date: formatIsoDateDMY(proposedDeathDate),
                            calendar: deceasedCalendar,
                            place: deceasedBurial,
                          })
                        : t('Ngày mất {date} ({calendar})', {
                            date: formatIsoDateDMY(proposedDeathDate),
                            calendar: deceasedCalendar,
                          })}
                    </span>
                  </li>
                )}
                <li className="rq-death-item">
                  <Bell size={18} aria-hidden="true" className="rq-death-item-icon" />
                  <span>{t('Ngày giỗ được thêm vào lịch họ')}</span>
                </li>
                {deceasedHasAccount && (
                  <li className="rq-death-item">
                    <Lock size={18} aria-hidden="true" className="rq-death-item-icon" />
                    <span>{t('Tài khoản liên kết sẽ bị khóa')}</span>
                  </li>
                )}
              </ul>
            </section>
          )}

          {!isTreePlacementRequest &&
            !isNewPersonRequest &&
            !showDiffTable &&
            !isMarkDeceased &&
            diffRows.length > 0 && (
              <section className="rq-card" aria-label={t('Thay đổi đề nghị')}>
                <h2 className="rq-card-title">{t('Thay đổi đề nghị')}</h2>
                <dl className="rq-kv-list">
                  {diffRows.map((row) => (
                    <div key={row.field} className="rq-kv-row">
                      <dt>{row.label}</dt>
                      <dd>{row.afterVal}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
        </div>

        <aside className="rq-col-aside">
          <section className="rq-card rq-card--aside" aria-label={t('Người gửi')}>
            <h2 className="rq-card-title rq-card-title--aside">{t('Người gửi')}</h2>
            <div className="rq-sender-head">
              <Avatar
                name={isSelfRequest ? (user?.displayName ?? senderLabel) : senderLabel}
                fallbackText={isSelfRequest || req.requesterName ? undefined : 'TV'}
                size={40}
                tone={isSelfRequest ? 'hoe' : 'lam'}
                decorative
              />
              <div>
                <div className="rq-sender-name">{senderLabel}</div>
                <div className="rq-sender-time">
                  {t('Gửi {time}', { time: formatFullDateTime(lang, req.createdAt) })}
                </div>
              </div>
            </div>

            {req.reason && <div className="rq-reason-box">{req.reason}</div>}

            <RequestReviewCard
              request={req}
              tab={tab}
              onReload={() => invalidateRequestQueries(queryClient, req.id)}
            />
          </section>

          <RequestThread request={req} />
        </aside>
      </div>
    </div>
  );
}
