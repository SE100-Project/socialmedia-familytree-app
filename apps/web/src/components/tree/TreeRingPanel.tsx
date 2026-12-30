import { CircleHelp } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/server-messages';
import type { TreeBranchSummary, TreeMember } from '../../lib/tree-api';
import { Avatar } from '../ui';
import type { LineageStep } from './lineage';
import { branchToneOf, shortName } from './tree-model';
import { TREE_SYMBOL_LABELS, TreeSymbol, type MaritalSymbolKind } from './TreeSymbols';

const MARITAL_KINDS: readonly MaritalSymbolKind[] = ['married', 'widowed', 'divorced'];

/** "Bạn, Minh Đức", "Bố Minh Quân", hoặc chỉ tên khi không có danh xưng. */
export function kinName(t: Translate, member: TreeMember, title: string | null): string {
  if (member.isAnonymous) return t('Khuyết danh');
  const name = shortName(member.displayName);
  if (!title) return name;
  return title === 'Bạn' ? `${t('Bạn')}, ${name}` : `${t(title)} ${name}`;
}

export interface TreeRingPanelProps {
  lineage: readonly LineageStep[];
  branches: readonly TreeBranchSummary[];
  branchMemberCounts: ReadonlyMap<string, number>;
  branchHeadProfileIds: ReadonlySet<string>;
  /** Bảng vợ chồng thay cho thẻ "Đường về cội nguồn" khi đang mở. */
  spousePanel: ReactNode;
  onSelectProfile: (profileId: string) => void;
  onOpenGuide: () => void;
}

export function TreeRingPanel({
  lineage,
  branches,
  branchMemberCounts,
  branchHeadProfileIds,
  spousePanel,
  onSelectProfile,
  onOpenGuide,
}: TreeRingPanelProps) {
  const t = useT();

  return (
    <aside className="tr-side" aria-label={t('Thông tin cây gia phả')}>
      {spousePanel ??
        (lineage.length > 1 && (
          <section className="tr-side-card tr-lineage" aria-labelledby="tr-lineage-title">
            <h2 id="tr-lineage-title" className="tr-side-title">
              {t('Đường về cội nguồn của bạn')}
            </h2>
            <ol className="tr-lineage-list">
              {lineage.map((step) => {
                const meta = [
                  step.member.generation != null
                    ? t('Đời {generation}', { generation: step.member.generation })
                    : null,
                  branchHeadProfileIds.has(step.member.id) ? t('Trưởng chi') : null,
                ]
                  .filter(Boolean)
                  .join(', ');
                return (
                  <li key={step.member.id}>
                    <button
                      type="button"
                      className="tr-lineage-item"
                      onClick={() => onSelectProfile(step.member.id)}
                    >
                      <Avatar
                        name={step.member.displayName}
                        src={step.member.isAnonymous ? null : step.member.portraitUrl}
                        size={36}
                        decorative
                        tone={step.isSelf ? 'hoe' : 'lam'}
                        className={
                          !step.isSelf && step.member.status === 'DECEASED'
                            ? 'tr-avatar--deceased'
                            : ''
                        }
                      />
                      <span className="tr-lineage-copy">
                        <span className="tr-lineage-name">
                          {kinName(t, step.member, step.title)}
                        </span>
                        {meta && <span className="tr-lineage-meta">{meta}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        ))}

      <section className="tr-side-card" aria-labelledby="tr-key-title">
        <h2 id="tr-key-title" className="tr-side-title">
          {t('Cách đọc')}
        </h2>
        <ul className="tr-key-list">
          {branches.map((branch) => {
            const count = branchMemberCounts.get(branch.id);
            return (
              <li key={branch.id} className="tr-key-item">
                <span
                  className={`tr-key-swatch tr-tone-${branchToneOf(branch.id, branches)}`}
                  aria-hidden="true"
                />
                <span>
                  {count === undefined
                    ? branch.name
                    : t('{branch}, {count} người', { branch: branch.name, count })}
                </span>
              </li>
            );
          })}
          <li className="tr-key-item">
            <span className="tr-key-swatch tr-key-swatch--self" aria-hidden="true" />
            <span>{t('Bạn')}</span>
          </li>
          <li className="tr-key-item">
            <TreeSymbol kind="deceased" size={24} />
            <span>{t('Đã mất')}</span>
          </li>
        </ul>
        <h3 className="tr-key-subtitle">{t('Viền ngoài là vợ hoặc chồng')}</h3>
        <ul className="tr-key-list">
          {MARITAL_KINDS.map((kind) => (
            <li key={kind} className="tr-key-item">
              <TreeSymbol kind={kind} size={24} />
              <span>{t(TREE_SYMBOL_LABELS[kind])}</span>
            </li>
          ))}
        </ul>
        <div className="tr-key-footer">
          <button type="button" className="tr-legend-guide-btn" onClick={onOpenGuide}>
            <CircleHelp size={16} aria-hidden="true" />
            <span>{t('Xem hướng dẫn')}</span>
          </button>
        </div>
      </section>
    </aside>
  );
}
