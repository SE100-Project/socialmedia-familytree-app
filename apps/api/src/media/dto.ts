import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ALLOWED_VIDEO_MIMES = ['video/mp4', 'video/webm'] as const;
export const ALLOWED_MEDIA_MIMES = [...ALLOWED_IMAGE_MIMES, ...ALLOWED_VIDEO_MIMES] as const;

export type AllowedMediaMime = (typeof ALLOWED_MEDIA_MIMES)[number];
export type MediaPurpose = 'AVATAR' | 'PORTRAIT' | 'POST_MEDIA';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

export class PresignUploadDto {
  @ApiProperty({ example: 'chan-dung-ong-noi.jpg', description: 'Tên tệp gốc' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Tên tệp phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng cung cấp tên tệp' })
  @MaxLength(200, { message: 'Tên tệp không vượt quá 200 ký tự' })
  fileName: string;

  @ApiProperty({
    enum: ALLOWED_MEDIA_MIMES,
    example: 'image/jpeg',
    description: 'Định dạng MIME của ảnh hoặc video',
  })
  @IsIn(ALLOWED_MEDIA_MIMES, {
    message: 'Định dạng tệp không được hỗ trợ (chỉ chấp nhận JPEG, PNG, WebP, MP4, WebM)',
  })
  mimeType: AllowedMediaMime;

  @ApiProperty({
    example: 512000,
    description: 'Kích thước tệp tính theo byte (ảnh tối đa 5MB, video tối đa 100MB)',
  })
  @IsInt({ message: 'Kích thước tệp phải là số nguyên' })
  @Min(1, { message: 'Kích thước tệp phải lớn hơn 0' })
  @Max(MAX_VIDEO_BYTES, { message: 'Kích thước tệp vượt quá giới hạn tối đa 100MB' })
  sizeBytes: number;

  @ApiPropertyOptional({
    enum: ['AVATAR', 'PORTRAIT', 'POST_MEDIA'],
    default: 'POST_MEDIA',
    description: 'Mục đích sử dụng để tối ưu kích thước ảnh thu nhỏ (thumbnail)',
  })
  @IsOptional()
  @IsIn(['AVATAR', 'PORTRAIT', 'POST_MEDIA'], {
    message: 'purpose phải là AVATAR, PORTRAIT hoặc POST_MEDIA',
  })
  purpose?: MediaPurpose;
}

export class CompleteUploadDto {
  @ApiPropertyOptional({ example: 1280, description: 'Chiều rộng (px) nếu client đã đo trước' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16384)
  width?: number;

  @ApiPropertyOptional({ example: 720, description: 'Chiều cao (px) nếu client đã đo trước' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(16384)
  height?: number;

  @ApiPropertyOptional({ example: 45, description: 'Thời lượng video (giây)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  durationSec?: number;

  @ApiPropertyOptional({
    enum: ['AVATAR', 'PORTRAIT', 'POST_MEDIA'],
    default: 'POST_MEDIA',
  })
  @IsOptional()
  @IsIn(['AVATAR', 'PORTRAIT', 'POST_MEDIA'])
  purpose?: MediaPurpose;
}

export class GetMediaUrlQueryDto {
  @ApiPropertyOptional({
    enum: ['original', 'thumb'],
    default: 'original',
    description: 'original (tệp gốc) hoặc thumb (ảnh thu nhỏ WebP nếu có)',
  })
  @IsOptional()
  @IsIn(['original', 'thumb'], { message: 'variant phải là original hoặc thumb' })
  variant?: 'original' | 'thumb';
}
