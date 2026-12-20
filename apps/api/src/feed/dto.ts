import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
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

export const REACTION_KINDS = ['LOVE', 'LIKE', 'CARE', 'JOY'] as const;
export type ReactionKindDto = (typeof REACTION_KINDS)[number];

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

export class CommentViewDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  postId!: string;

  @ApiProperty()
  authorId!: string;

  @ApiProperty()
  authorName!: string;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: ['PUBLISHED', 'HIDDEN', 'DELETED'] })
  status!: 'PUBLISHED' | 'HIDDEN' | 'DELETED';

  @ApiProperty()
  createdAt!: string;
}

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: [CommentViewDto] })
  items!: CommentViewDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor!: string | null;
}

export class ReactionResultDto {
  @ApiProperty()
  postId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  reactionCounts!: Record<string, number>;
}
