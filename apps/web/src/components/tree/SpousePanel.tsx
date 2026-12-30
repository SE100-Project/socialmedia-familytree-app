import { FilePenLine, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/server-messages';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { Avatar, Dialog } from '../ui';
import { shortName } from './tree-model';

const MAX_CHILDREN_SHOWN = 4;

export interface SpousePanelProps {
  family: TreeFamilyUnit;
  /** Các hộ con đã tải; rỗng khi chưa tải tới. */
  children: readonly TreeFamilyUnit[];
  /** Màn hẹp thì mở thành hộp thoại. */
  asDialog: boolean;
  /** Hồ sơ đang mở chồng lên thì Escape chỉ đóng hồ sơ. */
  escapeDisabled: boolean;
  onClose: () => void;
  onSelectProfile: (profileId: string) => void;
}

export function spousePanelTitle(primary: TreeMember, t: Translate): string {
  if (primary.isAnonymous) return t('Vợ hoặc chồng');
  const name = shortName(primary.displayName);
  if (primary.gender === 'MALE') return t('Vợ của ông {name}', { name });
  if (primary.gender === 'FEMALE') return t('Chồng của bà {name}', { name });
  return t('Vợ hoặc chồng của {name}', { name });
}

function spouseStatus(
  primary: TreeMember,
  spouse: TreeMember,
): { label: string; tone: 'success' | 'danger' | 'neutral' } | null {
  if (spouse.isDivorced) return { label: 'Đã ly hôn', tone: 'danger' };
  if (spouse.isAnonymous) return null;
  if (spouse.status === 'DECEASED') return { label: 'Đã mất', tone: 'neutral' };
  if (primary.status === 'DECEASED') return null;
  return { label: 'Hiện tại', tone: 'success' };
}

function childrenOf(spouse: TreeMember, children: readonly TreeFamilyUnit[]): TreeMember[] {
  return children
    .filter((unit) => unit.parentMemberIds?.includes(spouse.id))
    .map((unit) => unit.members[0])
    .filter((member): member is TreeMember => Boolean(member));
}

function SpouseList({
  family,
  children,
  onSelectProfile,
}: Pick<SpousePanelProps, 'family' | 'children' | 'onSelectProfile'>) {
  const t = useT();
  const primary = family.members[0];

  return (
    <>
      <ul className="tr-spouse-list">
        {family.members.slice(1).map((spouse) => {
          const status = spouseStatus(primary, spouse);
          const kids = childrenOf(spouse, children);
          const names = kids
            .slice(0, MAX_CHILDREN_SHOWN)
            .map((kid) => (kid.isAnonymous ? t('Khuyết danh') : shortName(kid.displayName)))
            .join(', ');
          const rest = kids.length - MAX_CHILDREN_SHOWN;
          return (
            <li key={spouse.id}>
              <button
                type="button"
                className="tr-spouse-card"
                onClick={() => onSelectProfile(spouse.id)}
              >
                <span className="tr-spouse-head">
                  <Avatar
                    name={spouse.displayName}
                    src={spouse.isAnonymous ? null : spouse.portraitUrl}
                    size={36}
                    decorative
                    className={spouse.status === 'DECEASED' ? 'tr-avatar--deceased' : ''}
                  />
                  <span className="tr-spouse-name">
                    {spouse.isAnonymous ? t('Khuyết danh') : spouse.displayName}
                  </span>
                </span>
                {(kids.length > 0 || status) && (
                  <span className="tr-spouse-foot">
                    <span className="tr-spouse-children">
                      {kids.length > 0 &&
                        (rest > 0
                          ? t('Con: {names} và {n} người nữa', { names, n: rest })
                          : t('Con: {names}', { names }))}
                    </span>
                    {status && (
                      <span className={`tr-spouse-status tr-spouse-status--${status.tone}`}>
                        {t(status.label)}
                      </span>
                    )}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {!primary.isAnonymous && (
        <Link
          to={`/update-requests/new?type=marriage&subject=${encodeURIComponent(primary.id)}`}
          className="ui-btn ui-btn--secondary ui-btn--md ui-btn--full"
        >
          <FilePenLine size={18} aria-hidden="true" />
          <span>{t('Đề nghị cập nhật')}</span>
        </Link>
      )}
    </>
  );
}

export function SpousePanel(props: SpousePanelProps) {
  const { family, asDialog, escapeDisabled, onClose } = props;
  const t = useT();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const primary = family.members[0];
  const title = spousePanelTitle(primary, t);
  const subtitle = [
    t('Đời {generation}', { generation: family.generation }),
    primary.isAnonymous ? null : family.branchName,
  ]
    .filter(Boolean)
    .join(', ');

  useEffect(() => {
    if (asDialog) return;
    closeRef.current?.focus();
  }, [asDialog, family.id]);

  useEffect(() => {
    if (asDialog || escapeDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [asDialog, escapeDisabled, onClose]);

  if (asDialog) {
    return (
      <Dialog isOpen onClose={onClose} title={title} mobile="card">
        <div className="tr-spouse-body">
          <p className="tr-spouse-sub">{subtitle}</p>
          <SpouseList {...props} />
        </div>
      </Dialog>
    );
  }

  return (
    <section className="tr-side-card tr-spouse-panel" aria-labelledby={titleId}>
      <header className="tr-spouse-header">
        <div>
          <h2 id={titleId} className="tr-side-title">
            {title}
          </h2>
          <p className="tr-spouse-sub">{subtitle}</p>
        </div>
        <button
          ref={closeRef}
          type="button"
          className="tr-spouse-close"
          aria-label={t('Đóng')}
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <SpouseList {...props} />
    </section>
  );
}
