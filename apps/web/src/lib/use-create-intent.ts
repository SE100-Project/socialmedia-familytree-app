import { useEffect, useRef } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

export function useCreateIntent(options: {
  ready: boolean;
  allowed: boolean;
  onOpen: () => void;
}): void {
  const { ready, allowed, onOpen } = options;
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const handledKeyRef = useRef<string | null>(null);

  const hasCreateIntent = searchParams.get('new') === '1';

  useEffect(() => {
    if (!hasCreateIntent) {
      handledKeyRef.current = null;
      return;
    }
    if (!ready) return;

    const intentKey = `${location.key}:${location.search}`;
    if (handledKeyRef.current === intentKey) return;
    handledKeyRef.current = intentKey;

    if (allowed) {
      onOpenRef.current();
    }

    const next = new URLSearchParams(searchParams);
    next.delete('new');
    setSearchParams(next, { replace: true });
  }, [
    hasCreateIntent,
    ready,
    allowed,
    location.key,
    location.search,
    searchParams,
    setSearchParams,
  ]);
}
