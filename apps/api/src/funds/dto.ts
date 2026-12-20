import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { ALLOWED_VOUCHER_MIMES, MAX_VOUCHER_SIZE_BYTES } from './fund-ledger.contract';

const trimString = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Giới hạn tối đa 1 triệu tỷ VND (khớp an toàn `Decimal(18, 0)` và `Number.MAX_SAFE_INTEGER`).
 */
export const MAX_TRANSACTION_AMOUNT_VND = 1_000_000_000_000_000;

/**
 * Thông tin chứng từ đính kèm khoản chi hoặc bút toán điều chỉnh (UC-32).
 * Hỗ trợ 2 cách khai báo:
 * 1. Truyền `mediaId` của `MediaAsset` đã tải hoàn tất qua `MediaService` (B1-13) — khuyến nghị.
 * 2. Hoặc truyền trực tiếp metadata tệp chứng từ (`fileName`, `fileType`, `storageUrl`, `fileSize?`).
 */
export class VoucherInputDto {
  @ApiPropertyOptional({
    example: '33333333-3333-4333-8333-333333333333',
    description: 'ID tệp MediaAsset đã upload hoàn tất qua /api/media (ưu tiên dùng khi có)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'mediaId phải là UUID hợp lệ' })
  mediaId?: string;

  @ApiPropertyOptional({
    example: 'hoa-don-gio-to-2026.jpg',
    description: 'Tên tệp chứng từ (bắt buộc nếu không dùng mediaId)',
  })
  @ValidateIf((o: VoucherInputDto) => !o.mediaId)
  @trimString()
  @IsString({ message: 'Tên tệp chứng từ phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên tệp chứng từ hoặc truyền mediaId' })
  @MaxLength(255, { message: 'Tên tệp chứng từ không được vượt quá 255 ký tự' })
  fileName?: string;

  @ApiPropertyOptional({
    enum: ALLOWED_VOUCHER_MIMES,
    example: 'image/jpeg',
    description: 'Định dạng MIME chứng từ (JPEG, PNG, WebP, PDF; bắt buộc nếu không dùng mediaId)',
  })
  @ValidateIf((o: VoucherInputDto) => !o.mediaId)
  @IsIn(ALLOWED_VOUCHER_MIMES, {
    message: 'Định dạng chứng từ chỉ chấp nhận JPEG, PNG, WebP hoặc PDF',
  })
  fileType?: string;

  @ApiPropertyOptional({
    example: 245760,
    description: 'Kích thước tệp chứng từ theo byte (tối đa 10MB)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Kích thước tệp chứng từ phải là số nguyên' })
  @Min(1, { message: 'Kích thước tệp chứng từ phải lớn hơn 0' })
  @Max(MAX_VOUCHER_SIZE_BYTES, { message: 'Kích thước tệp chứng từ không được vượt quá 10MB' })
  fileSize?: number;

  @ApiPropertyOptional({
    example: 'clans/11111111/vouchers/hoa-don-gio-to-2026.jpg',
    description: 'Khóa lưu trữ hoặc URL lưu trữ chứng từ (bắt buộc nếu không dùng mediaId)',
  })
  @ValidateIf((o: VoucherInputDto) => !o.mediaId)
  @trimString()
  @IsString({ message: 'Đường dẫn lưu trữ chứng từ phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng cung cấp đường dẫn lưu trữ chứng từ hoặc truyền mediaId' })
  @MaxLength(1000, { message: 'Đường dẫn lưu trữ chứng từ không được vượt quá 1000 ký tự' })
  storageUrl?: string;
}

export class CreateExpenseDto {
  @ApiProperty({
    example: 2500000,
    description: 'Số tiền chi (VND, số nguyên dương > 0 và không vượt số dư khả dụng của quỹ)',
  })
  @Type(() => Number)
  @IsInt({ message: 'Số tiền chi phải là số nguyên (VND)' })
  @Min(1, { message: 'Số tiền chi phải lớn hơn 0' })
  @Max(MAX_TRANSACTION_AMOUNT_VND, { message: 'Số tiền chi vượt quá giới hạn cho phép' })
  amount: number;

  @ApiProperty({
    example: '2026-10-15T09:30:00.000Z',
    description: 'Thời điểm phát sinh khoản chi (ISO 8601, không lớn hơn ngày hiện tại giờ Việt Nam)',
  })
  @IsISO8601({}, { message: 'Thời điểm phát sinh (occurredAt) phải đúng định dạng ISO 8601' })
  occurredAt: string;

  @ApiProperty({
    example: 'Chi mua lễ vật và tổ chức lễ Giỗ Tổ năm 2026',
    description: 'Nội dung / mục đích khoản chi (bắt buộc, tối đa 500 ký tự)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Nội dung khoản chi không được để trống' })
  @MaxLength(500, { message: 'Nội dung khoản chi không được vượt quá 500 ký tự' })
  description: string;

  @ApiProperty({
    type: [VoucherInputDto],
    description: 'Danh sách hóa đơn / chứng từ bắt buộc đi kèm khoản chi (tối thiểu 1, tối đa 10 tệp)',
  })
  @IsArray({ message: 'Danh sách chứng từ phải là một mảng' })
  @ArrayMinSize(1, { message: 'Khoản chi bắt buộc phải đính kèm ít nhất 1 chứng từ (UI-17 / UC-32)' })
  @ArrayMaxSize(10, { message: 'Mỗi khoản chi chỉ được đính kèm tối đa 10 chứng từ' })
  @ValidateNested({ each: true })
  @Type(() => VoucherInputDto)
  vouchers: VoucherInputDto[];

  @ApiPropertyOptional({
    example: 'exp-2026-10-15-001',
    description:
      'Khóa chống trừ tiền hai lần khi retry (có thể truyền qua header Idempotency-Key hoặc trường này)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(IDEMPOTENCY_KEY_PATTERN, {
    message: 'idempotencyKey chỉ gồm chữ cái, số và ký tự . _ : - (tối đa 128 ký tự)',
  })
  idempotencyKey?: string;
}

export class ReverseTransactionDto {
  @ApiProperty({
    example: 'Nhập nhầm số tiền hóa đơn, cần đảo giao dịch để ghi nhận lại chính xác',
    description: 'Lý do đảo giao dịch (bắt buộc ghi vào AuditLog và mô tả bút toán đảo)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do đảo giao dịch' })
  @MaxLength(500, { message: 'Lý do đảo giao dịch không được vượt quá 500 ký tự' })
  reason: string;

  @ApiPropertyOptional({
    example: '2026-10-16T10:00:00.000Z',
    description: 'Thời điểm ghi nhận bút toán đảo (mặc định thời điểm hiện tại)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'Thời điểm bút toán đảo (occurredAt) phải đúng định dạng ISO 8601' })
  occurredAt?: string;

  @ApiPropertyOptional({
    type: [VoucherInputDto],
    description: 'Chứng từ giải trình bổ sung cho bút toán đảo (tùy chọn, tối đa 10 tệp)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'Tối đa 10 chứng từ cho mỗi bút toán đảo' })
  @ValidateNested({ each: true })
  @Type(() => VoucherInputDto)
  vouchers?: VoucherInputDto[];

  @ApiPropertyOptional({
    example: 'rev-tx-001',
    description: 'Khóa chống đảo trùng khi retry (ưu tiên header Idempotency-Key nếu có)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(IDEMPOTENCY_KEY_PATTERN, {
    message: 'idempotencyKey chỉ gồm chữ cái, số và ký tự . _ : - (tối đa 128 ký tự)',
  })
  idempotencyKey?: string;
}

export class AdjustTransactionDto {
  @ApiProperty({
    example: 2200000,
    description: 'Số tiền mới sau khi điều chỉnh (VND, số nguyên dương > 0)',
  })
  @Type(() => Number)
  @IsInt({ message: 'Số tiền điều chỉnh phải là số nguyên (VND)' })
  @Min(1, { message: 'Số tiền điều chỉnh phải lớn hơn 0' })
  @Max(MAX_TRANSACTION_AMOUNT_VND, { message: 'Số tiền điều chỉnh vượt quá giới hạn cho phép' })
  amount: number;

  @ApiProperty({
    example: 'Điều chỉnh số tiền hóa đơn lễ Giỗ Tổ theo chứng từ đối soát lại',
    description: 'Lý do điều chỉnh giao dịch (bắt buộc lưu AuditLog)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do điều chỉnh giao dịch' })
  @MaxLength(500, { message: 'Lý do điều chỉnh không được vượt quá 500 ký tự' })
  reason: string;

  @ApiPropertyOptional({
    example: 'Chi mua lễ vật lễ Giỗ Tổ 2026 (đã đối soát lại)',
    description: 'Nội dung mới của bút toán thay thế (bỏ trống sẽ giữ nội dung giao dịch gốc)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Nội dung bút toán thay thế không được để trống' })
  @MaxLength(500, { message: 'Nội dung bút toán thay thế không được vượt quá 500 ký tự' })
  description?: string;

  @ApiPropertyOptional({
    example: '2026-10-15T09:30:00.000Z',
    description: 'Thời điểm phát sinh của bút toán thay thế (bỏ trống sẽ giữ thời điểm gốc)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'occurredAt phải đúng định dạng ISO 8601' })
  occurredAt?: string;

  @ApiPropertyOptional({
    type: [VoucherInputDto],
    description:
      'Chứng từ cho bút toán thay thế (nếu bỏ trống với khoản chi, hệ thống tự sao chép chứng từ từ giao dịch gốc)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'Nếu truyền danh sách chứng từ mới, cần ít nhất 1 chứng từ' })
  @ArrayMaxSize(10, { message: 'Mỗi giao dịch chỉ được đính kèm tối đa 10 chứng từ' })
  @ValidateNested({ each: true })
  @Type(() => VoucherInputDto)
  vouchers?: VoucherInputDto[];

  @ApiPropertyOptional({
    example: 'adj-tx-001',
    description: 'Khóa chống điều chỉnh trùng khi retry (ưu tiên header Idempotency-Key nếu có)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(IDEMPOTENCY_KEY_PATTERN, {
    message: 'idempotencyKey chỉ gồm chữ cái, số và ký tự . _ : - (tối đa 128 ký tự)',
  })
  idempotencyKey?: string;
}
