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
export const ALLOWED_VOUCHER_DOCUMENT_MIMES = ['application/pdf'] as const;
export const ALLOWED_DOCUMENT_MIMES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'application/zip',
] as const;
export const ALLOWED_MEDIA_MIMES = [
  ...ALLOWED_IMAGE_MIMES,
  ...ALLOWED_VIDEO_MIMES,
  ...ALLOWED_DOCUMENT_MIMES,
] as const;

export type AllowedMediaMime = (typeof ALLOWED_MEDIA_MIMES)[number];
export const MEDIA_PURPOSES = [
  'AVATAR',
  'PORTRAIT',
  'POST_MEDIA',
  'VOUCHER',
  'CHAT_ATTACHMENT',
] as const;
export type MediaPurpose = (typeof MEDIA_PURPOSES)[number];

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB (chứng từ VOUCHER)
export const MAX_CHAT_DOCUMENT_BYTES = 25 * 1024 * 1024; // 25 MB (tệp tài liệu chat)
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

/**
 * Tên tệp do người dùng đặt: bỏ phần thư mục và các ký tự không nhìn thấy
 * (xuống dòng, đổi chiều chữ để giả đuôi tệp). Tên trên kho lưu trữ do máy chủ tự sinh.
 */
export function sanitizeFileName(name: string): string {
  return name
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .split(/[\\/]/)
    .pop()!
    .replace(/\s+/g, ' ')
    .trim();
}

export class PresignUploadDto {
  @ApiProperty({ example: 'chan-dung-ong-noi.jpg', description: 'Tên tệp gốc' })
  @Transform(({ value }) => (typeof value === 'string' ? sanitizeFileName(value) : value))
  @IsString({ message: 'Tên tệp phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng cung cấp tên tệp' })
  @MaxLength(200, { message: 'Tên tệp không vượt quá 200 ký tự' })
  fileName: string;

  @ApiProperty({
    enum: ALLOWED_MEDIA_MIMES,
    example: 'image/jpeg',
    description:
      'Định dạng MIME; application/pdf dùng cho VOUCHER hoặc CHAT_ATTACHMENT; DOCX/XLSX/PPTX/TXT/ZIP chỉ dùng với purpose CHAT_ATTACHMENT',
  })
  @IsIn(ALLOWED_MEDIA_MIMES, {
    message:
      'Định dạng tệp không được hỗ trợ (chỉ chấp nhận JPEG, PNG, WebP, MP4, WebM, PDF, DOCX, XLSX, PPTX, TXT, ZIP)',
  })
  mimeType: AllowedMediaMime;

  @ApiProperty({
    example: 512000,
    description:
      'Kích thước tệp tính theo byte (ảnh tối đa 5MB, PDF chứng từ tối đa 10MB, tệp chat tối đa 25MB, video tối đa 100MB)',
  })
  @IsInt({ message: 'Kích thước tệp phải là số nguyên' })
  @Min(1, { message: 'Kích thước tệp phải lớn hơn 0' })
  @Max(MAX_VIDEO_BYTES, { message: 'Kích thước tệp vượt quá giới hạn tối đa 100MB' })
  sizeBytes: number;

  @ApiPropertyOptional({
    enum: MEDIA_PURPOSES,
    default: 'POST_MEDIA',
    description: 'Mục đích sử dụng để tối ưu kích thước ảnh thu nhỏ (thumbnail)',
  })
  @IsOptional()
  @IsIn(MEDIA_PURPOSES, {
    message: 'purpose phải là AVATAR, PORTRAIT, POST_MEDIA, VOUCHER hoặc CHAT_ATTACHMENT',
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
    enum: MEDIA_PURPOSES,
    default: 'POST_MEDIA',
  })
  @IsOptional()
  @IsIn(MEDIA_PURPOSES)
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
