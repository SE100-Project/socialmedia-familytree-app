import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';
import { EventKindType, EventScopeType } from './event.events';

const trimString = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

const parseBooleanQuery = () =>
  Transform(({ value }: { value: unknown }) => {
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  });

const ORIGINAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?:-[Ll])?$/;
const ISO_DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const EVENT_SCOPES: readonly EventScopeType[] = ['TOAN_HO', 'TRONG_CHI'];
export const EVENT_KINDS: readonly EventKindType[] = ['LICH_GIO', 'SU_KIEN_THUONG'];

export class CreateEventDto {
  @ApiProperty({
    example: 'Lễ Giỗ Tổ dòng họ Nguyễn Tộc',
    description: 'Tên sự kiện dòng họ hoặc chi (tối đa 300 ký tự)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên sự kiện không được để trống' })
  @MaxLength(300, { message: 'Tên sự kiện không được vượt quá 300 ký tự' })
  title: string;

  @ApiPropertyOptional({
    example: 'Con cháu các chi tập trung dâng hương lúc 08:00 tại Nhà thờ Tổ',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString()
  @MaxLength(2000, { message: 'Mô tả sự kiện không được vượt quá 2000 ký tự' })
  description?: string | null;

  @ApiPropertyOptional({
    example: 'Nhà thờ Tổ Đặng Giang',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString()
  @MaxLength(300, { message: 'Địa điểm không được vượt quá 300 ký tự' })
  location?: string | null;

  @ApiPropertyOptional({
    enum: EVENT_SCOPES,
    example: 'TOAN_HO',
    description: 'Phạm vi sự kiện: TOAN_HO (chỉ Trưởng họ) hoặc TRONG_CHI (Trưởng họ / Trưởng chi)',
  })
  @IsOptional()
  @IsIn(EVENT_SCOPES, { message: 'Phạm vi sự kiện phải là TOAN_HO hoặc TRONG_CHI' })
  scope?: EventScopeType;

  @ApiPropertyOptional({
    example: '22222222-2222-4222-8222-222222222221',
    nullable: true,
    description: 'ID chi nhánh áp dụng khi tạo sự kiện phạm vi TRONG_CHI (null nếu TOAN_HO)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string | null;

  @ApiProperty({
    enum: CalendarType,
    example: CalendarType.LUNAR,
    description: 'Loại lịch của ngày gốc: SOLAR (Dương lịch) hoặc LUNAR (Âm lịch)',
  })
  @IsEnum(CalendarType, { message: 'Loại lịch phải là SOLAR hoặc LUNAR' })
  calendar: CalendarType;

  @ApiProperty({
    example: '2026-03-10',
    description:
      'Ngày gốc định dạng YYYY-MM-DD (hoặc YYYY-MM-DD-L nếu là tháng nhuận Âm lịch, ví dụ 2025-06-15-L)',
  })
  @trimString()
  @IsString()
  @Matches(ORIGINAL_DATE_PATTERN, {
    message: 'originalDate phải đúng định dạng YYYY-MM-DD (hoặc YYYY-MM-DD-L cho tháng nhuận Âm lịch)',
  })
  originalDate: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Sự kiện có lặp lại hằng năm theo loại lịch đã chọn hay không',
  })
  @IsOptional()
  @IsBoolean({ message: 'recurringYearly phải là kiểu boolean' })
  recurringYearly?: boolean;
}

export class UpdateEventDto {
  @ApiPropertyOptional({ example: 'Lễ Giỗ Tổ dòng họ Nguyễn Tộc (cập nhật)' })
  @IsOptional()
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên sự kiện không được để trống' })
  @MaxLength(300, { message: 'Tên sự kiện không được vượt quá 300 ký tự' })
  title?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString()
  @MaxLength(2000, { message: 'Mô tả sự kiện không được vượt quá 2000 ký tự' })
  description?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString()
  @MaxLength(300, { message: 'Địa điểm không được vượt quá 300 ký tự' })
  location?: string | null;

  @ApiPropertyOptional({ enum: EVENT_SCOPES })
  @IsOptional()
  @IsIn(EVENT_SCOPES, { message: 'Phạm vi sự kiện phải là TOAN_HO hoặc TRONG_CHI' })
  scope?: EventScopeType;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string | null;

  @ApiPropertyOptional({ enum: CalendarType })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'Loại lịch phải là SOLAR hoặc LUNAR' })
  calendar?: CalendarType;

  @ApiPropertyOptional({ example: '2026-08-15' })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(ORIGINAL_DATE_PATTERN, {
    message: 'originalDate phải đúng định dạng YYYY-MM-DD (hoặc YYYY-MM-DD-L cho tháng nhuận Âm lịch)',
  })
  originalDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'recurringYearly phải là kiểu boolean' })
  recurringYearly?: boolean;
}

export class CancelEventDto {
  @ApiPropertyOptional({
    example: 'Hoãn tổ chức do thời tiết bão lớn',
    description: 'Lý do hủy sự kiện (lưu vào AuditLog)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(500, { message: 'Lý do hủy sự kiện không được vượt quá 500 ký tự' })
  reason?: string;
}

export class ListEventsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ enum: EVENT_SCOPES })
  @IsOptional()
  @IsIn(EVENT_SCOPES, { message: 'Phạm vi lọc phải là TOAN_HO hoặc TRONG_CHI' })
  scope?: EventScopeType;

  @ApiPropertyOptional({ description: 'Lọc theo chi nhánh cụ thể (UUID)' })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ enum: EVENT_KINDS })
  @IsOptional()
  @IsIn(EVENT_KINDS, { message: 'Loại sự kiện phải là LICH_GIO hoặc SU_KIEN_THUONG' })
  kind?: EventKindType;

  @ApiPropertyOptional({ enum: CalendarType })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'Loại lịch lọc phải là SOLAR hoặc LUNAR' })
  calendar?: CalendarType;

  @ApiPropertyOptional({ example: 2026, description: 'Năm dương lịch cần xem/chiếu sự kiện' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  year?: number;

  @ApiPropertyOptional({ example: 8, description: 'Tháng dương lịch (1–12)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  month?: number;

  @ApiPropertyOptional({ example: '2026-01-01', description: 'Lọc từ ngày dương lịch (YYYY-MM-DD)' })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(ISO_DATE_ONLY_PATTERN, { message: 'from phải đúng định dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Lọc đến ngày dương lịch (YYYY-MM-DD)' })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(ISO_DATE_ONLY_PATTERN, { message: 'to phải đúng định dạng YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({ default: false, description: 'Bao gồm các sự kiện đã hủy hay không' })
  @IsOptional()
  @parseBooleanQuery()
  @IsBoolean()
  includeCancelled?: boolean;

  @ApiPropertyOptional({ description: 'Từ khóa tìm theo tên, mô tả hoặc địa điểm' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(200)
  search?: string;
}

export class UpcomingEventsQueryDto {
  @ApiPropertyOptional({
    example: '2026-08-01',
    description: 'Ngày mốc bắt đầu (YYYY-MM-DD, mặc định hôm nay theo giờ Việt Nam)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(ISO_DATE_ONLY_PATTERN, { message: 'from phải đúng định dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    default: 30,
    minimum: 1,
    maximum: 366,
    description: 'Số ngày tới cần quét sự kiện sắp diễn ra (mặc định 30 ngày)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(366)
  days?: number;

  @ApiPropertyOptional({ enum: EVENT_KINDS })
  @IsOptional()
  @IsIn(EVENT_KINDS, { message: 'Loại sự kiện phải là LICH_GIO hoặc SU_KIEN_THUONG' })
  kind?: EventKindType;

  @ApiPropertyOptional({ description: 'Lọc theo chi nhánh cụ thể (UUID)' })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ConvertCalendarQueryDto {
  @ApiProperty({ enum: CalendarType, example: CalendarType.LUNAR })
  @IsEnum(CalendarType, { message: 'calendar phải là SOLAR hoặc LUNAR' })
  calendar: CalendarType;

  @ApiProperty({
    example: '2025-06-15-L',
    description: 'Ngày cần quy đổi (YYYY-MM-DD hoặc YYYY-MM-DD-L cho tháng nhuận Âm lịch)',
  })
  @trimString()
  @IsString()
  @Matches(ORIGINAL_DATE_PATTERN, {
    message: 'date phải đúng định dạng YYYY-MM-DD (hoặc YYYY-MM-DD-L cho tháng nhuận Âm lịch)',
  })
  date: string;

  @ApiPropertyOptional({
    example: 2026,
    description: 'Năm mục tiêu tùy chọn để xem quy tắc chiếu lịch lặp hằng năm',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  targetYear?: number;
}

export class SyncMemorialEventsDto {
  @ApiPropertyOptional({
    description: 'Chỉ đồng bộ lịch giỗ cho một chi cụ thể (bắt buộc đúng chi nếu người gọi là Trưởng chi)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    example: 2026,
    description: 'Năm dương lịch mục tiêu để tính solarDate cho kỳ giỗ (mặc định năm hiện tại giờ Việt Nam)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2200)
  targetYear?: number;
}

export class UpcomingBirthdaysQueryDto {
  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    maximum: 12,
    description: 'Tháng dương lịch cần xem sinh nhật (1–12; mặc định tháng hiện tại theo giờ Việt Nam)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Tháng phải là số nguyên' })
  @Min(1, { message: 'Tháng phải từ 1 đến 12' })
  @Max(12, { message: 'Tháng phải từ 1 đến 12' })
  month?: number;

  @ApiPropertyOptional({
    example: 2027,
    minimum: 1900,
    maximum: 2200,
    description: 'Năm dương lịch cần xem (mặc định năm hiện tại theo giờ Việt Nam)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Năm phải là số nguyên' })
  @Min(1900, { message: 'Năm phải từ 1900 đến 2200' })
  @Max(2200, { message: 'Năm phải từ 1900 đến 2200' })
  year?: number;

  @ApiPropertyOptional({
    description: 'Lọc theo chi phái cụ thể (trong phạm vi được phép xem)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;
}
