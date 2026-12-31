import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useT } from '../../lib/i18n';
import type { TreeBranchSummary, TreeMember } from '../../lib/tree-api';
import { Button, Dialog } from '../ui';
import { branchToneOf } from './tree-model';
import { TreeMemberCard } from './TreeMemberNode';
import { TREE_SYMBOL_LIST, TreeSymbol } from './TreeSymbols';

export function getTreeGuideStorageKey(userId: string): string {
  return `gpso.tree-guide.${userId}`;
}

export function useIsMobileTreeViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    setIsMobile(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  return isMobile;
}

export function useTreeGuideAutoOpen(
  userId: string | undefined,
  hasTreeData: boolean,
  onAutoOpen: () => void,
) {
  const checkedRef = useRef(false);

  useEffect(() => {
    if (!userId || !hasTreeData || checkedRef.current) return;
    checkedRef.current = true;
    try {
      const key = getTreeGuideStorageKey(userId);
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(key, '1');
        onAutoOpen();
      }
    } catch {
      // localStorage lỗi thì không tự mở
    }
  }, [userId, hasTreeData, onAutoOpen]);
}

export interface TreeGuideDialogProps {
  isOpen: boolean;
  onClose: () => void;
  branches: readonly TreeBranchSummary[];
  isMobile: boolean;
}

const SAMPLE_ALIVE: TreeMember = {
  id: 'guide-sample-alive',
  displayName: 'Nguyễn Phúc Khải',
  status: 'ALIVE',
  isAnonymous: false,
  isSpouse: false,
  gender: 'MALE',
  generation: 2,
  branchId: 'guide-b1',
  branchName: null,
  birthYear: 1942,
  deathYear: null,
  deathCalendar: null,
  hasAccount: false,
};

const SAMPLE_DECEASED: TreeMember = {
  id: 'guide-sample-deceased',
  displayName: 'Nguyễn Phúc Thịnh',
  status: 'DECEASED',
  isAnonymous: false,
  isSpouse: false,
  gender: 'MALE',
  generation: 2,
  branchId: 'guide-b1',
  branchName: null,
  birthYear: 1938,
  deathYear: 2012,
  deathCalendar: 'SOLAR',
  hasAccount: false,
};

const SAMPLE_HUSBAND: TreeMember = {
  id: 'guide-sample-husband',
  displayName: 'Nguyễn Văn Sơn',
  status: 'ALIVE',
  isAnonymous: false,
  isSpouse: false,
  gender: 'MALE',
  generation: 3,
  branchId: 'guide-b1',
  branchName: null,
  birthYear: 1968,
  deathYear: null,
  deathCalendar: null,
  hasAccount: false,
};

const SAMPLE_WIFE: TreeMember = {
  id: 'guide-sample-wife',
  displayName: 'Lê Thanh Hà',
  status: 'ALIVE',
  isAnonymous: false,
  isSpouse: true,
  gender: 'FEMALE',
  generation: 3,
  branchId: 'guide-b1',
  branchName: null,
  birthYear: 1975,
  deathYear: null,
  deathCalendar: null,
  hasAccount: false,
};

function MobileGuideSheet({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const t = useT();
  const titleId = useId();
  const sheetRef = useRef<HTMLElement | null>(null);

  useFocusTrap({
    isOpen,
    containerRef: sheetRef,
    onEscape: onClose,
    lockScroll: true,
  });

  if (!isOpen) return null;

  const lifeItems = TREE_SYMBOL_LIST.filter((item) => item.group === 'life');
  const maritalItems = TREE_SYMBOL_LIST.filter((item) => item.group === 'marital');

  const content = (
    <div
      role="presentation"
      className="tr-guide-sheet-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="tr-guide-sheet"
      >
        <div>
          <h2 id={titleId} className="tr-guide-sheet-title">
            {t('Cách đọc cây gia phả')}
          </h2>
          <p className="tr-guide-sheet-sub">
            {t('Màu cho biết chi. Dấu nhỏ cho biết tình trạng.')}
          </p>
        </div>

        <ul className="tr-guide-sheet-list">
          {lifeItems.map((item) => (
            <li key={item.kind} className="tr-guide-sheet-item">
              <TreeSymbol kind={item.kind} size={28} />
              <span>{t(item.labelKey)}</span>
            </li>
          ))}
        </ul>

        <div className="tr-guide-sheet-divider" role="separator" />

        <ul className="tr-guide-sheet-list">
          {maritalItems.map((item) => (
            <li key={item.kind} className="tr-guide-sheet-item">
              <TreeSymbol kind={item.kind} size={28} />
              <span>{t(item.labelKey)}</span>
            </li>
          ))}
        </ul>

        <Button type="button" variant="primary" size="lg" fullWidth onClick={onClose}>
          {t('Bắt đầu xem cây')}
        </Button>
      </section>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}

export function TreeGuideDialog({ isOpen, onClose, branches, isMobile }: TreeGuideDialogProps) {
  const t = useT();
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (isOpen) {
      setStep(0);
    }
  }, [isOpen]);

  if (isMobile) {
    return <MobileGuideSheet isOpen={isOpen} onClose={onClose} />;
  }

  const shownBranches = branches.slice(0, 6);

  const footer = (
    <div className="tr-guide-footer">
      <div className="tr-guide-dots" aria-hidden="true">
        {[0, 1, 2].map((idx) => (
          <span key={idx} className={`tr-guide-dot${step === idx ? ' is-active' : ''}`} />
        ))}
      </div>
      <div className="tr-guide-footer-actions">
        {step < 2 ? (
          <>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('Bỏ qua')}
            </Button>
            <Button type="button" variant="primary" onClick={() => setStep((s) => s + 1)}>
              {t('Tiếp theo')}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant="ghost" onClick={() => setStep(0)}>
              {t('Xem lại từ đầu')}
            </Button>
            <Button type="button" variant="primary" onClick={onClose}>
              {t('Bắt đầu xem cây')}
            </Button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('Hướng dẫn đọc cây, bước {step} trên 3', { step: step + 1 })}
      size="md"
      mobile="card"
      className="tr-guide-dialog"
      footer={footer}
    >
      {step === 0 && (
        <div>
          <h3 className="tr-guide-heading">{t('Mỗi màu là một chi')}</h3>
          <p className="tr-guide-subtitle">
            {t('Nhìn màu để biết người đó thuộc nhánh nào. Mỗi hàng là một đời, cụ tổ ở trên cùng.')}
          </p>
          <ul className="tr-guide-branch-list">
            {shownBranches.map((branch) => {
              const tone = branchToneOf(branch.id, branches);
              return (
                <li key={branch.id} className="tr-guide-row">
                  <span
                    className={`tr-guide-swatch tr-tone-${tone}`}
                    aria-hidden="true"
                  />
                  <div className="tr-guide-row-copy">
                    <span className="tr-guide-row-title">{branch.name}</span>
                  </div>
                </li>
              );
            })}
            <li className="tr-guide-row">
              <span className="tr-guide-swatch tr-guide-swatch--self" aria-hidden="true" />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Ô màu vàng là bạn')}</span>
                <span className="tr-guide-row-desc">
                  {t('Bấm "Về chỗ tôi" để quay lại đây')}
                </span>
              </div>
            </li>
          </ul>
        </div>
      )}

      {step === 1 && (
        <div>
          <h3 className="tr-guide-heading">{t('Còn sống hay đã mất')}</h3>
          <p className="tr-guide-subtitle">{t('Xem dấu nhỏ ở góc ảnh của mỗi người.')}</p>
          <div className="tr-guide-sample" aria-hidden="true">
            <TreeMemberCard member={SAMPLE_ALIVE} branchTone={1} staticCard />
            <TreeMemberCard member={SAMPLE_DECEASED} branchTone={1} staticCard />
          </div>
          <ul className="tr-guide-symbol-list">
            <li className="tr-guide-row">
              <TreeSymbol kind="alive" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Chấm xanh')}</span>
                <span className="tr-guide-row-desc">{t('Người còn sống, thẻ nền trắng')}</span>
              </div>
            </li>
            <li className="tr-guide-row">
              <TreeSymbol kind="deceased" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Ngọn nến')}</span>
                <span className="tr-guide-row-desc">
                  {t('Người đã mất, thẻ nền xám, có năm mất')}
                </span>
              </div>
            </li>
          </ul>
        </div>
      )}

      {step === 2 && (
        <div>
          <h3 className="tr-guide-heading">{t('Đôi nhẫn cho biết hôn nhân')}</h3>
          <p className="tr-guide-subtitle">
            {t('Dấu nhẫn nằm giữa hai vợ chồng. Khi vợ chồng chưa hiện, dấu nằm cạnh ảnh.')}
          </p>
          <div className="tr-guide-couple-sample" aria-hidden="true">
            <TreeMemberCard member={SAMPLE_HUSBAND} branchTone={1} staticCard />
            <span className="tr-guide-couple-connector">
              <TreeSymbol kind="married" size={24} />
            </span>
            <TreeMemberCard member={SAMPLE_WIFE} branchTone={1} staticCard />
          </div>
          <ul className="tr-guide-symbol-list">
            <li className="tr-guide-row">
              <TreeSymbol kind="married" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Hai nhẫn lồng nhau')}</span>
                <span className="tr-guide-row-desc">{t('Đang kết hôn')}</span>
              </div>
            </li>
            <li className="tr-guide-row">
              <TreeSymbol kind="widowed" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Một nhẫn xám')}</span>
                <span className="tr-guide-row-desc">{t('Vợ hoặc chồng đã mất')}</span>
              </div>
            </li>
            <li className="tr-guide-row">
              <TreeSymbol kind="divorced" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Hai nhẫn tách rời')}</span>
                <span className="tr-guide-row-desc">
                  {t('Đã ly hôn. Con vẫn nối với cả cha và mẹ')}
                </span>
              </div>
            </li>
            <li className="tr-guide-row">
              <TreeSymbol kind="single" size={32} />
              <div className="tr-guide-row-copy">
                <span className="tr-guide-row-title">{t('Một nhẫn')}</span>
                <span className="tr-guide-row-desc">{t('Chưa kết hôn')}</span>
              </div>
            </li>
          </ul>
        </div>
      )}
    </Dialog>
  );
}
