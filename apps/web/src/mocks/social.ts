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

const SCOPE_RANK: Record<PostScope, number> = {
  PRIVATE: 0,
  BRANCH: 1,
  CLAN: 2,
};

/** Sharing a post must never widen visibility beyond the original post scope. */
export function allowedShareScopes(originalScope: PostScope): PostScope[] {
  const maxRank = SCOPE_RANK[originalScope];
  return (['CLAN', 'BRANCH', 'PRIVATE'] as PostScope[]).filter(
    (scope) => SCOPE_RANK[scope] <= maxRank,
  );
}

export function activeStories(stories: FamilyStory[], now: number): FamilyStory[] {
  return stories.filter((item) => now < item.createdAt + DAY_MS);
}

export function toggleReaction(
  post: FamilyPost,
  viewerId: string,
  reaction: ReactionKey,
): FamilyPost {
  const next = { ...post.reactions };
  if (next[viewerId] === reaction) {
    delete next[viewerId];
  } else {
    next[viewerId] = reaction;
  }
  return { ...post, reactions: next };
}

export function toggleBookmark(post: FamilyPost, viewerId: string): FamilyPost {
  const exists = post.savedBy.includes(viewerId);
  return {
    ...post,
    savedBy: exists
      ? post.savedBy.filter((id) => id !== viewerId)
      : [...post.savedBy, viewerId],
  };
}

export function formatRelativeTime(createdAt: number, now = Date.now()): string {
  const diffMin = Math.floor((now - createdAt) / 60_000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)} giờ trước`;
  return new Date(createdAt).toLocaleDateString('vi-VN');
}

export function createInitialStories(now = Date.now()): FamilyStory[] {
  return [
    {
      id: 'story-friends',
      authorName: 'Nguyễn Thảo Vy',
      authorInitials: 'TV',
      createdAt: now - 18 * 60_000,
      caption: 'Cuối tuần sum họp cùng anh chị em',
      image: '/family/friends.webp',
    },
    {
      id: 'story-hill',
      authorName: 'Chú Hùng · Chi Trưởng',
      authorInitials: 'CH',
      createdAt: now - 65 * 60_000,
      caption: 'Đón bình minh trên đồi quê nhà',
      image: '/family/hill.webp',
    },
    {
      id: 'story-coast',
      authorName: 'Trưởng họ Nguyễn',
      authorInitials: 'TH',
      createdAt: now - 150 * 60_000,
      caption: 'Chiều gió biển chuyến đi cả nhà',
      image: '/family/coast.webp',
    },
  ];
}

export function createInitialPosts(now = Date.now()): FamilyPost[] {
  return [
    {
      id: 'sample-bay',
      authorName: 'Ban Quản trị Dòng họ',
      authorInitials: 'BQ',
      avatarTone: 'default',
      authorRole: 'Trưởng họ',
      createdAt: now - 35 * 60_000,
      scope: 'CLAN',
      content:
        'Cả nhà còn nhớ chuyến đi Hạ Long mùa hè vừa rồi không? Bố tìm lại được tấm ảnh chụp từ trên cao, gửi lên bảng tin gia đình để mọi người cùng lưu giữ kỷ niệm nhé!',
      images: ['/family/bay.webp'],
      reactions: { 'acc-truong-chi': 'LOVE', 'acc-thanh-vien': 'JOY' },
      comments: [
        {
          id: 'c-1',
          authorName: 'Nguyễn Minh Quân',
          authorRole: 'Thành viên Đời 4',
          createdAt: now - 20 * 60_000,
          content: 'Nhớ hôm cả nhà dậy từ 5 giờ sáng để lên thuyền, ảnh đẹp quá bác ơi!',
        },
      ],
      savedBy: [],
    },
    {
      id: 'sample-camp',
      authorName: 'Đại diện Chi Trưởng',
      authorInitials: 'CT',
      avatarTone: 'warm',
      authorRole: 'Trưởng chi',
      createdAt: now - 190 * 60_000,
      scope: 'BRANCH',
      content:
        'Lần đầu mấy anh em Chi Trưởng tự dựng lều dã ngoại. Nhắc lịch họp mặt cuối năm tại nhà thờ họ để các gia đình chuẩn bị chụp ảnh lưu niệm theo từng thế hệ.',
      images: ['/family/camp.webp'],
      reactions: { 'acc-truong-ho': 'LIKE', 'acc-thanh-vien': 'LOVE' },
      comments: [],
      savedBy: [],
    },
    {
      id: 'sample-note',
      authorName: 'Ghi chú cá nhân',
      authorInitials: 'GC',
      avatarTone: 'slate',
      authorRole: 'Chỉ mình tôi',
      createdAt: now - 2 * DAY_MS,
      scope: 'PRIVATE',
      content:
        'Ghi nhớ: Hỏi lại ông nội năm sinh chính xác và quê quán của cụ bà bên ngoại để đối chiếu trước khi gửi đề nghị chỉnh sửa hồ sơ phả hệ.',
      images: [],
      reactions: {},
      comments: [],
      savedBy: [],
    },
  ];
}
