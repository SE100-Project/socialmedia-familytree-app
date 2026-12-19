import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const POST_SCOPES = ['TOAN_HO', 'TRONG_CHI'] as const;
export type PostScopeDto = (typeof POST_SCOPES)[number];

export const REACTION_KINDS = ['LOVE', 'LIKE', 'CARE', 'JOY'] as const;
export type ReactionKindDto = (typeof REACTION_KINDS)[number];

export const POST_EMBED_TYPES = ['NORMAL', 'MEMORIAL', 'EVENT', 'FUNDRAISING', 'SHARE'] as const;
export type PostEmbedTypeDto = (typeof POST_EMBED_TYPES)[number];

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const MAX_POST_MEDIA_COUNT = 20;
export const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
/**
 * Giới hạn độ sâu lồng nhau của bình luận (0: bình luận gốc, 1: trả lời cấp 1, 2: trả lời cấp 2).
 */
export const MAX_COMMENT_DEPTH = 2;

export class CreatePostMediaItemDto {
  @ApiProperty({ description: 'Tên tệp ảnh gốc', example: 'hop-ho-2026-01.jpg' })
  @IsString({ message: 'fileName phải là chuỗi ký tự' })
  @MinLength(1, { message: 'fileName không được để trống' })
  @MaxLength(255, { message: 'fileName tối đa 255 ký tự' })
  fileName!: string;

  @ApiProperty({
    enum: ALLOWED_IMAGE_MIME_TYPES,
    description: 'Định dạng MIME ảnh hợp lệ',
    example: 'image/jpeg',
  })
  @IsIn(ALLOWED_IMAGE_MIME_TYPES, {
    message: 'mimeType chỉ hỗ trợ image/jpeg, image/png, image/webp hoặc image/gif',
  })
  mimeType!: AllowedImageMimeType;

  @ApiProperty({
    description: 'Dung lượng ảnh (bytes), tối đa 10MB',
    minimum: 1,
    maximum: MAX_IMAGE_SIZE_BYTES,
    example: 245760,
  })
  @Type(() => Number)
  @IsInt({ message: 'sizeBytes phải là số nguyên' })
  @Min(1, { message: 'sizeBytes phải lớn hơn 0' })
  @Max(MAX_IMAGE_SIZE_BYTES, { message: 'Dung lượng mỗi ảnh tối đa 10MB' })
  sizeBytes!: number;

  @ApiProperty({
    description: 'Khóa lưu trữ hoặc URL ảnh trả về từ StorageService (B1-13)',
    example: 'clans/clan-1/posts/2026/photo-1.jpg',
  })
  @IsString({ message: 'storageKey phải là chuỗi ký tự' })
  @MinLength(1, { message: 'storageKey không được để trống' })
  @MaxLength(512, { message: 'storageKey tối đa 512 ký tự' })
  storageKey!: string;

  @ApiPropertyOptional({
    description: 'Thứ tự hiển thị ảnh trong bài viết (mặc định theo thứ tự mảng)',
    minimum: 0,
    maximum: 1000,
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'sortOrder phải là số nguyên' })
  @Min(0, { message: 'sortOrder không được âm' })
  @Max(1000, { message: 'sortOrder tối đa 1000' })
  sortOrder?: number;

  @ApiPropertyOptional({
    description: 'Chú thích ảnh (tối đa 500 ký tự)',
    maxLength: 500,
    example: 'Con cháu chụp ảnh kỷ niệm trước từ đường',
  })
  @IsOptional()
  @IsString({ message: 'caption phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'Chú thích ảnh tối đa 500 ký tự' })
  caption?: string;

  @ApiPropertyOptional({
    description: 'URL ảnh thu nhỏ (thumbnail) từ StorageService (B1-13)',
    maxLength: 1024,
    example: '/api/storage/objects/clans/clan-1/posts/2026/photo-1-thumb.webp',
  })
  @IsOptional()
  @IsString({ message: 'thumbnailUrl phải là chuỗi ký tự' })
  @MaxLength(1024, { message: 'thumbnailUrl tối đa 1024 ký tự' })
  thumbnailUrl?: string;
}

export class CreatePostDto {
  @ApiProperty({ description: 'Nội dung bài viết (tối đa 5000 ký tự)' })
  @IsString({ message: 'Nội dung bài viết phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bài viết' })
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
    description: 'UUID chi phái khi scope = TRONG_CHI (mặc định chi của người đăng)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ default: 'CHUNG', description: 'Chuyên mục bài viết' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ApiPropertyOptional({
    type: [CreatePostMediaItemDto],
    maxItems: MAX_POST_MEDIA_COUNT,
    description: 'Danh sách ảnh đính kèm theo bài viết (tối đa 20 ảnh)',
  })
  @IsOptional()
  @IsArray({ message: 'media phải là danh sách ảnh' })
  @ArrayMaxSize(MAX_POST_MEDIA_COUNT, {
    message: `Mỗi bài viết chỉ đính kèm tối đa ${MAX_POST_MEDIA_COUNT} ảnh`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreatePostMediaItemDto)
  media?: CreatePostMediaItemDto[];

  @ApiPropertyOptional({
    enum: POST_EMBED_TYPES,
    default: 'NORMAL',
    description:
      'Loại nội dung nhúng của khung bài viết: NORMAL | MEMORIAL | EVENT | FUNDRAISING | SHARE',
  })
  @IsOptional()
  @IsIn(POST_EMBED_TYPES, {
    message: 'embedType chỉ chấp nhận NORMAL, MEMORIAL, EVENT, FUNDRAISING hoặc SHARE',
  })
  embedType?: PostEmbedTypeDto;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description:
      'Dữ liệu nhúng theo hợp đồng từng embedType: MEMORIAL{profileId,...}, EVENT{eventId,...}, FUNDRAISING{campaignId,...}, SHARE{sharedPostId|url,...}. Với NORMAL phải để trống/null.',
  })
  @IsOptional()
  @IsObject({ message: 'embedPayload phải là object JSON hợp lệ' })
  embedPayload?: Record<string, unknown> | null;
}

export class ListPostsQueryDto {
  @ApiPropertyOptional({ enum: ['ALL', 'TOAN_HO', 'TRONG_CHI'], default: 'ALL' })
  @IsOptional()
  @IsIn(['ALL', 'TOAN_HO', 'TRONG_CHI'])
  scope?: 'ALL' | PostScopeDto;

  @ApiPropertyOptional({ description: 'Lọc theo chuyên mục' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  category?: string;

  @ApiPropertyOptional({ description: 'Con trỏ phân trang (UUID bài viết cuối trang trước)' })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ListAlbumMediaQueryDto {
  @ApiPropertyOptional({
    enum: ['ALL', 'TOAN_HO', 'TRONG_CHI'],
    default: 'ALL',
    description: 'Lọc phạm vi album ảnh: ALL, TOAN_HO hoặc TRONG_CHI',
  })
  @IsOptional()
  @IsIn(['ALL', 'TOAN_HO', 'TRONG_CHI'])
  scope?: 'ALL' | PostScopeDto;

  @ApiPropertyOptional({
    description:
      'UUID chi phái cụ thể muốn xem album (chỉ hợp lệ khi người xem có quyền trên chi đó)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ description: 'Con trỏ phân trang (UUID ảnh cuối trang trước)' })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class CreateCommentDto {
  @ApiProperty({ description: 'Nội dung bình luận (tối đa 2000 ký tự)' })
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    description:
      'UUID bình luận cha khi trả lời bình luận lồng nhau (độ sâu tối đa 3 cấp: depth 0 -> 1 -> 2)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;
}

export class ListCommentsQueryDto {
  @ApiPropertyOptional({
    description:
      'UUID bình luận cha để lấy danh sách trả lời theo nhánh (bỏ trống để lấy bình luận gốc cấp 0)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;

  @ApiPropertyOptional({ description: 'Con trỏ phân trang (UUID bình luận cuối trang trước)' })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ListCommentRepliesQueryDto {
  @ApiPropertyOptional({
    description: 'Con trỏ phân trang (UUID bình luận trả lời cuối trang trước)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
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

export class CommentViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  postId!: string;

  @ApiPropertyOptional({ nullable: true })
  parentCommentId!: string | null;

  @ApiProperty({ minimum: 0, maximum: MAX_COMMENT_DEPTH })
  depth!: number;

  @ApiPropertyOptional({ nullable: true, description: 'null nếu bình luận đã ẩn/xóa mềm' })
  authorId!: string | null;

  @ApiProperty()
  authorName!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: ['PUBLISHED', 'HIDDEN', 'DELETED'] })
  status!: 'PUBLISHED' | 'HIDDEN' | 'DELETED';

  @ApiProperty({
    description: 'true nếu bình luận đã bị ẩn hoặc xóa mềm nhưng giữ chỗ cho nhánh con',
  })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Số lượng bình luận trả lời trực tiếp đang hiển thị trong nhánh' })
  replyCount!: number;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  createdAt!: string;
}

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: [CommentViewDto] })
  items!: CommentViewDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;
}

export class CommentReactionResultDto {
  @ApiProperty()
  postId!: string;

  @ApiProperty()
  commentId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  reactionCounts!: Record<string, number>;
}

export class DeleteCommentResultDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  postId!: string;

  @ApiProperty({ enum: ['DELETED'] })
  status!: 'DELETED';

  @ApiProperty({
    description:
      'true nếu bình luận vẫn còn bình luận trả lời nên được giữ khung ẩn danh trong cây',
  })
  preservedInTree!: boolean;
}

export class PostMediaItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  fileName!: string;

  @ApiProperty({ enum: ALLOWED_IMAGE_MIME_TYPES })
  mimeType!: string;

  @ApiProperty()
  sizeBytes!: number;

  @ApiProperty()
  storageKey!: string;

  @ApiProperty({ description: 'Đường dẫn ảnh kích thước gốc' })
  url!: string;

  @ApiProperty({ description: 'Đường dẫn ảnh thu nhỏ (thumbnail)' })
  thumbnailUrl!: string;

  @ApiProperty({ description: 'Thứ tự hiển thị trong bài viết' })
  sortOrder!: number;

  @ApiPropertyOptional({ nullable: true })
  caption!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class AlbumMediaItemDto extends PostMediaItemDto {
  @ApiProperty()
  postId!: string;

  @ApiProperty({ enum: POST_SCOPES })
  postScope!: PostScopeDto;

  @ApiPropertyOptional({ nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  branchName!: string | null;

  @ApiProperty()
  postCategory!: string;

  @ApiProperty()
  authorId!: string;

  @ApiProperty()
  authorName!: string;

  @ApiProperty()
  postCreatedAt!: string;
}

export class PaginatedAlbumMediaResponseDto {
  @ApiProperty({ type: [AlbumMediaItemDto] })
  items!: AlbumMediaItemDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;
}

export class PostViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  clanId!: string;

  @ApiPropertyOptional({ nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  branchName!: string | null;

  @ApiProperty({ enum: POST_SCOPES })
  scope!: PostScopeDto;

  @ApiProperty()
  category!: string;

  @ApiProperty()
  authorId!: string;

  @ApiProperty()
  authorName!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: POST_EMBED_TYPES, default: 'NORMAL' })
  embedType!: PostEmbedTypeDto;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, nullable: true })
  embedPayload!: Record<string, unknown> | null;

  @ApiProperty({ type: [PostMediaItemDto] })
  media!: PostMediaItemDto[];

  @ApiProperty({ type: [String], description: 'Danh sách URL ảnh rút gọn (tương thích ngược FE)' })
  images!: string[];

  @ApiProperty()
  pinned!: boolean;

  @ApiProperty()
  official!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  commentCount!: number;
}

export class PaginatedPostsResponseDto {
  @ApiProperty({ type: [PostViewDto] })
  items!: PostViewDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;
}
