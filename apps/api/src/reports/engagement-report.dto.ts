import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

export const ENGAGEMENT_SCOPES = ['ALL', 'TOAN_HO', 'TRONG_CHI'] as const;
export type EngagementScopeDto = (typeof ENGAGEMENT_SCOPES)[number];

export const MIN_ENGAGEMENT_YEAR = 1900;
export const MAX_ENGAGEMENT_YEAR = 2200;

const YEAR_MONTH_PATTERN = /^(19\d{2}|20\d{2}|21\d{2}|2200)-(0[1-9]|1[0-2])$/;

const trimString = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

export class EngagementReportQueryDto {
  @ApiPropertyOptional({
    example: 2026,
    description:
      'Năm dương lịch cần thống kê đủ 12 tháng theo giờ Việt Nam (không dùng đồng thời với fromMonth/toMonth)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'year phải là số nguyên' })
  @Min(MIN_ENGAGEMENT_YEAR, { message: 'year không hợp lệ' })
  @Max(MAX_ENGAGEMENT_YEAR, { message: 'year không hợp lệ' })
  year?: number;

  @ApiPropertyOptional({
    example: '2026-01',
    description:
      'Tháng bắt đầu (YYYY-MM, năm 1900–2200, giờ Việt Nam). Nếu chỉ truyền fromMonth mà bỏ trống toMonth thì hệ thống thống kê đúng 1 tháng đó (toMonth = fromMonth). Khoảng tối đa 24 tháng.',
  })
  @IsOptional()
  @trimString()
  @IsString({ message: 'fromMonth phải là chuỗi YYYY-MM' })
  @Matches(YEAR_MONTH_PATTERN, {
    message: 'fromMonth phải có dạng YYYY-MM (năm 1900–2200, tháng 01–12)',
  })
  fromMonth?: string;

  @ApiPropertyOptional({
    example: '2026-12',
    description:
      'Tháng kết thúc (YYYY-MM, năm 1900–2200, giờ Việt Nam, tính cả tháng này). Nếu chỉ truyền toMonth mà bỏ trống fromMonth thì hệ thống thống kê đúng 1 tháng đó (fromMonth = toMonth). Khoảng tối đa 24 tháng.',
  })
  @IsOptional()
  @trimString()
  @IsString({ message: 'toMonth phải là chuỗi YYYY-MM' })
  @Matches(YEAR_MONTH_PATTERN, {
    message: 'toMonth phải có dạng YYYY-MM (năm 1900–2200, tháng 01–12)',
  })
  toMonth?: string;

  @ApiPropertyOptional({
    enum: ENGAGEMENT_SCOPES,
    default: 'ALL',
    description:
      'Phạm vi lọc thống kê: ALL (Trưởng họ: toàn dòng họ; Trưởng chi: chỉ các chi mình quản lý), TOAN_HO (chỉ Trưởng họ), hoặc TRONG_CHI',
  })
  @IsOptional()
  @IsIn(ENGAGEMENT_SCOPES, {
    message: 'Phạm vi thống kê chỉ chấp nhận ALL, TOAN_HO hoặc TRONG_CHI',
  })
  scope?: EngagementScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID chi phái cụ thể cần thống kê (không được truyền khi scope = TOAN_HO)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;
}

export class EngagementTotalsDto {
  @ApiProperty({ description: 'Số bài viết đang xuất bản (PUBLISHED)' })
  postCount: number;

  @ApiProperty({ description: 'Số bình luận đang hiển thị (PUBLISHED) trên các bài viết đó' })
  commentCount: number;

  @ApiProperty({ description: 'Số lượt thả cảm xúc trên các bài viết đó' })
  reactionCount: number;

  @ApiProperty({ description: 'Tổng lượt tương tác trực tiếp (= commentCount + reactionCount)' })
  totalInteractions: number;
}

export class EngagementMonthPointDto extends EngagementTotalsDto {
  @ApiProperty({ example: '2026-01', description: 'Tháng theo giờ Việt Nam (YYYY-MM)' })
  month: string;

  @ApiProperty({ example: '01/2026', description: 'Nhãn hiển thị trên trục biểu đồ' })
  label: string;
}

export class EngagementCategorySummaryDto extends EngagementTotalsDto {
  @ApiProperty({ example: 'BAO_HY', description: 'Mã chuyên mục bài viết đã chuẩn hóa' })
  category: string;

  @ApiProperty({ example: 'Báo hỷ', description: 'Nhãn hiển thị của chuyên mục bài viết' })
  categoryLabel: string;
}

/**
 * UC-38 / BR-11: Chỉ cung cấp số liệu thống kê tương tác mô tả thực tế cho biểu đồ/bảng.
 * Tuyệt đối KHÔNG trả về điểm gắn kết (engagementScore), xếp hạng hay nhãn đánh giá tự động.
 */
export class EngagementReportDto {
  @ApiProperty() clanId: string;
  @ApiProperty({ enum: ENGAGEMENT_SCOPES }) scope: EngagementScopeDto;
  @ApiProperty({ nullable: true, type: String }) branchId: string | null;
  @ApiProperty({ nullable: true, type: String }) branchName: string | null;
  @ApiProperty({ example: '2026-01' }) fromMonth: string;
  @ApiProperty({ example: '2026-12' }) toMonth: string;
  @ApiProperty({ type: EngagementTotalsDto }) totals: EngagementTotalsDto;
  @ApiProperty({
    type: [EngagementMonthPointDto],
    description: 'Chuỗi số liệu theo từng tháng cho biểu đồ; tháng không có dữ liệu trả 0',
  })
  months: EngagementMonthPointDto[];
  @ApiProperty({
    type: [EngagementCategorySummaryDto],
    description: 'Phân bổ số liệu tương tác theo từng chuyên mục bài viết trong kỳ',
  })
  byCategory: EngagementCategorySummaryDto[];
  @ApiProperty({
    description: 'Quy tắc chốt số liệu (khớp v_tuong_tac_bai_viet)',
  })
  countingRule: string;
  @ApiProperty({
    description:
      'Ghi chú BR-11: số liệu mô tả trung lập, việc đánh giá mức độ gắn kết do con người thực hiện',
  })
  note: string;
  @ApiProperty() generatedAt: string;
}
