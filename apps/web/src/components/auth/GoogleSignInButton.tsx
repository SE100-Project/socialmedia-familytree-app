import { useEffect, useRef, useState } from 'react';
import { isMockMode } from '../../lib/api';
import { useLanguage, useT } from '../../lib/i18n';
import {
  getThemePreference,
  resolveTheme,
  subscribeThemeChange,
  type ResolvedTheme,
} from '../../lib/theme';
import { Button } from '../ui';
import './auth.css';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              type?: 'standard' | 'icon';
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              locale?: string;
            },
          ) => void;
        };
      };
    };
  }
}

const GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
let gisScriptPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisScriptPromise = null;
          reject(new Error('Không tải được dịch vụ đăng nhập Google'));
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Không tải được dịch vụ đăng nhập Google'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => void;
  disabled?: boolean;
}

export function GoogleSignInButton({ onCredential, disabled = false }: GoogleSignInButtonProps) {
  const t = useT();
  const lang = useLanguage();
  const clientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
  const containerRef = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);
  onCredentialRef.current = onCredential;
  const [loadError, setLoadError] = useState(false);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getThemePreference()),
  );

  const mockMode = isMockMode();

  useEffect(() => {
    return subscribeThemeChange((_, resolved) => setResolvedTheme(resolved));
  }, []);

  useEffect(() => {
    if (!clientId || mockMode) return;
    let cancelled = false;

    loadGoogleIdentityScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) {
              onCredentialRef.current(response.credential);
            }
          },
          auto_select: false,
        });
        containerRef.current.innerHTML = '';
        const targetWidth = Math.min(Math.max(containerRef.current.clientWidth || 320, 220), 400);
        window.google.accounts.id.renderButton(containerRef.current, {
          type: 'standard',
          theme: resolvedTheme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width: targetWidth,
          locale: lang,
        });
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, mockMode, lang, resolvedTheme]);

  if (!clientId && !mockMode) {
    return null;
  }

  return (
    <div className="gx-google-wrap">
      <div role="separator" className="gx-divider">
        <span className="gx-divider-line" aria-hidden="true" />
        <span>{t('hoặc')}</span>
        <span className="gx-divider-line" aria-hidden="true" />
      </div>

      {mockMode && !clientId ? (
        <Button
          type="button"
          variant="secondary"
          size="lg"
          fullWidth
          disabled={disabled}
          onClick={() => onCredential('mock_google_id_token_demo_googleuser@gmail.com')}
        >
          {t('Tiếp tục với Google (mô phỏng)')}
        </Button>
      ) : loadError ? (
        <p className="gx-google-fallback">
          {t(
            'Không thể tải nút Đăng nhập bằng Google. Bạn vẫn có thể đăng nhập bằng số điện thoại hoặc email.',
          )}
        </p>
      ) : (
        <div
          ref={containerRef}
          className={`gx-google-slot${disabled ? ' is-disabled' : ''}`}
        />
      )}
    </div>
  );
}
