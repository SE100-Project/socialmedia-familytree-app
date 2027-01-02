import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Coins,
  Flame,
  HandCoins,
  HeartHandshake,
  Lock,
  MapPin,
  Repeat,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FeedPostView } from '../../lib/feed-api';
import { useT } from '../../lib/i18n';

function readString(
  payload: Record<string, unknown> | null | undefined,
  keys: readonly string[],
): string | null {
  if (!payload) return null;
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function readNumber(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): number | null {
  if (!payload) return null;
  const value = payload[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readStringArray(
  payload: Record<string, unknown> | null | undefined,
  key: string,
): string[] {
  if (!payload) return [];
  const value = payload[key];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()));
}

function parseIsoYmd(value: string | null): { year: number; day: number; month: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, day, month };
}

function formatYmdAsDmy(value: string | null): string | null {
  if (!value) return null;
  const parsed = parseIsoYmd(value);
  if (!parsed) return value;
  return `${String(parsed.day).padStart(2, '0')}/${String(parsed.month).padStart(2, '0')}/${parsed.year}`;
}

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString('vi-VN')} đ`;
}

function isCampaignClosed(payload: Record<string, unknown>): boolean {
  if (payload.isClosed === true) return true;
  if (typeof payload.closedAt === 'string' && Boolean(payload.closedAt.trim())) return true;
  return readString(payload, ['status'])?.toUpperCase() === 'CLOSED';
}

function isCampaignPastDue(payload: Record<string, unknown>): boolean {
  if (isCampaignClosed(payload)) return false;
  const endAt = readString(payload, ['endAt']);
  if (!endAt) return false;
  const endMs = new Date(endAt).getTime();
  return Number.isFinite(endMs) && endMs < Date.now();
}

export function FundraisingEmbedCard({ post }: { post: FeedPostView }) {
  const t = useT();
  const payload = post.embedPayload;
  const unavailable =
    !payload ||
    payload.available === false ||
    payload.unavailable === true ||
    payload.hidden === true;

  if (unavailable) {
    return (
      <div className="fd-embed fd-embed--fundraising" data-embed-type="FUNDRAISING">
        <div className="fd-embed-head">
          <Coins size={15} aria-hidden="true" />
          <span>{t('Chiến dịch gây quỹ')}</span>
        </div>
        <p className="fd-embed-muted">
          {t('Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.')}
        </p>
      </div>
    );
  }

  const campaignId = readString(payload, ['campaignId']);
  const fundId = readString(payload, ['fundId']);
  const name = readString(payload, ['name', 'title']);
  const purpose = readString(payload, ['purpose', 'description']);
  const fundName = readString(payload, ['fundName']);
  const branchName = readString(payload, ['branchName']);
  const startAt = formatYmdAsDmy(readString(payload, ['startAt']));
  const endAt = formatYmdAsDmy(readString(payload, ['endAt']));
  const targetAmount = readNumber(payload, 'targetAmount');
  const raisedAmount = readNumber(payload, 'raisedAmount');
  const contributionCount = readNumber(payload, 'contributionCount');
  const honoredContributors = readStringArray(payload, 'honoredContributors');
  const closed = isCampaignClosed(payload);
  const pastDue = isCampaignPastDue(payload);

  const hasTarget = targetAmount != null && targetAmount > 0;
  const hasProgressData = raisedAmount != null;
  const pct =
    hasTarget && hasProgressData
      ? Math.min(100, Math.max(0, Math.round((raisedAmount / targetAmount) * 100)))
      : 0;

  const metaParts = [
    fundName,
    branchName,
    startAt && endAt ? `${startAt} – ${endAt}` : endAt ? t('Hạn: {date}', { date: endAt }) : null,
  ].filter(Boolean);

  const ledgerUrl = fundId ? `/funds?fundId=${encodeURIComponent(fundId)}` : '/funds';
  const contributeUrl = campaignId
    ? `/funds?contribute=${encodeURIComponent(campaignId)}`
    : '/funds';

  const maxHonors = 3;
  const visibleHonors = honoredContributors.slice(0, maxHonors);
  const extraHonors = Math.max(0, honoredContributors.length - maxHonors);

  return (
    <div className="fd-embed fd-embed--fundraising" data-embed-type="FUNDRAISING">
      <div className="fd-embed-top">
        <div className="fd-embed-head">
          <Coins size={15} aria-hidden="true" />
          <span>{t('Chiến dịch gây quỹ')}</span>
        </div>
        <span className={`fd-embed-status${closed ? ' is-closed' : ' is-open'}`}>
          {closed ? (
            <Lock size={12} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={12} aria-hidden="true" />
          )}
          <span>{closed ? t('Đã đóng') : pastDue ? t('Đã hết hạn') : t('Đang mở')}</span>
        </span>
      </div>

      {name && (
        <div className="fd-embed-title">
          <Link to={ledgerUrl}>{name}</Link>
        </div>
      )}

      {metaParts.length > 0 && <p className="fd-embed-meta">{metaParts.join(' · ')}</p>}
      {purpose && <p className="fd-embed-desc">{purpose}</p>}

      {(hasTarget || hasProgressData) && (
        <div className="fd-embed-progress">
          <div className="fd-embed-progress-head">
            <span className="fd-embed-progress-raised">
              {hasProgressData
                ? t('Đã quyên góp: {amount}', { amount: formatVnd(raisedAmount) })
                : t('Mục tiêu: {amount}', { amount: formatVnd(targetAmount!) })}
            </span>
            {hasTarget && hasProgressData && (
              <span className="fd-embed-progress-target">
                / {formatVnd(targetAmount)} ({pct}%)
              </span>
            )}
            {!hasTarget && hasProgressData && (
              <span className="fd-embed-progress-target">({t('Chưa đặt mục tiêu')})</span>
            )}
          </div>
          {hasTarget && hasProgressData && (
            <div
              className="fd-embed-progress-bar"
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={t('Tiến độ quyên góp {percent}%', { percent: pct })}
            >
              <div className="fd-embed-progress-fill" style={{ width: `${pct}%` }} />
            </div>
          )}
          {contributionCount != null && (
            <div className="fd-embed-progress-meta">
              {t('{count} lượt đóng góp', { count: contributionCount })}
            </div>
          )}
        </div>
      )}

      {visibleHonors.length > 0 && (
        <div className="fd-embed-honors">
          <HeartHandshake size={14} aria-hidden="true" />
          <span>
            {t('Vinh danh đóng góp')}: {visibleHonors.join(', ')}
            {extraHonors > 0 ? ` ${t('và {count} người khác', { count: extraHonors })}` : ''}
          </span>
        </div>
      )}

      <div className="fd-embed-actions">
        {!closed && (
          <Link to={contributeUrl} className="ui-btn ui-btn--primary ui-btn--sm">
            <HandCoins size={15} aria-hidden="true" />
            <span>{t('Đóng góp ngay')}</span>
          </Link>
        )}
        <Link to={ledgerUrl} className="ui-btn ui-btn--secondary ui-btn--sm">
          <span>{t('Xem sổ quỹ')}</span>
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

export function EventEmbedCard({ post }: { post: FeedPostView }) {
  const t = useT();
  const payload = post.embedPayload;
  const unavailable =
    !payload ||
    payload.available === false ||
    payload.unavailable === true ||
    payload.hidden === true;

  if (unavailable) {
    const cancelled = payload?.cancelled === true;
    return (
      <div className="fd-embed fd-embed--event" data-embed-type="EVENT">
        <div className="fd-embed-head">
          <Calendar size={15} aria-hidden="true" />
          <span>{t('Sự kiện gia tộc')}</span>
        </div>
        <p className="fd-embed-muted">
          {cancelled
            ? t('Sự kiện đính kèm đã bị hủy.')
            : t('Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.')}
        </p>
      </div>
    );
  }

  const title = readString(payload, ['title']);
  const eventId = readString(payload, ['eventId']);
  const solarDate = readString(payload, ['solarDate']);
  const lunarDate = readString(payload, ['lunarDate']);
  const originalDate = readString(payload, ['originalDate']);
  const calendar = readString(payload, ['calendar']);
  const location = readString(payload, ['location']);
  const branchName = readString(payload, ['branchName']);
  const description = readString(payload, ['description']);
  const recurringYearly = payload.recurringYearly === true;
  const fallbackRule = readString(payload, ['fallbackRule']);
  const dateTile = parseIsoYmd(solarDate);

  const lunarDisplay =
    lunarDate ?? (calendar === 'LUNAR' && originalDate ? formatYmdAsDmy(originalDate) : null);
  const solarDisplay = formatYmdAsDmy(solarDate);
  const dateParts = [
    solarDisplay ? t('Dương lịch {date}', { date: solarDisplay }) : null,
    lunarDisplay ? t('Âm lịch {date}', { date: lunarDisplay }) : null,
  ].filter(Boolean);
  const metaParts = [dateParts.join(' · ') || null, location, branchName].filter(Boolean);
  const detailUrl = eventId ? `/calendar/events/${encodeURIComponent(eventId)}` : null;

  return (
    <div className="fd-embed fd-embed--event" data-embed-type="EVENT">
      <div className="fd-embed-top">
        <div className="fd-embed-head">
          <Calendar size={15} aria-hidden="true" />
          <span>{t('Sự kiện gia tộc')}</span>
        </div>
        {recurringYearly && (
          <span className="fd-embed-status is-neutral">
            <Repeat size={12} aria-hidden="true" />
            <span>{t('Hằng năm')}</span>
          </span>
        )}
      </div>

      <div className="fd-embed-event-row">
        {dateTile && (
          <div className="fd-embed-date-tile" aria-hidden="true">
            <span className="fd-embed-date-day">{dateTile.day}</span>
            <span className="fd-embed-date-month">
              {t('Th {month}', { month: dateTile.month })}
            </span>
          </div>
        )}
        <div className="fd-embed-event-body">
          {title && (
            <div className="fd-embed-title">
              {detailUrl ? <Link to={detailUrl}>{title}</Link> : title}
            </div>
          )}
          {metaParts.length > 0 && <p className="fd-embed-meta">{metaParts.join(' · ')}</p>}
          {description && <p className="fd-embed-desc">{description}</p>}
          {fallbackRule && (
            <p className="fd-embed-muted">{t('Ghi chú lịch: {note}', { note: fallbackRule })}</p>
          )}
        </div>
      </div>

      {detailUrl && (
        <div className="fd-embed-actions">
          <Link to={detailUrl} className="ui-btn ui-btn--secondary ui-btn--sm">
            <span>{t('Xem chi tiết')}</span>
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      )}
    </div>
  );
}

export function MemorialEmbedCard({ post }: { post: FeedPostView }) {
  const t = useT();
  const payload = post.embedPayload;
  const isAnonymous = payload?.isAnonymous === true;
  const unavailable =
    !payload ||
    payload.available === false ||
    payload.unavailable === true ||
    payload.hidden === true;

  if (unavailable) {
    const cancelled = payload?.cancelled === true;
    return (
      <div className="fd-embed fd-embed--memorial" data-embed-type="MEMORIAL">
        <div className="fd-embed-head">
          <Flame size={15} aria-hidden="true" />
          <span>{t('Thẻ tưởng niệm / Ngày giỗ')}</span>
        </div>
        <p className="fd-embed-muted">
          {isAnonymous
            ? t('Khuyết danh')
            : cancelled
              ? t('Lịch giỗ đính kèm đã bị hủy.')
              : t('Nội dung đính kèm hiện không còn khả dụng hoặc đã ẩn.')}
        </p>
      </div>
    );
  }

  const title = readString(payload, ['title']);
  const fullName = readString(payload, ['fullName', 'displayName']);
  const profileId = readString(payload, ['profileId', 'sourceProfileId']);
  const eventId = readString(payload, ['eventId']);
  const branchName = readString(payload, ['branchName']);
  const generation = readNumber(payload, 'generation');
  const deathDate = readString(payload, ['deathDate']);
  const deathCalendar = readString(payload, ['deathCalendar']);
  const solarDate = readString(payload, ['solarDate']);
  const lunarDate = readString(payload, ['lunarDate']);
  const originalDate = readString(payload, ['originalDate']);
  const calendar = readString(payload, ['calendar']);
  const location = readString(payload, ['location']);
  const dateTile = parseIsoYmd(solarDate);

  const lunarDisplay =
    lunarDate ?? (calendar === 'LUNAR' && originalDate ? formatYmdAsDmy(originalDate) : null);
  const solarDisplay = formatYmdAsDmy(solarDate);
  const parts = [
    generation != null ? t('Đời {generation}', { generation }) : null,
    branchName,
    solarDisplay ? t('Ngày giỗ (DL): {date}', { date: solarDisplay }) : null,
    lunarDisplay ? t('Âm lịch {date}', { date: lunarDisplay }) : null,
    !solarDisplay && !lunarDisplay && deathDate
      ? deathCalendar === 'LUNAR'
        ? t('Ngày mất: {date} (Âm lịch)', { date: formatYmdAsDmy(deathDate) ?? deathDate })
        : t('Ngày mất: {date}', { date: formatYmdAsDmy(deathDate) ?? deathDate })
      : null,
  ].filter(Boolean);

  const eventUrl = eventId ? `/calendar/events/${encodeURIComponent(eventId)}` : null;
  const profileUrl = profileId ? `/profile/${encodeURIComponent(profileId)}` : null;
  const heading = title ?? fullName;

  return (
    <div className="fd-embed fd-embed--memorial" data-embed-type="MEMORIAL">
      <div className="fd-embed-head">
        <Flame size={15} aria-hidden="true" />
        <span>{t('Thẻ tưởng niệm / Ngày giỗ')}</span>
      </div>

      <div className="fd-embed-event-row">
        {dateTile && (
          <div className="fd-embed-date-tile" aria-hidden="true">
            <span className="fd-embed-date-day">{dateTile.day}</span>
            <span className="fd-embed-date-month">
              {t('Th {month}', { month: dateTile.month })}
            </span>
          </div>
        )}
        <div className="fd-embed-event-body">
          {heading && (
            <div className="fd-embed-title">
              {eventUrl ? (
                <Link to={eventUrl}>{heading}</Link>
              ) : profileUrl ? (
                <Link to={profileUrl}>{heading}</Link>
              ) : (
                heading
              )}
            </div>
          )}
          {title && fullName && title !== fullName && (
            <p className="fd-embed-meta">{fullName}</p>
          )}
          {parts.length > 0 && <p className="fd-embed-desc">{parts.join(' · ')}</p>}
          {location && (
            <p className="fd-embed-meta fd-embed-loc">
              <MapPin size={13} aria-hidden="true" />
              <span>{location}</span>
            </p>
          )}
        </div>
      </div>

      {(eventUrl || profileUrl) && (
        <div className="fd-embed-actions">
          {eventUrl && (
            <Link to={eventUrl} className="ui-btn ui-btn--secondary ui-btn--sm">
              <span>{t('Xem chi tiết lịch giỗ')}</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          )}
          {profileUrl && (
            <Link to={profileUrl} className="ui-btn ui-btn--secondary ui-btn--sm">
              <span>{t('Xem hồ sơ')}</span>
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
