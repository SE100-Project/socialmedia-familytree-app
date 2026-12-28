import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { POST_SCOPES, PostScopeDto } from './feed-constants';

export class MentionCandidatesQueryDto {
  @ApiPropertyOptional({
    description: 'Từ khóa tìm theo họ tên thành viên để gợi ý @nhắc tên',
    maxLength: 100,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'q phải là chuỗi ký tự' })
  @MaxLength(100, { message: 'Từ khóa tìm kiếm tối đa 100 ký tự' })
  q?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID bài viết đang bình luận (nếu có sẽ tự động lấy phạm vi xem của bài viết đó)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'postId phải là UUID hợp lệ' })
  postId?: string;

  @ApiPropertyOptional({
    enum: POST_SCOPES,
    default: 'TOAN_HO',
    description: 'Phạm vi bài viết đang soạn (TOAN_HO hoặc TRONG_CHI) khi chưa có postId',
  })
  @IsOptional()
  @IsIn(POST_SCOPES, { message: 'Phạm vi chỉ chấp nhận TOAN_HO hoặc TRONG_CHI' })
  scope?: PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID chi phái khi scope = TRONG_CHI',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ default: 10, minimum: 1, maximum: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(20, { message: 'limit tối đa là 20' })
  limit?: number;
}

export class MentionCandidateDto {
  @ApiProperty({
    format: 'uuid',
    description: 'UUID hồ sơ thành viên (định danh duy nhất kể cả khi trùng tên)',
  })
  profileId!: string;

  @ApiProperty({ format: 'uuid', description: 'UUID tài khoản ACTIVE liên kết với hồ sơ' })
  accountId!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  fullName!: string;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 3 })
  generation!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Chi Trưởng' })
  branchName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  avatarUrl!: string | null;
}

export class ResolvedMentionDto {
  @ApiProperty({ format: 'uuid' })
  profileId!: string;

  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  fullName!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  generation!: number | null;
}
