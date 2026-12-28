import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, ValidateIf } from 'class-validator';
import { MAX_MODERATION_REASON_LENGTH, normalizeOptionalReason } from './feed-constants';

export class ModerateContentDto {
  @ApiPropertyOptional({
    description:
      'Lý do kiểm duyệt xóa mềm (bắt buộc khi Trưởng họ/Trưởng chi xóa nội dung của người khác theo ADR-0004; tùy chọn khi tác giả tự xóa)',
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
