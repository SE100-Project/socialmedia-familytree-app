import { AlertCircle, AlertTriangle, Check, Info, X, type LucideIcon } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useT } from '../../lib/i18n';
import './toast.css';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';
export type ToastMessage = { id: number; kind: ToastKind; message: string; duration: number };
type ToastContextValue = { show: (kind: ToastKind, message: string, duration?: number) => void };

const TOAST_ICONS: Record<ToastKind, LucideIcon> = {
  success: Check,
  error: AlertCircle,
  info: Info,
  warning: AlertTriangle,
};

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const dismiss = useCallback(
    (id: number) => setToasts((items) => items.filter((item) => item.id !== id)),
    [],
  );
  const show = useCallback((kind: ToastKind, message: string, duration = 3500) => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { id, kind, message, duration }]);
  }, []);
  const value = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div aria-live="polite" className="ui-toast-stack tst-stack">
        {toasts.map((toast) => (
          <Toast key={toast.id} toast={toast} onClose={() => dismiss(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ toast, onClose }: { toast: ToastMessage; onClose: () => void }) {
  const t = useT();

  useEffect(() => {
    const timer = window.setTimeout(onClose, toast.duration);
    return () => window.clearTimeout(timer);
  }, [onClose, toast.duration]);

  const Icon = TOAST_ICONS[toast.kind];

  return (
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      className={`ui-toast ui-toast--${toast.kind}`}
    >
      <span className="ui-toast-icon" aria-hidden="true">
        <Icon size={16} strokeWidth={2.2} />
      </span>
      <span className="ui-toast-message">{toast.message}</span>
      <button
        type="button"
        className="tst-close"
        aria-label={t('Đóng thông báo')}
        onClick={onClose}
      >
        <X size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}

export function useOptionalToast() {
  return useContext(ToastContext);
}
