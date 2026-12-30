import { useCallback, useEffect, useState } from 'react';
import { useMe } from '../../lib/me';

function readSavedIds(storageKey: string): ReadonlySet<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id): id is string => typeof id === 'string'))
      : new Set();
  } catch {
    return new Set();
  }
}

export function useSavedPosts() {
  const { user } = useMe();
  const savedStorageKey = `gp_saved_posts_${user?.id ?? 'anon'}`;

  const [savedPostIds, setSavedPostIds] = useState<ReadonlySet<string>>(() =>
    readSavedIds(savedStorageKey),
  );

  useEffect(() => {
    setSavedPostIds(readSavedIds(savedStorageKey));
  }, [savedStorageKey]);

  const toggleSave = useCallback(
    (postId: string) => {
      setSavedPostIds((prev) => {
        const next = new Set(prev);
        if (next.has(postId)) next.delete(postId);
        else next.add(postId);
        try {
          localStorage.setItem(savedStorageKey, JSON.stringify([...next]));
        } catch {
          // Bỏ qua nếu trình duyệt chặn localStorage
        }
        return next;
      });
    },
    [savedStorageKey],
  );

  const isSaved = useCallback((postId: string) => savedPostIds.has(postId), [savedPostIds]);

  return {
    savedPostIds,
    savedCount: savedPostIds.size,
    isSaved,
    toggleSave,
  };
}
