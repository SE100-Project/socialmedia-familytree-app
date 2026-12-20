import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const POST_SCOPES = ['TOAN_HO', 'TRONG_CHI'] as const;
export type PostScopeDto = (typeof POST_SCOPES)[number];

/**
 * 5 chuyên mục bài viết theo thiết kế UI-13 / UC-19:
 *   - BAO_HY: Báo hỷ
 *   - TIN_BUON: Tin buồn
 *   - KY_NIEM_GIA_DINH: Kỷ niệm gia đình
 *   - KHUYEN_HOC_THANH_TICH: Khuyến học–Thành tích
 *   - GOC_HOAI_NIEM: Góc hoài niệm
 */
export const POST_CATEGORIES = [
  'BAO_HY',
  'TIN_BUON',
  'KY_NIEM_GIA_DINH',
  'KHUYEN_HOC_THANH_TICH',
  'GOC_HOAI_NIEM',
] as const;
export type PostCategoryDto = (typeof POST_CATEGORIES)[number];

export const DEFAULT_POST_CATEGORY: PostCategoryDto = 'KY_NIEM_GIA_DINH';

export const POST_CATEGORY_LABELS: Record<PostCategoryDto, string> = {
  BAO_HY: 'Báo hỷ',
  TIN_BUON: 'Tin buồn',
  KY_NIEM_GIA_DINH: 'Kỷ niệm gia đình',
  KHUYEN_HOC_THANH_TICH: 'Khuyến học–Thành tích',
  GOC_HOAI_NIEM: 'Góc hoài niệm',
};

const CATEGORY_ALIAS_MAP: Record<string, PostCategoryDto> = {
  bao_hy: 'BAO_HY',
  'báo hỷ': 'BAO_HY',
  'báo hỉ': 'BAO_HY',
  tin_buon: 'TIN_BUON',
  'tin buồn': 'TIN_BUON',
  ky_niem_gia_dinh: 'KY_NIEM_GIA_DINH',
  'kỷ niệm gia đình': 'KY_NIEM_GIA_DINH',
  khuyen_hoc_thanh_tich: 'KHUYEN_HOC_THANH_TICH',
  'khuyến học-thành tích': 'KHUYEN_HOC_THANH_TICH',
  goc_hoai_niem: 'GOC_HOAI_NIEM',
  'góc hoài niệm': 'GOC_HOAI_NIEM',
};

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  THONG_BAO: 'Thông báo',
  CHUNG: POST_CATEGORY_LABELS.KY_NIEM_GIA_DINH,
};

export function normalizePostCategoryInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const nfc = trimmed.normalize('NFC');
  const key = nfc
    .replace(/\s+/g, ' ')
    .replace(/\s*[–—-]\s*/g, '-')
    .toLowerCase();
  if (key in CATEGORY_ALIAS_MAP) {
    return CATEGORY_ALIAS_MAP[key];
  }
  const upperCode = nfc.replace(/\s+/g, '_').toUpperCase();
  if ((POST_CATEGORIES as readonly string[]).includes(upperCode)) {
    return upperCode;
  }
  return nfc;
}

export function resolveCategoryLabel(category: string): string {
  const normalized = normalizePostCategoryInput(category);
  if (typeof normalized === 'string') {
    if (normalized in POST_CATEGORY_LABELS) {
      return POST_CATEGORY_LABELS[normalized as PostCategoryDto];
    }
    if (normalized in LEGACY_CATEGORY_LABELS) {
      return LEGACY_CATEGORY_LABELS[normalized];
    }
  }
  return LEGACY_CATEGORY_LABELS[category] ?? category;
}

export const REACTION_KINDS = ['LOVE', 'LIKE', 'CARE', 'JOY'] as const;
export type ReactionKindDto = (typeof REACTION_KINDS)[number];

export class CreatePostDto {
  @ApiProperty({
    description: 'Nội dung bài viết (bắt buộc, không rỗng sau trim, tối đa 5000 ký tự)',
    example: 'Chúc mừng cháu Nguyễn Văn Dũng đỗ đại học!',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bài viết phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Nội dung bài viết không được để trống' })
  @MaxLength(5000, { message: 'Nội dung bài viết tối đa 5000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    enum: POST_SCOPES,
    default: 'TOAN_HO',
    description: 'Phạm vi hiển thị: TOAN_HO hoặc TRONG_CHI',
  })
  @IsOptional()
  @IsIn(POST_SCOPES, { message: 'Phạm vi bài viết chỉ chấp nhận TOAN_HO hoặc TRONG_CHI' })
  scope?: PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID chi phái khi scope = TRONG_CHI (mặc định dùng chi của người đăng)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    default: DEFAULT_POST_CATEGORY,
    description:
      '5 chuyên mục bài viết: BAO_HY (Báo hỷ), TIN_BUON (Tin buồn), KY_NIEM_GIA_DINH (Kỷ niệm gia đình), KHUYEN_HOC_THANH_TICH (Khuyến học–Thành tích), GOC_HOAI_NIEM (Góc hoài niệm). Chấp nhận mã hoặc tên tiếng Việt.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;
}

export class ListPostsQueryDto {
  @ApiPropertyOptional({
    enum: ['ALL', 'TOAN_HO', 'TRONG_CHI'],
    default: 'ALL',
    description: 'Lọc phạm vi hiển thị (ALL, TOAN_HO, TRONG_CHI)',
  })
  @IsOptional()
  @IsIn(['ALL', 'TOAN_HO', 'TRONG_CHI'], {
    message: 'Phạm vi lọc chỉ chấp nhận ALL, TOAN_HO hoặc TRONG_CHI',
  })
  scope?: 'ALL' | PostScopeDto;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    description: 'Lọc theo một trong 5 chuyên mục bài viết',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục lọc không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Con trỏ phân trang (UUID bài viết cuối trang trước). Lưu ý: nếu bài viết tại cursor vừa bị ẩn/xóa hoặc đổi trạng thái ghim (pinned) trong lúc người dùng đang cuộn, trang kế tiếp có thể kết thúc sớm hoặc lệch vị trí.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class CreateCommentDto {
  @ApiProperty({ description: 'Nội dung bình luận (tối đa 2000 ký tự)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content!: string;
}

export class ListCommentsQueryDto {
  @ApiPropertyOptional({ description: 'Con trỏ phân trang (UUID bình luận cuối trang trước)' })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class PutReactionDto {
  @ApiPropertyOptional({
    enum: REACTION_KINDS,
    nullable: true,
    description: 'Loại cảm xúc (LOVE | LIKE | CARE | JOY), truyền null để gỡ cảm xúc',
  })
  @IsOptional()
  @IsIn(REACTION_KINDS, { message: 'Loại cảm xúc không hợp lệ (LOVE, LIKE, CARE, JOY)' })
  kind?: ReactionKindDto | null;
}

export class PostAuthorDto {
  @ApiProperty({ format: 'uuid', description: 'ID tài khoản tác giả' })
  id!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'ID hồ sơ phả hệ tác giả' })
  profileId!: string | null;

  @ApiProperty({ example: 'Nguyễn Văn An', description: 'Tên hiển thị đã lọc riêng tư/ẩn danh' })
  displayName!: string;

  @ApiProperty({ description: 'true nếu hồ sơ tác giả đã xóa mềm (REMOVED / Khuyết danh)' })
  isAnonymous!: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  generation!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'URL ảnh đại diện tài khoản (hoặc fallback ảnh chân dung)' })
  avatarUrl?: string | null;
}

export class PostViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  clanId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiProperty({ enum: POST_SCOPES })
  scope!: PostScopeDto;

  @ApiProperty({ example: 'KY_NIEM_GIA_DINH' })
  category!: string;

  @ApiProperty({ example: 'Kỷ niệm gia đình' })
  categoryLabel!: string;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.PUBLISHED })
  status!: ContentStatus;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  authorName!: string;

  @ApiProperty({ type: () => PostAuthorDto })
  author!: PostAuthorDto;

  @ApiProperty()
  content!: string;

  @ApiProperty()
  pinned!: boolean;

  @ApiProperty()
  official!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ description: 'Tổng số lượt cảm xúc' })
  reactionCount!: number;

  @ApiProperty({
    description: 'Tổng hợp số lượt cảm xúc theo loại (LOVE, LIKE, CARE, JOY)',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty({ description: 'Số lượng bình luận đang hiển thị (PUBLISHED)' })
  commentCount!: number;
}

export class PaginatedPostsResponseDto {
  @ApiProperty({ type: () => [PostViewDto] })
  items!: PostViewDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class CommentViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  authorName!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  authorAvatarUrl?: string | null;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: ['PUBLISHED', 'HIDDEN', 'DELETED'] })
  status!: 'PUBLISHED' | 'HIDDEN' | 'DELETED';

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: () => [CommentViewDto] })
  items!: CommentViewDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class ReactionResultDto {
  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;
}
