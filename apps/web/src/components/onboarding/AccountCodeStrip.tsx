import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n';
import { Button, useToast } from '../ui';

export interface AccountCodeStripProps {
  accountCode: string;
}

export function AccountCodeStrip({ accountCode }: AccountCodeStripProps) {
  const t = useT();
  const toast = useToast();
  const [localCopied, setLocalCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  async function handleCopy() {
    if (!accountCode || accountCode === '—') return;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    try {
      await navigator.clipboard.writeText(accountCode);
      if (!mountedRef.current) return;
      setLocalCopied(true);
      toast.show('success', t('Đã sao chép mã tài khoản để chia sẻ với người thân.'));
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setLocalCopied(false);
      }, 2000);
    } catch {
      if (!mountedRef.current) return;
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
          {localCopied ? (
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
