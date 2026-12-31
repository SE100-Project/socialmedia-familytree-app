import {
  Award,
  Calendar,
  HandCoins,
  Lock,
  MoreHorizontal,
  Pencil,
  Users,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  computeCampaignProgressPercent,
  formatIsoDateVi,
  getTodayVietnamDateKey,
  type CampaignView,
} from '../../lib/funds-api';
import { useLanguage, useT } from '../../lib/i18n';
import { Button, DropdownMenu, DropdownMenuItem, useDropdownMenu } from '../ui';
import { CAMPAIGN_STATUS_META, diffDaysDateKey, formatMoneyShort } from './fund-format';
import './funds.css';

function CampaignMenuAction({
  icon,
  tone,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  tone?: 'default' | 'danger';
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      tone={tone}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export interface CampaignCardProps {
  campaign: CampaignView;
  variant?: 'compact' | 'full';
  showFundName?: boolean;
  previewOnly?: boolean;
  onContribute?: (campaignId: string) => void;
  onOpenHonors?: (campaignId: string) => void;
  onEdit?: (campaign: CampaignView) => void;
  onCloseCampaign?: (campaign: CampaignView) => void;
}

export function CampaignCard({
  campaign,
  variant = 'compact',
  showFundName = false,
  previewOnly = false,
  onContribute,
  onOpenHonors,
  onEdit,
  onCloseCampaign,
}: CampaignCardProps) {
  const t = useT();
  const language = useLanguage();
  const statusMeta = CAMPAIGN_STATUS_META[campaign.status];
  const StatusIcon = statusMeta.icon;
  const hasTarget = campaign.targetAmount != null && campaign.targetAmount > 0;
  const pct = hasTarget
    ? computeCampaignProgressPercent(campaign.raisedAmount, campaign.targetAmount)
    : 0;
  const reachedGoal = hasTarget && campaign.raisedAmount >= campaign.targetAmount!;

  const todayKey = getTodayVietnamDateKey();
  const summaryLine = (() => {
    const count = campaign.contributionCount;
    if (previewOnly && count === 0) {
      if (campaign.startDate && campaign.endDate) {
        return t('Từ {start} đến {end}', {
          start: formatIsoDateVi(campaign.startDate),
          end: formatIsoDateVi(campaign.endDate),
        });
      }
      return '';
    }
    if (campaign.status === 'OPEN' && campaign.endDate) {
      const daysLeft = diffDaysDateKey(todayKey, campaign.endDate);
      if (daysLeft === 0) {
        return t('{count} lượt góp, hôm nay là ngày cuối', { count });
      }
      if (daysLeft > 0) {
        return t('{count} lượt góp, còn {days} ngày', { count, days: daysLeft });
      }
    }
    if (campaign.status === 'UPCOMING' && campaign.startDate) {
      return t('{count} lượt góp, bắt đầu {date}', {
        count,
        date: formatIsoDateVi(campaign.startDate),
      });
    }
    return t('{count} lượt góp', { count });
  })();

  const canContribute = campaign.status === 'OPEN' || campaign.status === 'ENDED';
  const canEdit = Boolean(campaign.canManage && campaign.status !== 'CLOSED' && onEdit);
  const canClose = Boolean(campaign.canManage && campaign.status !== 'CLOSED' && onCloseCampaign);
  const hasMenu = Boolean(!previewOnly && (canEdit || canClose || onOpenHonors));

  return (
    <article
      className={`fd-camp-card${variant === 'full' ? ' fd-camp-card--full' : ''}`}
    >
      <div className="fd-camp-top">
        <div className="fd-camp-badges">
          <span className={`badge badge-${statusMeta.tone} fd-badge`}>
            <StatusIcon size={14} aria-hidden="true" />
            <span>{t(statusMeta.labelKey)}</span>
          </span>
          {showFundName && <span className="badge badge-muted">{campaign.fundName}</span>}
        </div>

        {hasMenu && (
          <DropdownMenu
            align="end"
            label={t('Thao tác cho {name}', { name: campaign.name })}
            panelClassName="fd-menu-panel"
            trigger={(props) => (
              <button
                {...props}
                type="button"
                className="fd-more-btn"
                aria-label={t('Thao tác cho {name}', { name: campaign.name })}
              >
                <MoreHorizontal size={20} aria-hidden="true" />
              </button>
            )}
          >
            {canEdit && onEdit && (
              <CampaignMenuAction icon={<Pencil size={16} />} onSelect={() => onEdit(campaign)}>
                {t('Sửa đợt')}
              </CampaignMenuAction>
            )}
            {canClose && onCloseCampaign && (
              <CampaignMenuAction
                icon={<Lock size={16} />}
                tone="danger"
                onSelect={() => onCloseCampaign(campaign)}
              >
                {t('Đóng đợt')}
              </CampaignMenuAction>
            )}
            {onOpenHonors && (
              <CampaignMenuAction
                icon={<Award size={16} />}
                onSelect={() => onOpenHonors(campaign.id)}
              >
                {t('Bảng vinh danh')}
              </CampaignMenuAction>
            )}
          </DropdownMenu>
        )}
      </div>

      <h3 className="fd-camp-name">{campaign.name}</h3>

      {variant === 'full' && campaign.purpose && (
        <p className="fd-camp-purpose">{campaign.purpose}</p>
      )}

      {variant === 'full' && (campaign.startDate || campaign.endDate || campaign.audience) && (
        <div className="fd-camp-meta">
          {(campaign.startDate || campaign.endDate) && (
            <span className="fd-camp-meta-item">
              <Calendar size={14} aria-hidden="true" />
              <span>
                {formatIsoDateVi(campaign.startDate)} – {formatIsoDateVi(campaign.endDate)}
              </span>
            </span>
          )}
          {campaign.audience && (
            <span className="fd-camp-meta-item">
              <Users size={14} aria-hidden="true" />
              <span>{campaign.audience}</span>
            </span>
          )}
        </div>
      )}

      <div className="fd-camp-progress">
        {hasTarget && (
          <div
            className="fd-camp-track"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t('Tiến độ {name}', { name: campaign.name })}
          >
            <div
              className={`fd-camp-fill${reachedGoal ? ' fd-camp-fill--complete' : ''}`}
              style={{ transform: `scaleX(${Math.max(0, Math.min(100, pct)) / 100})` }}
            />
          </div>
        )}

        <div className="fd-camp-amounts">
          <span className="fd-camp-raised fd-money">
            {formatMoneyShort(campaign.raisedAmount, language)}
          </span>
          {hasTarget && campaign.targetAmount != null && (
            <span className="fd-camp-target fd-money">
              {t('Cần {amount}', {
                amount: formatMoneyShort(campaign.targetAmount, language),
              })}
            </span>
          )}
        </div>
      </div>

      {summaryLine && <p className="fd-camp-foot">{summaryLine}</p>}

      {canContribute && (onContribute || previewOnly) && (
        <div className="fd-camp-cta">
          <Button
            type="button"
            variant="primary"
            size="lg"
            fullWidth
            disabled={previewOnly}
            tabIndex={previewOnly ? -1 : undefined}
            onClick={() => {
              if (!previewOnly) onContribute?.(campaign.id);
            }}
          >
            <HandCoins size={18} aria-hidden="true" />
            <span>{t('Góp cho đợt này')}</span>
          </Button>
        </div>
      )}
    </article>
  );
}
