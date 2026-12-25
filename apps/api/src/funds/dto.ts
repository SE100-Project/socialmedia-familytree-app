import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { FundScope } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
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
import { MAX_MONEY_AMOUNT } from './fund-ledger';

const trimString = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

const upperString = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  );

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export const CAMPAIGN_STATUSES = ['UPCOMING', 'OPEN', 'ENDED', 'CLOSED'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export class CreateFundDto {
  @ApiProperty({ example: 'KHUYEN-HOC', description: 'Mã quỹ, duy nhất trong dòng họ' })
  @upperString()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{1,39}$/, {
    message: 'Mã quỹ gồm 2–40 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới',
  })
  code: string;

  @ApiProperty({ example: 'Quỹ Khuyến học' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên quỹ không được để trống' })
  @MaxLength(200, { message: 'Tên quỹ không được vượt quá 200 ký tự' })
  name: string;

  @ApiProperty({ example: 'Khen thưởng con cháu học giỏi' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Mục đích quỹ không được để trống' })
  @MaxLength(1000, { message: 'Mục đích quỹ không được vượt quá 1000 ký tự' })
  purpose: string;

  @ApiProperty({ enum: FundScope, description: 'CLAN: quỹ toàn họ; BRANCH: quỹ chi' })
  @IsEnum(FundScope, { message: 'Phạm vi quỹ phải là CLAN hoặc BRANCH' })
  scope: FundScope;

  @ApiPropertyOptional({ nullable: true, description: 'Bắt buộc khi scope = BRANCH' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string | null;
}

/** Phạm vi quỹ không đổi được sau khi tạo để sổ cũ không chuyển sang người xem khác. */
export class UpdateFundDto extends PartialType(OmitType(CreateFundDto, ['scope', 'branchId'])) {
  @ApiProperty({ example: 1, description: 'version đang xem, dùng để phát hiện sửa đè' })
  @IsInt()
  @Min(1)
  expectedVersion: number;
}

export class ListFundsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ enum: FundScope })
  @IsOptional()
  @IsEnum(FundScope, { message: 'Phạm vi quỹ phải là CLAN hoặc BRANCH' })
  scope?: FundScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;
}

export class CreateCampaignDto {
  @ApiProperty()
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId: string;

  @ApiProperty({ example: 'Vận động khuyến học 2027' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên đợt huy động không được để trống' })
  @MaxLength(200, { message: 'Tên đợt huy động không được vượt quá 200 ký tự' })
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(2000, { message: 'Nội dung đợt huy động không được vượt quá 2000 ký tự' })
  purpose?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: 'Con cháu đã đi làm',
    description: 'Mô tả đối tượng vận động; không giới hạn quyền đóng góp',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(300, { message: 'Đối tượng tham gia không được vượt quá 300 ký tự' })
  audience?: string | null;

  @ApiProperty({ example: 50000000, description: 'Mục tiêu (VND, số nguyên dương)' })
  @IsInt({ message: 'Mục tiêu phải là số nguyên (VND)' })
  @Min(1, { message: 'Mục tiêu phải lớn hơn 0' })
  @Max(MAX_MONEY_AMOUNT, { message: 'Mục tiêu vượt quá giới hạn cho phép' })
  targetAmount: number;

  @ApiProperty({ example: '2027-01-01', description: 'Ngày bắt đầu, giờ Việt Nam' })
  @Matches(DATE_ONLY, { message: 'Ngày bắt đầu phải có dạng YYYY-MM-DD' })
  startDate: string;

  @ApiProperty({ example: '2027-03-31', description: 'Ngày kết thúc, tính cả ngày này' })
  @Matches(DATE_ONLY, { message: 'Ngày kết thúc phải có dạng YYYY-MM-DD' })
  endDate: string;
}

export class UpdateCampaignDto extends PartialType(OmitType(CreateCampaignDto, ['fundId'])) {
  @ApiProperty({ example: 1, description: 'version đang xem, dùng để phát hiện sửa đè' })
  @IsInt()
  @Min(1)
  expectedVersion: number;
}

export class CloseCampaignDto {
  @ApiPropertyOptional({ description: 'Bắt buộc khi đóng trước ngày kết thúc' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(500, { message: 'Lý do không được vượt quá 500 ký tự' })
  reason?: string;
}

export class ListCampaignsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId?: string;

  @ApiPropertyOptional({ enum: CAMPAIGN_STATUSES })
  @IsOptional()
  @IsIn(CAMPAIGN_STATUSES, { message: 'Trạng thái đợt huy động không hợp lệ' })
  status?: CampaignStatus;
}

export class FundViewDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) purpose: string | null;
  @ApiProperty({ enum: FundScope }) scope: FundScope;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty({ nullable: true, type: String }) branchName: string | null;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty({ description: 'openingBalance + totalIncome − totalExpense' }) balance: number;
  @ApiProperty() openingBalance: number;
  @ApiProperty() totalIncome: number;
  @ApiProperty() totalExpense: number;
  @ApiProperty() version: number;
  @ApiProperty() canManage: boolean;
}

export class CampaignViewDto {
  @ApiProperty() id: string;
  @ApiProperty() fundId: string;
  @ApiProperty() fundName: string;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) purpose: string | null;
  @ApiProperty({ nullable: true, type: String }) audience: string | null;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty({ nullable: true, type: Number }) targetAmount: number | null;
  @ApiProperty({ description: 'Tổng đóng góp đã duyệt và chưa bị đảo' }) raisedAmount: number;
  @ApiProperty() contributionCount: number;
  @ApiProperty({ nullable: true, type: String }) startDate: string | null;
  @ApiProperty({ nullable: true, type: String }) endDate: string | null;
  @ApiProperty({ enum: CAMPAIGN_STATUSES }) status: CampaignStatus;
  @ApiProperty({ nullable: true, type: String }) closedAt: string | null;
  @ApiProperty() version: number;
  @ApiProperty() canManage: boolean;
}
