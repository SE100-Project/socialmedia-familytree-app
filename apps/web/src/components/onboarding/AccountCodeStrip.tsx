import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { Button, useToast } from '../ui';

export interface AccountCodeStripProps {
  accountCode: string;
  copied?: boolean;
  onCopy?: () => void;
}

export function AccountCodeStrip({ accountCode, copied, onCopy }: AccountCodeStripProps) {
  const t = useT();
  const toast = useToast();
  const [localCopied, setLocalCopied] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const isCopied = copied ?? localCopied;

  async function handleCopy() {
    if (onCopy) {
      onCopy();
      return;
    }
    if (!accountCode || accountCode === '—') return;
    try {
      await navigator.clipboard.writeText(accountCode);
      setLocalCopied(true);
      toast.show('success', t('Đã sao chép mã tài khoản để chia sẻ với người thân.'));
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setLocalCopied(false);
        resetTimerRef.current = null;
      }, 2000);
    } catch {
      toast.show('info', t('Mã tài khoản của bạn: {code}', { code: accountCode }));
    }
  }

  return (
    <section className="ob-code-strip" aria-label={t('Mã tài khoản của bạn')}>
      <div className="ob-code-strip-main">
        <span className="ob-code-strip-label">{t('Mã tài khoản của bạn')}</span>
        <strong className="ob-code-strip-value">{accountCode}</strong>
      </div>

      <div className="ob-code-strip-right">
        <p className="ob-code-strip-hint">
          {t('Đọc mã này cho Trưởng chi để được mời trực tiếp.')}
        </p>
        <Button type="button" size="sm" variant="secondary" onClick={() => void handleCopy()}>
          {isCopied ? (
            <>
              <Check size={15} aria-hidden="true" />
              {t('Đã sao chép')}
            </>
          ) : (
            <>
              <Copy size={15} aria-hidden="true" />
              {t('Sao chép')}
            </>
          )}
        </Button>
      </div>
    </section>
  );
}
