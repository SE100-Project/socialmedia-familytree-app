import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Gender, MemberStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const DEMOGRAPHIC_SCOPES = ['CLAN', 'BRANCH'] as const;
export type DemographicScopeDto = (typeof DEMOGRAPHIC_SCOPES)[number];

export const DEMOGRAPHIC_STATUS_FILTERS = ['ALL', 'ALIVE', 'DECEASED'] as const;
export type DemographicStatusFilterDto = (typeof DEMOGRAPHIC_STATUS_FILTERS)[number];

export const DEMOGRAPHIC_GENDER_BUCKETS = ['MALE', 'FEMALE', 'OTHER', 'UNKNOWN'] as const;
export type DemographicGenderBucketDto = (typeof DEMOGRAPHIC_GENDER_BUCKETS)[number];

export const DEMOGRAPHIC_EXPORT_FORMATS = ['csv'] as const;
export type DemographicExportFormatDto = (typeof DEMOGRAPHIC_EXPORT_FORMATS)[number];

const trimToUndefined = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  });

const trimUpperToUndefined = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed.toUpperCase();
  });

const trimLowerToUndefined = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed.toLowerCase();
  });

const parseOptionalYear = () =>
  Transform(({ value }: { value: unknown }) => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '') return undefined;
      return Number(trimmed);
    }
    return value;
  });

export class DemographicReportQueryDto {
  @ApiPropertyOptional({
    enum: DEMOGRAPHIC_SCOPES,
    description:
      'Phạm vi báo cáo: CLAN (toàn họ, chỉ Trưởng họ) hoặc BRANCH (theo chi). Mặc định CLAN với Trưởng họ, hoặc chi đang quản lý với Trưởng chi.',
  })
  @IsOptional()
  @trimUpperToUndefined()
  @IsIn(DEMOGRAPHIC_SCOPES, { message: 'Phạm vi báo cáo chỉ chấp nhận CLAN hoặc BRANCH' })
  scope?: DemographicScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID chi phái cần thống kê (không truyền cùng scope=CLAN)',
  })
  @IsOptional()
  @trimToUndefined()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    enum: DEMOGRAPHIC_STATUS_FILTERS,
    default: 'ALL',
    description:
      'Lọc trạng thái sống trên hồ sơ chính thức: ALL (còn sống + đã mất), ALIVE, hoặc DECEASED. Hồ sơ đã gỡ (REMOVED) luôn tách riêng theo BR-13.',
  })
  @IsOptional()
  @trimUpperToUndefined()
  @IsIn(DEMOGRAPHIC_STATUS_FILTERS, {
    message: 'Trạng thái sống chỉ chấp nhận ALL, ALIVE hoặc DECEASED',
  })
  status?: DemographicStatusFilterDto;

  @ApiPropertyOptional({
    example: 2026,
    minimum: 1900,
    maximum: 2200,
    description:
      'Năm báo cáo biến động mới sinh / mới kết hôn / qua đời (mặc định năm hiện tại theo giờ Việt Nam)',
  })
  @IsOptional()
  @parseOptionalYear()
  @IsInt({ message: 'Năm báo cáo phải là số nguyên' })
  @Min(1900, { message: 'Năm báo cáo phải từ 1900 đến 2200' })
  @Max(2200, { message: 'Năm báo cáo phải từ 1900 đến 2200' })
  year?: number;
}

export class ExportDemographicReportQueryDto extends DemographicReportQueryDto {
  @ApiPropertyOptional({ enum: DEMOGRAPHIC_EXPORT_FORMATS, default: 'csv' })
  @IsOptional()
  @trimLowerToUndefined()
  @IsIn(DEMOGRAPHIC_EXPORT_FORMATS, { message: 'Định dạng xuất chỉ hỗ trợ csv' })
  format?: DemographicExportFormatDto;
}

export class DemographicScopeTotalsDto {
  @ApiProperty({ description: 'Tổng hồ sơ chính thức trong phạm vi (= aliveCount + deceasedCount)' })
  totalOfficial: number;

  @ApiProperty({ description: 'Tổng hồ sơ còn sống (ALIVE) trong phạm vi' })
  aliveCount: number;

  @ApiProperty({ description: 'Tổng hồ sơ đã mất (DECEASED) trong phạm vi' })
  deceasedCount: number;

  @ApiProperty({ description: 'Tổng hồ sơ đã xóa mềm / khuyết danh (REMOVED, BR-13) trong phạm vi' })
  removedCount: number;
}

export class DemographicSummaryDto {
  @ApiProperty({
    description:
      'Tổng số hồ sơ chính thức khớp phạm vi và bộ lọc trạng thái (không đếm tài khoản, không đếm yêu cầu chờ duyệt)',
  })
  totalProfiles: number;

  @ApiProperty({ description: 'Số hồ sơ còn sống (ALIVE) trong tập lọc' })
  aliveCount: number;

  @ApiProperty({ description: 'Số hồ sơ đã mất (DECEASED) trong tập lọc' })
  deceasedCount: number;

  @ApiProperty({
    description: 'Số hồ sơ đã xóa mềm / khuyết danh (REMOVED, BR-13) trong phạm vi — không cộng vào totalProfiles',
  })
  removedCount: number;

  @ApiProperty({
    description: 'Số hồ sơ trong tập lọc đã liên kết với tài khoản (accountId hoặc AccountProfileLink)',
  })
  linkedAccountCount: number;

  @ApiProperty({ description: 'Số hồ sơ trong tập lọc chưa có tài khoản liên kết' })
  unlinkedProfileCount: number;

  @ApiProperty({ description: 'Số chi phái thuộc phạm vi báo cáo' })
  branchCount: number;

  @ApiProperty({ description: 'Đời cao nhất trong tập lọc (0 nếu không có hoặc tất cả chưa rõ đời)' })
  maxGeneration: number;

  @ApiProperty({ description: 'Số hồ sơ trong tập lọc chưa xác định thế hệ (generation = null)' })
  unknownGenerationCount: number;
}

export class DemographicGenderGroupDto {
  @ApiProperty({ enum: DEMOGRAPHIC_GENDER_BUCKETS })
  gender: DemographicGenderBucketDto;

  @ApiProperty({ example: 'Nam' })
  label: string;

  @ApiProperty()
  count: number;

  @ApiProperty()
  aliveCount: number;

  @ApiProperty()
  deceasedCount: number;

  @ApiProperty({ description: 'Tỷ lệ phần trăm trên totalProfiles (làm tròn 1 chữ số thập phân)' })
  percentage: number;
}

export class DemographicGenerationGroupDto {
  @ApiProperty({ nullable: true, type: Number, example: 1 })
  generation: number | null;

  @ApiProperty({ example: 'Đời 1' })
  label: string;

  @ApiProperty()
  count: number;

  @ApiProperty()
  maleCount: number;

  @ApiProperty()
  femaleCount: number;

  @ApiProperty()
  otherCount: number;

  @ApiProperty()
  aliveCount: number;

  @ApiProperty()
  deceasedCount: number;
}

export class DemographicBranchGroupDto {
  @ApiProperty({ nullable: true, type: String })
  branchId: string | null;

  @ApiProperty({ example: 'Chi Trưởng' })
  branchName: string;

  @ApiProperty()
  count: number;

  @ApiProperty()
  maleCount: number;

  @ApiProperty()
  femaleCount: number;

  @ApiProperty()
  otherCount: number;

  @ApiProperty()
  aliveCount: number;

  @ApiProperty()
  deceasedCount: number;

  @ApiProperty()
  linkedAccountCount: number;

  @ApiProperty()
  unlinkedProfileCount: number;
}

export class DemographicMonthChangeDto {
  @ApiProperty({ example: '2026-01' })
  month: string;

  @ApiProperty({ example: '01/2026' })
  label: string;

  @ApiProperty()
  birthCount: number;

  @ApiProperty()
  marriageCount: number;
}

export class DemographicBirthItemDto {
  @ApiProperty()
  profileId: string;

  @ApiProperty()
  fullName: string;

  @ApiProperty({ enum: Gender })
  gender: Gender;

  @ApiProperty({ example: '2026-05-12', description: 'Ngày sinh thực tế (YYYY-MM-DD)' })
  birthDate: string;

  @ApiProperty({ nullable: true, type: Number })
  generation: number | null;

  @ApiProperty({ nullable: true, type: String })
  branchId: string | null;

  @ApiProperty({ nullable: true, type: String })
  branchName: string | null;

  @ApiProperty({ enum: MemberStatus })
  status: MemberStatus;

  @ApiProperty()
  hasAccount: boolean;
}

export class DemographicMarriageSpouseDto {
  @ApiProperty({ nullable: true, type: String })
  profileId: string | null;

  @ApiProperty()
  fullName: string;

  @ApiProperty({ nullable: true, enum: Gender })
  gender: Gender | null;

  @ApiProperty({ nullable: true, type: Number })
  generation: number | null;

  @ApiProperty({ nullable: true, type: String })
  branchId: string | null;

  @ApiProperty({ nullable: true, type: String })
  branchName: string | null;

  @ApiProperty({ enum: MemberStatus })
  status: MemberStatus;

  @ApiProperty()
  isAnonymous: boolean;
}

export class DemographicMarriageItemDto {
  @ApiProperty()
  relationshipId: string;

  @ApiProperty({ example: '2026-08-20', description: 'Ngày kết hôn thực tế (YYYY-MM-DD)' })
  marriageDate: string;

  @ApiProperty({ type: DemographicMarriageSpouseDto })
  spouseA: DemographicMarriageSpouseDto;

  @ApiProperty({ type: DemographicMarriageSpouseDto })
  spouseB: DemographicMarriageSpouseDto;
}

export class DemographicChangesDto {
  @ApiProperty({ example: 2026 })
  year: number;

  @ApiProperty({ description: 'true nếu client không truyền year và hệ thống tự lấy năm hiện tại giờ Việt Nam' })
  yearDefaulted: boolean;

  @ApiProperty({ description: 'Số hồ sơ trong tập lọc có ngày sinh thuộc năm báo cáo' })
  birthCount: number;

  @ApiProperty({ description: 'Số hồ sơ có ngày sinh thuộc năm báo cáo nhưng bị che theo PrivacySetting.birthDateScope' })
  hiddenBirthCount: number;

  @ApiProperty({ description: 'Số cặp vợ/chồng có ngày kết hôn thực tế (startDate) thuộc năm báo cáo' })
  marriageCount: number;

  @ApiProperty({ description: 'Số hồ sơ DECEASED trong tập lọc có ngày mất thuộc năm báo cáo' })
  deathCount: number;

  @ApiProperty({ description: 'Số hồ sơ trong tập lọc chưa có ngày sinh (không gán vào năm đang chọn)' })
  missingBirthDateCount: number;

  @ApiProperty({ description: 'Số quan hệ vợ/chồng đang hiệu lực trong phạm vi chưa có ngày kết hôn' })
  missingMarriageDateCount: number;

  @ApiProperty({ description: 'Số hồ sơ DECEASED trong tập lọc chưa có ngày mất' })
  missingDeathDateCount: number;

  @ApiProperty({ description: 'true nếu danh sách mới sinh vượt giới hạn trả về' })
  birthsTruncated: boolean;

  @ApiProperty({ description: 'true nếu danh sách mới kết hôn vượt giới hạn trả về' })
  marriagesTruncated: boolean;

  @ApiProperty({ type: [DemographicMonthChangeDto] })
  byMonth: DemographicMonthChangeDto[];

  @ApiProperty({ type: [DemographicBirthItemDto] })
  births: DemographicBirthItemDto[];

  @ApiProperty({ type: [DemographicMarriageItemDto] })
  marriages: DemographicMarriageItemDto[];
}

export class DemographicReportDto {
  @ApiProperty()
  clanId: string;

  @ApiProperty({ enum: DEMOGRAPHIC_SCOPES })
  scope: DemographicScopeDto;

  @ApiProperty({ example: 'Toàn họ' })
  scopeLabel: string;

  @ApiProperty({ nullable: true, type: String })
  branchId: string | null;

  @ApiProperty({ nullable: true, type: String })
  branchName: string | null;

  @ApiProperty({ type: [String] })
  managedBranchIds: string[];

  @ApiProperty({ enum: DEMOGRAPHIC_STATUS_FILTERS })
  statusFilter: DemographicStatusFilterDto;

  @ApiProperty({ example: 2026 })
  year: number;

  @ApiProperty()
  yearDefaulted: boolean;

  @ApiProperty({ type: DemographicScopeTotalsDto })
  scopeTotals: DemographicScopeTotalsDto;

  @ApiProperty({ type: DemographicSummaryDto })
  summary: DemographicSummaryDto;

  @ApiProperty({ type: [DemographicGenderGroupDto] })
  byGender: DemographicGenderGroupDto[];

  @ApiProperty({ type: [DemographicGenerationGroupDto] })
  byGeneration: DemographicGenerationGroupDto[];

  @ApiProperty({ type: [DemographicBranchGroupDto] })
  byBranch: DemographicBranchGroupDto[];

  @ApiProperty({ type: DemographicChangesDto })
  changes: DemographicChangesDto;

  @ApiProperty()
  countingRule: string;

  @ApiProperty()
  generatedAt: string;
}
