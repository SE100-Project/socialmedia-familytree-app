import { UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { FeedEmptyState } from '../feed/FeedStates';
import { TreeSymbol } from '../tree/TreeSymbols';
import { Avatar } from '../ui';
import type { RelativeCardItem, RelativeGroupKey } from './profile-fields';

type FilterValue = 'all' | RelativeGroupKey;

export interface ProfileRelativesTabProps {
  relatives: readonly RelativeCardItem[];
  isOwnProfile: boolean;
  viewAsOther: boolean;
  onSelectRelative: (profileId: string) => void;
}

export function ProfileRelativesTab({
  relatives,
  isOwnProfile,
  viewAsOther,
  onSelectRelative,
}: ProfileRelativesTabProps) {
  const t = useT();
  const [filter, setFilter] = useState<FilterValue>('all');

  const availableGroups = useMemo(() => {
    const groups: Array<{ id: RelativeGroupKey; label: string }> = [];
    if (relatives.some((r) => r.group === 'parents')) {
      groups.push({ id: 'parents', label: t('Cha mẹ') });
    }
    if (relatives.some((r) => r.group === 'spouses')) {
      groups.push({ id: 'spouses', label: t('Vợ chồng') });
    }
    if (relatives.some((r) => r.group === 'children')) {
      groups.push({ id: 'children', label: t('Con') });
    }
    return groups;
  }, [relatives, t]);

  const showFilters = availableGroups.length >= 2;
  const activeFilter: FilterValue =
    filter === 'all' || availableGroups.some((g) => g.id === filter) ? filter : 'all';

  const visibleRelatives = useMemo(
    () =>
      activeFilter === 'all'
        ? relatives
        : relatives.filter((rel) => rel.group === activeFilter),
    [relatives, activeFilter],
  );

  const showAddButton = isOwnProfile && !viewAsOther;

  return (
    <div className="pf-rel-tab">
      {(showFilters || showAddButton) && (
        <div className="pf-rel-toolbar">
          <div className="pf-rel-filters">
            {showFilters && (
              <>
                <button
                  type="button"
                  className="pf-pill-btn"
                  aria-pressed={activeFilter === 'all'}
                  onClick={() => setFilter('all')}
                >
                  {t('Tất cả')}
                </button>
                {availableGroups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    className="pf-pill-btn"
                    aria-pressed={activeFilter === group.id}
                    onClick={() => setFilter(group.id)}
                  >
                    {group.label}
                  </button>
                ))}
              </>
            )}
          </div>

          {showAddButton && (
            <Link to="/profiles?new=1" className="ui-btn ui-btn--secondary ui-btn--sm">
              <UserPlus size={16} aria-hidden="true" />
              <span>{t('Bổ sung người thân')}</span>
            </Link>
          )}
        </div>
      )}

      {visibleRelatives.length === 0 ? (
        <FeedEmptyState title={t('Chưa có người thân trên cây')} />
      ) : (
        <div className="pf-rel-list">
          {visibleRelatives.map((rel) => {
            const isDeceased = rel.status === 'DECEASED';
            const roleText = t(rel.roleLabelKey);
            const subtitle =
              rel.generation != null
                ? t('{role}, đời {generation}', {
                    role: roleText,
                    generation: rel.generation,
                  })
                : roleText;
            return (
              <button
                key={rel.id}
                type="button"
                className="pf-rel-card"
                onClick={() => onSelectRelative(rel.id)}
              >
                <span className="pf-rel-avatar-wrap">
                  <Avatar name={rel.displayName} size={48} tone="lam" decorative />
                  <span
                    className={`pf-rel-corner-dot${isDeceased ? ' is-deceased' : ''}`}
                    title={isDeceased ? t('Đã mất') : t('Còn sống')}
                  >
                    <span className="visually-hidden">
                      {isDeceased ? t('Đã mất') : t('Còn sống')}
                    </span>
                  </span>
                </span>
                <span className="pf-rel-copy">
                  <span className="pf-rel-name">{rel.displayName}</span>
                  <span className="pf-rel-sub">
                    {rel.isDivorced && <TreeSymbol kind="divorced" size={20} />}
                    {subtitle}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
