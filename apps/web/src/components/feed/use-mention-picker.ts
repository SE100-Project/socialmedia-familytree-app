import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  feedApi,
  type FeedMentionCandidate,
  type FeedPostScope,
} from '../../lib/feed-api';

const MENTION_TOKEN_RE = /@\[[^\]]+\]\(([0-9a-fA-F-]{36})\)/g;

/** Trích xuất danh sách UUID duy nhất từ các token `@[Họ Tên](profileId)` còn tồn tại trong văn bản. */
export function extractMentionedProfileIds(text: string): string[] {
  const ids = new Set<string>();
  MENTION_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION_TOKEN_RE.exec(text)) !== null) {
    ids.add(match[1]);
  }
  return Array.from(ids);
}

function detectActiveMentionQuery(
  text: string,
  cursorPos: number,
): { start: number; end: number; query: string } | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safeCursor);
  const match = /(?:^|\s)@((?:[^\s@\[\]\n][^@\[\]\n]{0,39})?)$/.exec(before);
  if (!match) return null;
  const query = match[1];
  const start = safeCursor - query.length - 1;
  return { start, end: safeCursor, query };
}

export interface UseMentionPickerOptions {
  value: string;
  onChange: (nextValue: string) => void;
  postId?: string;
  scope?: FeedPostScope;
  branchId?: string | null;
  enabled?: boolean;
}

export function useMentionPicker({
  value,
  onChange,
  postId,
  scope,
  branchId,
  enabled = true,
}: UseMentionPickerOptions) {
  const [activeRange, setActiveRange] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (!activeRange) {
      setDebouncedQuery('');
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(activeRange.query);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activeRange]);

  const candidatesQuery = useQuery({
    queryKey: ['feed', 'mention-candidates', postId ?? '', scope ?? '', branchId ?? '', debouncedQuery],
    queryFn: () =>
      feedApi.listMentionCandidates({
        q: debouncedQuery || undefined,
        postId,
        scope,
        branchId: branchId ?? undefined,
        limit: 8,
      }),
    enabled: Boolean(enabled && activeRange),
    staleTime: 30_000,
  });

  const candidates = activeRange ? (candidatesQuery.data ?? []) : [];
  const isSynced = Boolean(
    activeRange && debouncedQuery === activeRange.query && !candidatesQuery.isFetching,
  );
  const isOpen = Boolean(enabled && activeRange && (candidates.length > 0 || candidatesQuery.isFetching));

  useEffect(() => {
    setActiveIndex(0);
  }, [candidates.length, debouncedQuery]);

  const handleCursorChange = useCallback(
    (nextText: string, cursorPos: number | null) => {
      if (!enabled || cursorPos == null) {
        setActiveRange(null);
        return;
      }
      setActiveRange(detectActiveMentionQuery(nextText, cursorPos));
    },
    [enabled],
  );

  const selectCandidate = useCallback(
    (candidate: FeedMentionCandidate) => {
      if (!activeRange) return;
      const token = `@[${candidate.fullName}](${candidate.profileId}) `;
      const next = `${value.slice(0, activeRange.start)}${token}${value.slice(activeRange.end)}`;
      onChange(next);
      setActiveRange(null);
      setActiveIndex(0);
    },
    [activeRange, onChange, value],
  );

  const close = useCallback(() => {
    setActiveRange(null);
    setActiveIndex(0);
  }, []);

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (candidates.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % candidates.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + candidates.length) % candidates.length);
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (!isSynced) return;
        e.preventDefault();
        selectCandidate(candidates[activeIndex] ?? candidates[0]);
      }
    },
    [isOpen, isSynced, candidates, activeIndex, close, selectCandidate],
  );

  return {
    isOpen,
    candidates,
    activeIndex,
    setActiveIndex,
    isLoading: !isSynced || candidatesQuery.isLoading,
    handleCursorChange,
    handleKeyDown,
    selectCandidate,
    close,
  };
}
