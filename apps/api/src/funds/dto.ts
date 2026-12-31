import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { FundScope, RequestStatus, TransactionType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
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
const MONTH_ONLY = /^\d{4}-(0[1-9]|1[0-2])$/;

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

export class FundsSummaryQueryDto {
  @ApiPropertyOptional({ enum: FundScope })
  @IsOptional()
  @IsEnum(FundScope, { message: 'Phạm vi quỹ phải là CLAN hoặc BRANCH' })
  scope?: FundScope;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;
}

export class FundsSummaryDto {
  @ApiProperty() fundCount: number;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty() openingBalance: number;
  @ApiProperty() totalIncome: number;
  @ApiProperty() totalExpense: number;
  @ApiProperty({ description: 'openingBalance + totalIncome − totalExpense' }) balance: number;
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

export const MAX_EXPENSE_VOUCHERS = 10;

export class CreateExpenseDto {
  @ApiProperty({ description: 'Mã quỹ ghi nhận khoản chi' })
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId: string;

  @ApiProperty({ example: 500000, description: 'Số tiền chi (VND, số nguyên dương)' })
  @IsInt({ message: 'Số tiền chi phải là số nguyên (VND)' })
  @Min(1, { message: 'Số tiền chi phải lớn hơn 0' })
  @Max(MAX_MONEY_AMOUNT, { message: 'Số tiền chi vượt quá giới hạn cho phép' })
  amount: number;

  @ApiProperty({ example: '2026-12-25', description: 'Ngày chi (YYYY-MM-DD, giờ Việt Nam)' })
  @Matches(DATE_ONLY, { message: 'Ngày chi phải có dạng YYYY-MM-DD' })
  occurredDate: string;

  @ApiProperty({
    example: 'Nhà sách Fahasa',
    description: 'Tên cá nhân hoặc đơn vị thụ hưởng (tối đa 150 ký tự, không lưu SĐT/số tài khoản)',
  })
  @trimString()
  @IsString({ message: 'Người thụ hưởng phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập người thụ hưởng' })
  @MaxLength(150, { message: 'Người thụ hưởng không được vượt quá 150 ký tự' })
  beneficiaryName: string;

  @ApiProperty({ example: 'Mua vở khen thưởng học sinh giỏi năm học 2026' })
  @trimString()
  @IsString({ message: 'Nội dung chi phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung chi' })
  @MaxLength(1000, { message: 'Nội dung chi không được vượt quá 1000 ký tự' })
  description: string;

  @ApiProperty({
    type: [String],
    description:
      'Danh sách mediaId chứng từ khoản chi đã tải lên với purpose VOUCHER (ảnh hoặc PDF)',
  })
  @IsArray({ message: 'Khoản chi bắt buộc có ít nhất 1 chứng từ' })
  @ArrayMinSize(1, { message: 'Khoản chi bắt buộc có ít nhất 1 chứng từ' })
  @ArrayMaxSize(MAX_EXPENSE_VOUCHERS, {
    message: `Chỉ được đính kèm tối đa ${MAX_EXPENSE_VOUCHERS} chứng từ`,
  })
  @ArrayUnique({ message: 'Danh sách chứng từ bị lặp' })
  @IsUUID('all', { each: true, message: 'Mã chứng từ phải là UUID hợp lệ' })
  voucherMediaIds: string[];

  @ApiPropertyOptional({
    description: 'Khóa chống gửi lặp khi retry (cũng có thể truyền qua header Idempotency-Key)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(128, { message: 'idempotencyKey không được vượt quá 128 ký tự' })
  idempotencyKey?: string;
}

export class ReverseFundTransactionDto {
  @ApiProperty({ example: 'Ghi nhầm số tiền thực tế trên hóa đơn' })
  @trimString()
  @IsString({ message: 'Lý do đảo giao dịch phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do lập bút toán đảo' })
  @MaxLength(500, { message: 'Lý do không được vượt quá 500 ký tự' })
  reason: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Chứng từ bổ sung cho bút toán đảo (không bắt buộc)',
  })
  @IsOptional()
  @IsArray({ message: 'voucherMediaIds phải là danh sách UUID' })
  @ArrayMaxSize(MAX_EXPENSE_VOUCHERS, {
    message: `Chỉ được đính kèm tối đa ${MAX_EXPENSE_VOUCHERS} chứng từ`,
  })
  @ArrayUnique({ message: 'Danh sách chứng từ bị lặp' })
  @IsUUID('all', { each: true, message: 'Mã chứng từ phải là UUID hợp lệ' })
  voucherMediaIds?: string[];
}

export class AdjustExpenseDto {
  @ApiProperty({ example: 'Cập nhật lại số tiền và người thụ hưởng đúng theo hóa đơn đỏ' })
  @trimString()
  @IsString({ message: 'Lý do điều chỉnh phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do điều chỉnh khoản chi' })
  @MaxLength(500, { message: 'Lý do không được vượt quá 500 ký tự' })
  reason: string;

  @ApiProperty({ example: 450000, description: 'Số tiền chi thay thế (VND, số nguyên dương)' })
  @IsInt({ message: 'Số tiền chi phải là số nguyên (VND)' })
  @Min(1, { message: 'Số tiền chi phải lớn hơn 0' })
  @Max(MAX_MONEY_AMOUNT, { message: 'Số tiền chi vượt quá giới hạn cho phép' })
  amount: number;

  @ApiProperty({
    example: '2026-12-25',
    description: 'Ngày chi thay thế (YYYY-MM-DD, giờ Việt Nam)',
  })
  @Matches(DATE_ONLY, { message: 'Ngày chi phải có dạng YYYY-MM-DD' })
  occurredDate: string;

  @ApiProperty({
    example: 'Nhà sách Phương Nam',
    description: 'Người thụ hưởng mới (tối đa 150 ký tự)',
  })
  @trimString()
  @IsString({ message: 'Người thụ hưởng phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập người thụ hưởng' })
  @MaxLength(150, { message: 'Người thụ hưởng không được vượt quá 150 ký tự' })
  beneficiaryName: string;

  @ApiProperty({ example: 'Mua vở khen thưởng học sinh giỏi năm học 2026 (hóa đơn điều chỉnh)' })
  @trimString()
  @IsString({ message: 'Nội dung chi phải là chuỗi' })
  @IsNotEmpty({ message: 'Vui lòng nhập nội dung chi' })
  @MaxLength(1000, { message: 'Nội dung chi không được vượt quá 1000 ký tự' })
  description: string;

  @ApiProperty({
    type: [String],
    description: 'Danh sách mediaId chứng từ của khoản chi thay thế (tối thiểu 1)',
  })
  @IsArray({ message: 'Khoản chi thay thế bắt buộc có ít nhất 1 chứng từ' })
  @ArrayMinSize(1, { message: 'Khoản chi thay thế bắt buộc có ít nhất 1 chứng từ' })
  @ArrayMaxSize(MAX_EXPENSE_VOUCHERS, {
    message: `Chỉ được đính kèm tối đa ${MAX_EXPENSE_VOUCHERS} chứng từ`,
  })
  @ArrayUnique({ message: 'Danh sách chứng từ bị lặp' })
  @IsUUID('all', { each: true, message: 'Mã chứng từ phải là UUID hợp lệ' })
  voucherMediaIds: string[];
}

export class FundTransactionVoucherDto {
  @ApiProperty({ nullable: true, type: String, description: 'Xem tệp qua GET /media/:id/url' })
  mediaId: string | null;
  @ApiProperty() fileName: string;
  @ApiProperty() mimeType: string;
  @ApiProperty({ nullable: true, type: Number }) sizeBytes: number | null;
}

export class FundTransactionViewDto {
  @ApiProperty() id: string;
  @ApiProperty() fundId: string;
  @ApiProperty() fundName: string;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty({ enum: TransactionType }) type: TransactionType;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty() amount: number;
  @ApiProperty() occurredDate: string;
  @ApiProperty() description: string;
  @ApiProperty({ nullable: true, type: String }) beneficiaryName: string | null;
  @ApiProperty({ nullable: true, type: String }) contributionRequestId: string | null;
  @ApiProperty({ nullable: true, type: String }) reversesId: string | null;
  @ApiProperty({ nullable: true, type: String }) reversedById: string | null;
  @ApiProperty({ nullable: true, type: String }) adjustmentOfId: string | null;
  @ApiProperty({ nullable: true, type: String }) adjustedById: string | null;
  @ApiProperty() isReversed: boolean;
  @ApiProperty() isReversal: boolean;
  @ApiProperty() createdById: string;
  @ApiProperty() createdByName: string;
  @ApiProperty() createdAt: string;
  @ApiProperty({ type: [FundTransactionVoucherDto] }) vouchers: FundTransactionVoucherDto[];
  @ApiPropertyOptional({ type: Number, description: 'Số dư quỹ ngay sau thao tác (nếu có)' })
  balanceAfter?: number;
}

export class AdjustExpenseResponseDto {
  @ApiProperty() originalTransactionId: string;
  @ApiProperty({ type: FundTransactionViewDto }) reversalTransaction: FundTransactionViewDto;
  @ApiProperty({ type: FundTransactionViewDto }) replacementTransaction: FundTransactionViewDto;
  @ApiProperty() fundBalance: number;
}

export const HISTORY_STEP_TYPES = ['ORIGINAL', 'REVERSAL', 'REPLACEMENT'] as const;
export type HistoryStepType = (typeof HISTORY_STEP_TYPES)[number];

export class FundTransactionHistoryEntryDto {
  @ApiProperty({ type: FundTransactionViewDto }) transaction: FundTransactionViewDto;
  @ApiProperty({ enum: HISTORY_STEP_TYPES }) stepType: HistoryStepType;
  @ApiProperty({ nullable: true, type: String }) reason: string | null;
  @ApiProperty({ nullable: true, type: String }) actorName: string | null;
}

export class FundTransactionHistoryDto {
  @ApiProperty() rootTransactionId: string;
  @ApiProperty({ nullable: true, type: String }) currentTransactionId: string | null;
  @ApiProperty({ type: [FundTransactionHistoryEntryDto] })
  entries: FundTransactionHistoryEntryDto[];
}

const parseOptionalBool = () =>
  Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (value === true || value === 'true' || value === '1') return true;
    if (value === false || value === 'false' || value === '0') return false;
    return value;
  });

export class FundSummaryQueryDto {
  @ApiPropertyOptional({
    example: '2026-01-01',
    description: 'Ngày đầu kỳ (YYYY-MM-DD, giờ Việt Nam, tùy chọn; không dùng chung với month)',
  })
  @IsOptional()
  @trimString()
  @Matches(DATE_ONLY, { message: 'Ngày đầu kỳ phải có dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description:
      'Ngày cuối kỳ (YYYY-MM-DD, giờ Việt Nam, tính cả ngày cuối, tùy chọn; không dùng chung với month)',
  })
  @IsOptional()
  @trimString()
  @Matches(DATE_ONLY, { message: 'Ngày cuối kỳ phải có dạng YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({
    example: '2026-01',
    description:
      'Lọc trọn 1 tháng theo giờ Việt Nam (YYYY-MM, tùy chọn; không dùng chung với from/to)',
  })
  @IsOptional()
  @trimString()
  @Matches(MONTH_ONLY, { message: 'Tháng lọc phải có dạng YYYY-MM' })
  month?: string;
}

export class FundLedgerQueryDto extends FundSummaryQueryDto {
  @ApiPropertyOptional({
    enum: TransactionType,
    description: 'Lọc theo loại giao dịch: INCOME (Thu) hoặc EXPENSE (Chi)',
  })
  @IsOptional()
  @IsEnum(TransactionType, { message: 'Loại giao dịch phải là INCOME hoặc EXPENSE' })
  type?: TransactionType;

  @ApiPropertyOptional({
    default: true,
    description: 'Có bao gồm các bút toán đảo trong danh sách sổ thu chi hay không (mặc định true)',
  })
  @IsOptional()
  @parseOptionalBool()
  @IsBoolean({ message: 'includeReversals phải là kiểu boolean' })
  includeReversals?: boolean;

  @ApiPropertyOptional({
    description: 'Tìm kiếm theo nội dung giao dịch hoặc người thụ hưởng (tối đa 200 ký tự)',
  })
  @IsOptional()
  @trimString()
  @IsString({ message: 'Từ khóa tìm kiếm phải là chuỗi' })
  @MaxLength(200, { message: 'Từ khóa tìm kiếm tối đa 200 ký tự' })
  search?: string;

  @ApiPropertyOptional({
    description: 'Con trỏ phân trang keyset (base64url) hoặc UUID giao dịch cuối trang trước',
  })
  @IsOptional()
  @trimString()
  @IsString({ message: 'cursor phải là chuỗi hợp lệ' })
  @MaxLength(512, { message: 'cursor không hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class FundLedgerSummaryDto {
  @ApiProperty({ description: 'Số dư đầu kỳ (VND)' }) openingBalance: number;
  @ApiProperty({ description: 'Tổng thu trong kỳ / toàn thời gian (VND)' }) totalIncome: number;
  @ApiProperty({ description: 'Trong đó thu từ bút toán đảo khoản chi (VND)' })
  incomeFromReversals: number;
  @ApiProperty({ description: 'Tổng chi trong kỳ / toàn thời gian (VND)' }) totalExpense: number;
  @ApiProperty({ description: 'Trong đó chi từ bút toán đảo khoản thu (VND)' })
  expenseFromReversals: number;
  @ApiProperty({ description: 'Số dư cuối kỳ = openingBalance + totalIncome - totalExpense (VND)' })
  balance: number;
  @ApiProperty({ description: 'Đồng bộ với báo cáo UC-34 (= balance)' }) closingBalance: number;
  @ApiProperty({ description: 'Số dư hiện tại toàn thời gian của quỹ (khớp v_so_du_quy, VND)' })
  currentBalance: number;
  @ApiProperty({ description: 'Tổng số giao dịch trong kỳ' }) transactionCount: number;
  @ApiProperty({ description: 'Số giao dịch thu trong kỳ' }) incomeCount: number;
  @ApiProperty({ description: 'Số giao dịch chi trong kỳ' }) expenseCount: number;
}

export class FundSummaryDto extends FundLedgerSummaryDto {
  @ApiProperty() fundId: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) purpose: string | null;
  @ApiProperty({ enum: FundScope }) scope: FundScope;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty({ nullable: true, type: String }) branchName: string | null;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty() canManage: boolean;
  @ApiProperty({ nullable: true, type: String }) from: string | null;
  @ApiProperty({ nullable: true, type: String }) to: string | null;
  @ApiProperty({ description: 'Số dư khởi tạo ban đầu của quỹ (Fund.openingBalance, VND)' })
  fundOpeningBalance: number;
  @ApiProperty() generatedAt: string;
}

export class FundLedgerItemDto extends FundTransactionViewDto {
  @ApiProperty({ nullable: true, type: String }) campaignId: string | null;
  @ApiProperty({ nullable: true, type: String }) campaignName: string | null;
}

export class FundLedgerResponseDto {
  @ApiProperty() fundId: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: FundScope }) scope: FundScope;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty({ nullable: true, type: String }) branchName: string | null;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty({ nullable: true, type: String }) from: string | null;
  @ApiProperty({ nullable: true, type: String }) to: string | null;
  @ApiProperty({ type: FundLedgerSummaryDto }) summary: FundLedgerSummaryDto;
  @ApiProperty({ type: [FundLedgerItemDto] }) items: FundLedgerItemDto[];
  @ApiProperty({ nullable: true, type: String }) nextCursor: string | null;
}
