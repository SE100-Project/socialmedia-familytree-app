export type PostScope = 'CLAN' | 'BRANCH' | 'PRIVATE';

export type ReactionKey = 'LOVE' | 'LIKE' | 'CARE' | 'JOY';

export const REACTION_LABELS: Record<ReactionKey, string> = {
  LOVE: 'Yêu thích',
  LIKE: 'Thích',
  CARE: 'Thương',
  JOY: 'Vui',
};

export interface FamilyStory {
  id: string;
  authorName: string;
  authorInitials: string;
  createdAt: number;
  caption: string;
  image: string;
}

export interface FamilyComment {
  id: string;
  authorName: string;
  authorRole: string;
  createdAt: number;
  content: string;
}

export interface FamilyPost {
  id: string;
  authorName: string;
  authorInitials: string;
  avatarTone?: 'default' | 'warm' | 'slate';
  authorRole: string;
  createdAt: number;
  scope: PostScope;
  content: string;
  images: string[];
  reactions: Record<string, ReactionKey>;
  comments: FamilyComment[];
  savedBy: string[];
  sharedFrom?: {
    postId: string;
    authorName: string;
    scope: PostScope;
    content: string;
    image?: string;
  };
}

export const DAY_MS = 86_400_000;

export function formatRelativeTime(createdAt: number, now = Date.now()): string {
  const diffMin = Math.floor((now - createdAt) / 60_000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)} giờ trước`;
  return new Date(createdAt).toLocaleDateString('vi-VN');
}
