import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { Button } from '../ui';
import './feed.css';

export function ClanOverviewCard() {
  const t = useT();

  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api<{ status: string }>('/health'),
  });
  const clan = useQuery({
    queryKey: ['clan', 'current'],
    queryFn: () => genealogyApi.getCurrentClan(),
  });
  const clanStats = useQuery({
    queryKey: ['clan', 'stats'],
    queryFn: () => genealogyApi.getClanStats(),
  });

  const removedCount = clanStats.data?.removedCount ?? 0;

  return (
    <section className="fd-overview" aria-label={t('Tổng quan gia phả')}>
      <div className="fd-overview-head">
        <h2 className="fd-overview-title">{clan.data?.name ?? t('Tổng quan gia phả')}</h2>
        {health.isError && <span className="badge badge-danger">{t('Chưa kết nối')}</span>}
      </div>

      <div className="fd-stat-list" aria-busy={clanStats.isLoading}>
        {clan.data?.clanCode && (
          <div className="fd-stat-row">
            <span>{t('Mã gia phả')}</span>
            <strong>{clan.data.clanCode}</strong>
          </div>
        )}

        {clanStats.isError ? (
          <div className="fd-stat-error" role="alert">
            <span>{t('Không tải được thống kê gia phả.')}</span>
            <div>
              <Button size="sm" variant="secondary" onClick={() => void clanStats.refetch()}>
                {t('Thử lại')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="fd-stat-row">
              <span>{t('Hồ sơ phả hệ')}</span>
              <strong>{clanStats.isLoading ? '…' : (clanStats.data?.totalProfiles ?? 0)}</strong>
            </div>
            <div className="fd-stat-row">
              <span>{t('Còn sống / Đã mất')}</span>
              <strong>
                {clanStats.isLoading
                  ? '…'
                  : `${clanStats.data?.aliveCount ?? 0} / ${clanStats.data?.deceasedCount ?? 0}${removedCount > 0 ? ` (+${removedCount})` : ''}`}
              </strong>
            </div>
            <div className="fd-stat-row">
              <span>{t('Chi phái')}</span>
              <strong>{clanStats.isLoading ? '…' : (clanStats.data?.branchCount ?? 0)}</strong>
            </div>
            <div className="fd-stat-row">
              <span>{t('Quan hệ phả hệ')}</span>
              <strong>
                {clanStats.isLoading ? '…' : (clanStats.data?.relationshipCount ?? 0)}
              </strong>
            </div>
            <div className="fd-stat-row">
              <span>{t('Số đời trên cây')}</span>
              <strong>{clanStats.isLoading ? '…' : clanStats.data?.maxGeneration || '—'}</strong>
            </div>
          </>
        )}
      </div>

      <Link to="/tree" className="ui-btn ui-btn--secondary ui-btn--md ui-btn--full">
        {t('Xem cây gia phả')}
      </Link>
    </section>
  );
}
