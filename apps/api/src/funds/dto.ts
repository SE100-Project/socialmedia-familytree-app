import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { FundScope, RequestStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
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

export const CONTRIBUTION_LIST_SCOPES = ['mine', 'managed'] as const;
export const MAX_RECEIPTS = 5;

export class CreateContributionDto {
  @ApiProperty()
  @IsUUID('all', { message: 'campaignId phải là UUID hợp lệ' })
  campaignId: string;

  @ApiProperty({ example: 500000, description: 'Số tiền đã chuyển (VND, số nguyên dương)' })
  @IsInt({ message: 'Số tiền phải là số nguyên (VND)' })
  @Min(1, { message: 'Số tiền phải lớn hơn 0' })
  @Max(MAX_MONEY_AMOUNT, { message: 'Số tiền vượt quá giới hạn cho phép' })
  amount: number;

  @ApiProperty({ example: '2027-01-05', description: 'Ngày chuyển tiền, giờ Việt Nam' })
  @Matches(DATE_ONLY, { message: 'Ngày chuyển tiền phải có dạng YYYY-MM-DD' })
  transferredDate: string;

  @ApiProperty({ example: 'NGUYEN VAN A ung ho khuyen hoc' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung chuyển tiền' })
  @MaxLength(500, { message: 'Nội dung chuyển tiền không được vượt quá 500 ký tự' })
  transferContent: string;

  @ApiProperty({
    type: [String],
    description: 'mediaId của biên lai đã tải lên với purpose VOUCHER (ảnh hoặc PDF)',
  })
  @IsArray({ message: 'Vui lòng đính kèm biên lai' })
  @ArrayMinSize(1, { message: 'Vui lòng đính kèm biên lai' })
  @ArrayMaxSize(MAX_RECEIPTS, { message: `Chỉ được đính kèm tối đa ${MAX_RECEIPTS} biên lai` })
  @ArrayUnique({ message: 'Biên lai bị lặp' })
  @IsUUID('all', { each: true, message: 'Mã biên lai phải là UUID hợp lệ' })
  receiptMediaIds: string[];

  @ApiPropertyOptional({
    default: false,
    description: 'Đồng ý hiện tên trong danh sách ghi nhận sau khi được xác nhận',
  })
  @IsOptional()
  @IsBoolean({ message: 'honorConsent phải là true hoặc false' })
  honorConsent?: boolean;
}

export class RejectContributionDto {
  @ApiProperty({ example: 'Không tìm thấy khoản tiền tương ứng trong sao kê' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do từ chối' })
  @MaxLength(500, { message: 'Lý do không được vượt quá 500 ký tự' })
  reason: string;
}

export class UpdateHonorConsentDto {
  @ApiProperty()
  @IsBoolean({ message: 'honorConsent phải là true hoặc false' })
  honorConsent: boolean;
}

export class ListContributionsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    enum: CONTRIBUTION_LIST_SCOPES,
    default: 'mine',
    description: 'mine: yêu cầu của tôi; managed: yêu cầu thuộc quỹ tôi quản lý',
  })
  @IsOptional()
  @IsIn(CONTRIBUTION_LIST_SCOPES, { message: 'scope phải là mine hoặc managed' })
  scope?: (typeof CONTRIBUTION_LIST_SCOPES)[number];

  @ApiPropertyOptional({ enum: RequestStatus })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Trạng thái yêu cầu không hợp lệ' })
  status?: RequestStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'campaignId phải là UUID hợp lệ' })
  campaignId?: string;
}

export class ListHonorsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'campaignId phải là UUID hợp lệ' })
  campaignId?: string;
}

export class ContributionReceiptDto {
  @ApiProperty({ nullable: true, type: String, description: 'Xem tệp qua GET /media/:id/url' })
  mediaId: string | null;
  @ApiProperty() fileName: string;
  @ApiProperty() mimeType: string;
  @ApiProperty({ nullable: true, type: Number }) sizeBytes: number | null;
}

export class ContributionDecisionDto {
  @ApiProperty() approved: boolean;
  @ApiProperty({ nullable: true, type: String }) reason: string | null;
  @ApiProperty() decidedAt: string;
  @ApiProperty() decidedByName: string;
}

export class ContributionViewDto {
  @ApiProperty({ description: 'Mã yêu cầu, dùng để tra cứu' }) id: string;
  @ApiProperty() campaignId: string;
  @ApiProperty() campaignName: string;
  @ApiProperty() fundId: string;
  @ApiProperty() fundName: string;
  @ApiProperty() contributorName: string;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty() amount: number;
  @ApiProperty() transferredDate: string;
  @ApiProperty({ nullable: true, type: String }) transferContent: string | null;
  @ApiProperty() honorConsent: boolean;
  @ApiProperty({ enum: RequestStatus }) status: RequestStatus;
  @ApiProperty() createdAt: string;
  @ApiProperty({ type: [ContributionReceiptDto] }) receipts: ContributionReceiptDto[];
  @ApiProperty({ nullable: true, type: ContributionDecisionDto })
  decision: ContributionDecisionDto | null;
  @ApiProperty({ nullable: true, type: String }) transactionId: string | null;
  @ApiProperty({ description: 'Người đang xem được xác nhận hoặc từ chối yêu cầu này' })
  canReview: boolean;
}

export class ContributionHonorDto {
  @ApiProperty() contributionId: string;
  @ApiProperty() contributorName: string;
  @ApiProperty() campaignId: string;
  @ApiProperty() campaignName: string;
  @ApiProperty() transferredDate: string;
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
