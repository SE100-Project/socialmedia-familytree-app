import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  MAX_MENTIONS_PER_CONTENT,
  normalizePostCategoryInput,
  POST_CATEGORIES,
  POST_SCOPES,
  PostCategoryDto,
  PostScopeDto,
  SHARE_TARGET_TYPES,
  ShareTargetTypeDto,
} from './feed-constants';

export class SharePostBodyDto {
  @ApiPropertyOptional({
    description: 'Lời nhắn đi kèm khi chia sẻ (tối đa 5000 ký tự)',
    maxLength: 5000,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null) return value;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lời nhắn chia sẻ phải là chuỗi ký tự' })
  @MaxLength(5000, { message: 'Lời nhắn chia sẻ tối đa 5000 ký tự' })
  message?: string | null;

  @ApiPropertyOptional({
    enum: POST_SCOPES,
    default: 'TOAN_HO',
    description:
      'Phạm vi hiển thị của bài chia sẻ (TOAN_HO hoặc TRONG_CHI). Tuyệt đối không nới rộng phạm vi xem của nội dung gốc.',
  })
  @IsOptional()
  @IsIn(POST_SCOPES, { message: 'Phạm vi bài viết chỉ chấp nhận TOAN_HO hoặc TRONG_CHI' })
  scope?: PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'UUID chi phái khi scope = TRONG_CHI (bắt buộc trùng chi của đối tượng gốc nếu đối tượng gốc là nội bộ chi)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    description: 'Chuyên mục bài chia sẻ (tùy chọn)',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    type: [String],
    maxItems: MAX_MENTIONS_PER_CONTENT,
    description:
      'Danh sách UUID hồ sơ thành viên được nhắc tên (@thành viên) trong lời nhắn chia sẻ (chỉ nhắc người có quyền xem bài chia sẻ). Quy ước FE: chèn token `@[Họ Tên](profileId)` trong `message` để giữ nhắc tên khi tải lại và tự động che BR-13.',
  })
  @IsOptional()
  @IsArray({ message: 'mentionedProfileIds phải là một mảng UUID' })
  @ArrayMaxSize(MAX_MENTIONS_PER_CONTENT, {
    message: `Tối đa ${MAX_MENTIONS_PER_CONTENT} lượt nhắc tên mỗi bài viết`,
  })
  @IsUUID('all', {
    each: true,
    message: 'Mỗi phần tử trong mentionedProfileIds phải là UUID hợp lệ',
  })
  mentionedProfileIds?: string[];
}

export class ShareTargetDto extends SharePostBodyDto {
  @ApiProperty({
    enum: SHARE_TARGET_TYPES,
    description: 'Loại đối tượng chia sẻ vào bảng tin: POST | PROFILE | EVENT | FUNDRAISING',
  })
  @IsIn(SHARE_TARGET_TYPES, {
    message: 'targetType chỉ chấp nhận POST, PROFILE, EVENT hoặc FUNDRAISING',
  })
  targetType!: ShareTargetTypeDto;

  @ApiProperty({
    format: 'uuid',
    description: 'UUID của bài viết, hồ sơ, sự kiện hoặc đợt vận động quỹ cần chia sẻ',
  })
  @IsUUID('all', { message: 'targetId phải là UUID hợp lệ' })
  targetId!: string;
}
