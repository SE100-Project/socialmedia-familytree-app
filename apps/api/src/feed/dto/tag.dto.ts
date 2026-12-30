import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PostTagStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { MAX_TAGS_PER_POST } from './feed-constants';

export const POST_TAG_RESPONSE_ACTIONS = ['APPROVE', 'REJECT'] as const;
export type PostTagResponseActionDto = (typeof POST_TAG_RESPONSE_ACTIONS)[number];

export class CreatePostTagsDto {
  @ApiProperty({
    type: [String],
    description: `Danh sách UUID hồ sơ thành viên cần gắn thẻ (1..${MAX_TAGS_PER_POST})`,
    example: ['55555555-5555-4555-8555-555555555555'],
  })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : item))
      : value,
  )
  @IsArray({ message: 'taggedProfileIds phải là mảng UUID hợp lệ' })
  @ArrayMinSize(1, { message: 'Vui lòng chọn ít nhất 1 thành viên để gắn thẻ' })
  @ArrayMaxSize(MAX_TAGS_PER_POST, {
    message: `Chỉ được gắn tối đa ${MAX_TAGS_PER_POST} thẻ mỗi lần`,
  })
  @ArrayUnique({ message: 'Danh sách thành viên gắn thẻ bị trùng lặp' })
  @IsUUID('all', { each: true, message: 'Mỗi phần tử trong taggedProfileIds phải là UUID hợp lệ' })
  taggedProfileIds!: string[];

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID ảnh đính kèm (Attachment.id) thuộc bài viết nếu gắn thẻ trực tiếp trên ảnh',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsUUID('all', { message: 'postMediaId phải là UUID hợp lệ' })
  postMediaId?: string;
}

export class RespondPostTagDto {
  @ApiProperty({
    enum: POST_TAG_RESPONSE_ACTIONS,
    description: 'APPROVE (xác nhận hiển thị thẻ) hoặc REJECT (từ chối và gỡ thẻ ngay)',
  })
  @IsIn(POST_TAG_RESPONSE_ACTIONS, { message: 'action chỉ chấp nhận APPROVE hoặc REJECT' })
  action!: PostTagResponseActionDto;
}

export class ListPendingTagsQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Con trỏ phân trang (ID thẻ cuối trang trước)',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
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

export class PostTagViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  postMediaId!: string | null;

  @ApiProperty({ format: 'uuid' })
  taggedProfileId!: string;

  @ApiProperty({ example: 'Nguyễn Văn B' })
  taggedProfileName!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  generation!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Ảnh đại diện đã lọc theo cài đặt riêng tư (B3-06)',
  })
  avatarUrl!: string | null;

  @ApiProperty({ format: 'uuid' })
  taggedById!: string;

  @ApiProperty({ enum: PostTagStatus })
  status!: PostTagStatus;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  respondedAt!: string | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  removedAt!: string | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class PendingPostTagItemDto extends PostTagViewDto {
  @ApiProperty({ description: 'Trích đoạn ngắn nội dung bài viết chứa thẻ' })
  postContentPreview!: string;

  @ApiProperty({ format: 'date-time' })
  postCreatedAt!: string;
}

export class PaginatedPendingTagsResponseDto {
  @ApiProperty({ type: () => [PendingPostTagItemDto] })
  items!: PendingPostTagItemDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class RemovePostTagResultDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ enum: [PostTagStatus.REMOVED], example: PostTagStatus.REMOVED })
  status!: typeof PostTagStatus.REMOVED;

  @ApiProperty({ format: 'date-time' })
  removedAt!: string;
}
