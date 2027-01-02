import { WifiOff } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useT } from '../../lib/i18n';

function subscribeOnlineStatus(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getOnlineSnapshot(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

/**
 * Thanh thông báo trạng thái mất kết nối mạng toàn cục.
 * Chỉ hiển thị khi trình duyệt rơi vào trạng thái offline và tự ẩn ngay khi có mạng trở lại.
 */
export function OfflineBanner() {
  const isOnline = useSyncExternalStore(subscribeOnlineStatus, getOnlineSnapshot, () => true);
  const t = useT();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 90,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: '8px 16px',
        background: 'var(--warning-soft)',
        color: 'var(--warning)',
        borderBottom: '1px solid var(--border)',
        fontSize: '0.875rem',
        fontWeight: 500,
        textAlign: 'center',
      }}
    >
      <WifiOff size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
      <span>{t('Đang mất kết nối mạng. Một số thao tác sẽ khả dụng lại khi có Internet.')}</span>
    </div>
  );
}
