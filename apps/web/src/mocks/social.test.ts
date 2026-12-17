import { describe, expect, it } from 'vitest';
import {
  activeStories,
  allowedShareScopes,
  createInitialPosts,
  createInitialStories,
  DAY_MS,
  toggleBookmark,
  toggleReaction,
} from './social';

describe('family social mock helpers', () => {
  it('filters expired stories older than 24 hours', () => {
    const now = 10 * DAY_MS;
    const stories = [
      ...createInitialStories(now),
      {
        id: 'expired',
        authorName: 'Cũ',
        authorInitials: 'CU',
        createdAt: now - DAY_MS - 1000,
        caption: 'Hết hạn',
        image: '/family/hill.webp',
      },
    ];
    const visible = activeStories(stories, now);
    expect(visible.map((s) => s.id)).not.toContain('expired');
    expect(visible).toHaveLength(3);
  });

  it('toggles reactions and bookmarks for a viewer', () => {
    const [first] = createInitialPosts();
    const reacted = toggleReaction(first, 'viewer-1', 'CARE');
    expect(reacted.reactions['viewer-1']).toBe('CARE');
    const unReacted = toggleReaction(reacted, 'viewer-1', 'CARE');
    expect(unReacted.reactions['viewer-1']).toBeUndefined();

    const saved = toggleBookmark(first, 'viewer-1');
    expect(saved.savedBy).toContain('viewer-1');
    const unsaved = toggleBookmark(saved, 'viewer-1');
    expect(unsaved.savedBy).not.toContain('viewer-1');
  });

  it('never widens share scope beyond original post privacy', () => {
    expect(allowedShareScopes('CLAN')).toEqual(['CLAN', 'BRANCH', 'PRIVATE']);
    expect(allowedShareScopes('BRANCH')).toEqual(['BRANCH', 'PRIVATE']);
    expect(allowedShareScopes('PRIVATE')).toEqual(['PRIVATE']);
  });
});
