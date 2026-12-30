import { FormEvent, useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, setToken } from '../../lib/api';
import { authApi } from '../../lib/auth-api';
import { formatAuthError, normalizePhone, validatePhone } from '../../lib/authValidation';

export type AuthErrorState =
  | { kind: 'credentials'; message: string }
  | { kind: 'rateLimit'; message: string }
  | { kind: 'locked' }
  | { kind: 'general'; message: string }
  | null;

export interface PendingGoogleState {
  idToken: string;
  email: string | null;
}

export function classifyAuthError(err: unknown, context: 'login' | 'register'): AuthErrorState {
  if (err instanceof ApiError) {
    if (err.status === 429) {
      return {
        kind: 'rateLimit',
        message: err.message && !/^Lỗi \d+$/.test(err.message)
          ? err.message
          : formatAuthError(err, context),
      };
    }
    if (err.status === 401 && /bị khóa/i.test(err.message)) {
      return { kind: 'locked' };
    }
    if (err.status === 401 && context === 'login') {
      return { kind: 'credentials', message: formatAuthError(err, 'login') };
    }
    if (err.status === 503) {
      return { kind: 'general', message: err.message };
    }
  }
  return { kind: 'general', message: formatAuthError(err, context) };
}

export function useGoogleSignIn(options?: {
  onStart?: () => void;
  context?: 'login' | 'register';
}) {
  const navigate = useNavigate();
  const context = options?.context ?? 'login';
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [pendingGoogle, setPendingGoogle] = useState<PendingGoogleState | null>(null);
  const [googlePhone, setGooglePhone] = useState('');
  const [googlePhoneError, setGooglePhoneError] = useState<string | undefined>();
  const [googleError, setGoogleError] = useState<AuthErrorState>(null);
  const googlePhoneRef = useRef<HTMLInputElement>(null);
  const onStartRef = useRef(options?.onStart);
  onStartRef.current = options?.onStart;

  const submitGoogleLogin = useCallback(
    async (idToken: string, phone?: string) => {
      onStartRef.current?.();
      setGoogleError(null);
      setGoogleSubmitting(true);
      try {
        const res = await authApi.googleLogin({ idToken, phone });
        if (res.needPhone) {
          setPendingGoogle({ idToken, email: res.email });
          setGooglePhone('');
          setGooglePhoneError(undefined);
          window.setTimeout(() => googlePhoneRef.current?.focus(), 0);
          return;
        }
        setToken(res.accessToken);
        navigate('/', { replace: true });
      } catch (err) {
        setGoogleError(classifyAuthError(err, context));
      } finally {
        setGoogleSubmitting(false);
      }
    },
    [navigate, context],
  );

  const onSubmitGooglePhone = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!pendingGoogle) return;
      const phoneErr = validatePhone(googlePhone) ?? undefined;
      if (phoneErr) {
        setGooglePhoneError(phoneErr);
        googlePhoneRef.current?.focus();
        return;
      }
      setGooglePhoneError(undefined);
      await submitGoogleLogin(pendingGoogle.idToken, normalizePhone(googlePhone));
    },
    [googlePhone, pendingGoogle, submitGoogleLogin],
  );

  const onChangeGooglePhone = useCallback((value: string) => {
    setGooglePhone(value);
    setGooglePhoneError(undefined);
    setGoogleError(null);
  }, []);

  const cancelGooglePhone = useCallback(() => {
    setPendingGoogle(null);
    setGooglePhone('');
    setGooglePhoneError(undefined);
    setGoogleError(null);
  }, []);

  const clearGoogleError = useCallback(() => {
    setGoogleError(null);
  }, []);

  return {
    googleSubmitting,
    pendingGoogle,
    googlePhone,
    googlePhoneError,
    googleError,
    googlePhoneRef,
    submitGoogleLogin,
    onSubmitGooglePhone,
    onChangeGooglePhone,
    cancelGooglePhone,
    clearGoogleError,
  };
}
