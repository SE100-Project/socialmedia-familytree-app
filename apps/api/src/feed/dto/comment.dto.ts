import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  MAX_COMMENT_DEPTH,
  MAX_MENTIONS_PER_CONTENT,
  MAX_MODERATION_REASON_LENGTH,
  normalizeOptionalReason,
  REACTION_KINDS,
  ReactionKindDto,
} from './feed-constants';
import { ResolvedMentionDto } from './mention.dto';
import { PostAuthorDto } from './post.dto';

export class CreateCommentDto {
  @ApiProperty({ description: 'Nội dung bình luận (tối đa 2000 ký tự)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: `UUID bình luận cha khi trả lời lồng nhau (tối đa ${MAX_COMMENT_DEPTH} cấp độ sâu)`,
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_MENTIONS_PER_CONTENT,
    description:
      'Danh sách UUID hồ sơ thành viên được nhắc tên (@thành viên) trong bình luận. Chỉ nhắc được người có quyền xem bài (B3-16). Quy ước FE: chèn token `@[Họ Tên](profileId)` trong `content` để giữ nhắc tên khi tải lại và tự động che BR-13.',
  })
  @IsOptional()
  @IsArray({ message: 'mentionedProfileIds phải là một mảng UUID' })
  @ArrayMaxSize(MAX_MENTIONS_PER_CONTENT, {
    message: `Tối đa ${MAX_MENTIONS_PER_CONTENT} lượt nhắc tên mỗi bình luận`,
  })
  @IsUUID('all', {
    each: true,
    message: 'Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ',
  })
  mentionedProfileIds?: string[];
}

export class UpdateCommentDto {
  @ApiPropertyOptional({
    description:
      'Nội dung bình luận mới (chỉ tác giả bình luận được sửa, tối đa 2000 ký tự — UC-24)',
    maxLength: 2000,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content?: string;

  @ApiPropertyOptional({
    enum: ContentStatus,
    description:
      'Trạng thái kiểm duyệt bình luận (HIDDEN để ẩn, PUBLISHED để khôi phục, DELETED để xóa mềm — UC-23/UC-24). Thao tác kiểm duyệt bởi Trưởng họ/Trưởng chi bắt buộc đi kèm reason.',
  })
  @IsOptional()
  @IsEnum(ContentStatus, {
    message: 'Trạng thái bình luận chỉ chấp nhận PUBLISHED, HIDDEN hoặc DELETED',
  })
  status?: ContentStatus;

  @ApiPropertyOptional({
    description:
      'Lý do kiểm duyệt (bắt buộc khi Trưởng họ/Trưởng chi ẩn, khôi phục hoặc xóa bình luận người khác — ADR-0004)',
    maxLength: MAX_MODERATION_REASON_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeOptionalReason(value))
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lý do kiểm duyệt phải là chuỗi ký tự' })
  @MaxLength(MAX_MODERATION_REASON_LENGTH, {
    message: `Lý do kiểm duyệt tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
  })
  reason?: string | null;
}

export class ListCommentRepliesQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Con trỏ phân trang (UUID bình luận cuối trang trước). Lưu ý: nếu bình luận tại vị trí cursor vừa bị xóa mềm và không còn trả lời con, trang tiếp theo có thể trả rỗng sớm.',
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

export class ListCommentsQueryDto extends ListCommentRepliesQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'UUID bình luận cha để lấy nhánh trả lời; bỏ trống để lấy danh sách bình luận gốc của bài viết',
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;
}

export class CommentViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'UUID bình luận cha (null nếu là bình luận gốc)',
  })
  parentCommentId!: string | null;

  @ApiProperty({ example: 0, description: `Độ sâu nhánh bình luận (0..${MAX_COMMENT_DEPTH})` })
  depth!: number;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.PUBLISHED })
  status!: ContentStatus;

  @ApiProperty({
    description:
      'true nếu bình luận đã bị xóa mềm/ẩn nhưng vẫn giữ khung nhánh cho các trả lời con',
  })
  isDeleted!: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'ID tài khoản người bình luận (null khi bình luận đã bị ẩn/xóa mềm)',
  })
  authorId!: string | null;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  authorName!: string;

  @ApiProperty({ type: () => PostAuthorDto })
  author!: PostAuthorDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'URL ảnh đại diện người bình luận (null khi ẩn danh hoặc bình luận đã xóa/ẩn)',
  })
  authorAvatarUrl?: string | null;

  @ApiProperty()
  content!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({
    description: 'Số lượng bình luận trả lời trực tiếp đang hiển thị dưới bình luận này',
  })
  replyCount!: number;

  @ApiProperty({ description: 'Tổng số lượt cảm xúc trên bình luận' })
  reactionCount!: number;

  @ApiProperty({
    description: 'Tổng hợp số lượt cảm xúc trên bình luận theo loại (LOVE, LIKE, CARE, JOY)',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiPropertyOptional({
    type: () => [ResolvedMentionDto],
    description: 'Danh sách thành viên được nhắc tên hợp lệ trong bình luận (B3-16)',
  })
  mentions?: ResolvedMentionDto[];
}

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: () => [CommentViewDto] })
  items!: CommentViewDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class DeleteCommentResultDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.DELETED })
  status!: ContentStatus;

  @ApiProperty({
    description:
      'true nếu bình luận vẫn còn các trả lời con đang hiển thị nên được giữ lại dạng khung ẩn nội dung',
  })
  preservedChildren!: boolean;

  @ApiProperty({ description: 'Số lượng bình luận trả lời con được giữ cấu trúc cây' })
  replyCount!: number;
}
