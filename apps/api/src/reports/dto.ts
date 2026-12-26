import { ApiProperty, ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { FundScope } from '@prisma/client';
import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
const CONTRIBUTION_GROUPS = ['person'] as const;
const EXPORT_FORMATS = ['csv'] as const;

class ExportFormatDto {
  @ApiPropertyOptional({ enum: EXPORT_FORMATS, default: 'csv' })
  @IsOptional()
  @IsIn(EXPORT_FORMATS, { message: 'Định dạng xuất chỉ hỗ trợ csv' })
  format?: (typeof EXPORT_FORMATS)[number];
}

export class FinancialReportQueryDto {
  @ApiPropertyOptional({ description: 'Bỏ trống để báo cáo mọi quỹ mình quản lý' })
  @IsOptional()
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId?: string;

  @ApiProperty({ example: '2026-01-01', description: 'Ngày đầu kỳ, giờ Việt Nam' })
  @Matches(DATE_KEY, { message: 'Ngày đầu kỳ phải có dạng YYYY-MM-DD' })
  from: string;

  @ApiProperty({ example: '2026-12-31', description: 'Ngày cuối kỳ, tính cả ngày này' })
  @Matches(DATE_KEY, { message: 'Ngày cuối kỳ phải có dạng YYYY-MM-DD' })
  to: string;
}

export class ExportFinancialReportQueryDto extends IntersectionType(
  FinancialReportQueryDto,
  ExportFormatDto,
) {}

export class ContributionReportQueryDto {
  @ApiPropertyOptional({
    enum: CONTRIBUTION_GROUPS,
    default: 'person',
    description: 'Chưa hỗ trợ nhóm theo hộ gia đình (ADR-0004 mục 4)',
  })
  @IsOptional()
  @IsIn(CONTRIBUTION_GROUPS, {
    message: 'Chỉ hỗ trợ báo cáo theo cá nhân (person); báo cáo theo hộ gia đình chưa được hỗ trợ',
  })
  groupBy?: (typeof CONTRIBUTION_GROUPS)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'fundId phải là UUID hợp lệ' })
  fundId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all', { message: 'campaignId phải là UUID hợp lệ' })
  campaignId?: string;

  @ApiPropertyOptional({ description: 'Chỉ lấy một người đóng góp, theo contributorId của báo cáo' })
  @IsOptional()
  @IsUUID('all', { message: 'contributorId phải là UUID hợp lệ' })
  contributorId?: string;

  @ApiPropertyOptional({ example: '2026-01-01', description: 'Từ ngày chuyển tiền, giờ Việt Nam' })
  @IsOptional()
  @Matches(DATE_KEY, { message: 'Ngày đầu kỳ phải có dạng YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Đến ngày chuyển tiền, tính cả ngày này' })
  @IsOptional()
  @Matches(DATE_KEY, { message: 'Ngày cuối kỳ phải có dạng YYYY-MM-DD' })
  to?: string;
}

export class ContributionReportItemsQueryDto extends IntersectionType(
  ContributionReportQueryDto,
  CursorPaginationDto,
) {}

export class ExportContributionReportQueryDto extends IntersectionType(
  ContributionReportQueryDto,
  ExportFormatDto,
) {}

export class FundFinancialReportDto {
  @ApiProperty() fundId: string;
  @ApiProperty() code: string;
  @ApiProperty() name: string;
  @ApiProperty({ enum: FundScope }) scope: FundScope;
  @ApiProperty({ nullable: true, type: String }) branchName: string | null;
  @ApiProperty({ description: 'Số dư ngay trước ngày đầu kỳ' }) openingBalance: number;
  @ApiProperty({ description: 'Khớp sổ giao dịch, gồm cả bút toán đảo của khoản chi' })
  totalIncome: number;
  @ApiProperty({ description: 'Phần của totalIncome là bút toán đảo khoản chi' })
  incomeFromReversals: number;
  @ApiProperty({ description: 'Khớp sổ giao dịch, gồm cả bút toán đảo của khoản thu' })
  totalExpense: number;
  @ApiProperty({ description: 'Phần của totalExpense là bút toán đảo khoản thu' })
  expenseFromReversals: number;
  @ApiProperty({ description: 'openingBalance + totalIncome − totalExpense' })
  closingBalance: number;
  @ApiProperty() transactionCount: number;
}

export class FinancialReportDto {
  @ApiProperty() from: string;
  @ApiProperty() to: string;
  @ApiProperty() generatedAt: string;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty({ type: [FundFinancialReportDto], description: 'Tính riêng từng quỹ, không cộng gộp' })
  funds: FundFinancialReportDto[];
}

export class ContributorTotalDto {
  @ApiProperty() contributorId: string;
  @ApiProperty() contributorName: string;
  @ApiProperty({ nullable: true, type: String, description: 'Phân biệt người trùng tên' })
  branchName: string | null;
  @ApiProperty({ nullable: true, type: Number }) generation: number | null;
  @ApiProperty() totalAmount: number;
  @ApiProperty() contributionCount: number;
}

export class ContributionReportDto {
  @ApiProperty({ enum: CONTRIBUTION_GROUPS }) groupBy: (typeof CONTRIBUTION_GROUPS)[number];
  @ApiProperty() generatedAt: string;
  @ApiProperty({ example: 'VND' }) currency: 'VND';
  @ApiProperty() totalAmount: number;
  @ApiProperty() contributionCount: number;
  @ApiProperty({ type: [ContributorTotalDto], description: 'Xếp theo tên, không xếp hạng theo số tiền' })
  contributors: ContributorTotalDto[];
}

export class ContributionReportItemDto {
  @ApiProperty({ description: 'Mã yêu cầu đóng góp, dùng để đối chiếu' }) contributionId: string;
  @ApiProperty({ description: 'Mã giao dịch thu trên sổ quỹ' }) transactionId: string;
  @ApiProperty() contributorId: string;
  @ApiProperty() contributorName: string;
  @ApiProperty() fundId: string;
  @ApiProperty() fundName: string;
  @ApiProperty() campaignId: string;
  @ApiProperty() campaignName: string;
  @ApiProperty() transferredDate: string;
  @ApiProperty() amount: number;
}
