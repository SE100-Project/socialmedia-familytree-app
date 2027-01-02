import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType, Gender, MemberStatus, RelationType, VisibilityScope } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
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
import { CursorPaginationDto } from '../common/pagination.dto';
import { PERSON_NAME_INVALID_MESSAGE, PERSON_NAME_REGEX } from '../common/person-name';
import { PlacementRelation } from './genealogy.helpers';
import { normalizeVisibilityScopeInput } from './profile-privacy.mapper';

export { PlacementRelation };

export enum CreatorRelationToAncestor {
  CHILD = 'CHILD',
  DESCENDANT = 'DESCENDANT',
  UNKNOWN = 'UNKNOWN',
}

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

const parseOptionalBoolean = () =>
  Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1') return true;
      if (normalized === 'false' || normalized === '0') return false;
    }
    return value;
  });

export class AncestorProfileInputDto {
  @ApiProperty({ example: 'Nguyễn Văn Tổ', description: 'Họ tên cụ tổ (thế hệ 1)' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên tổ tiên không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName: string;

  @ApiProperty({ enum: Gender, example: Gender.MALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ' })
  gender: Gender;

  @ApiPropertyOptional({ example: '1920-01-01', description: 'Ngày sinh (ISO 8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string;

  @ApiPropertyOptional({ example: '1990-05-10', description: 'Ngày mất (ISO 8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày mất phải đúng định dạng ISO 8601' })
  deathDate?: string;

  @ApiPropertyOptional({ enum: CalendarType, example: CalendarType.LUNAR })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'Loại lịch ngày mất phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType;

  @ApiPropertyOptional({
    enum: [MemberStatus.ALIVE, MemberStatus.DECEASED],
    default: MemberStatus.DECEASED,
  })
  @IsOptional()
  @IsIn([MemberStatus.ALIVE, MemberStatus.DECEASED], {
    message: 'Trạng thái chỉ được là ALIVE hoặc DECEASED',
  })
  status?: MemberStatus;

  @ApiPropertyOptional({ example: 'Thủy tổ lập họ' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(1000)
  bio?: string;
}

export class IntermediateProfileInputDto {
  @ApiProperty({ example: 'Nguyễn Văn Trung', description: 'Họ tên thành viên đời trung gian' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên đời trung gian không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName: string;

  @ApiProperty({ enum: Gender, example: Gender.MALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ' })
  gender: Gender;

  @ApiProperty({
    enum: [MemberStatus.ALIVE, MemberStatus.DECEASED],
    example: MemberStatus.DECEASED,
  })
  @IsIn([MemberStatus.ALIVE, MemberStatus.DECEASED], {
    message: 'Trạng thái chỉ được là ALIVE hoặc DECEASED',
  })
  status: MemberStatus;

  @ApiPropertyOptional({ example: '1945-01-01', description: 'Ngày sinh (ISO 8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string;
}

export class CreatorProfileInputDto {
  @ApiProperty({
    example: 'Nguyễn Văn An',
    description: 'Họ tên Trưởng họ đầu tiên (người khởi tạo)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên người khởi tạo không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName: string;

  @ApiProperty({ enum: Gender, example: Gender.MALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ' })
  gender: Gender;

  @ApiPropertyOptional({
    example: 3,
    description:
      'Đời thứ của người khởi tạo (chỉ dùng khi relationToAncestor là UNKNOWN; để trống nếu chưa rõ)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  generation?: number;

  @ApiPropertyOptional({ example: '1970-03-15', description: 'Ngày sinh (ISO 8601)' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string;

  @ApiPropertyOptional({ example: 'Trưởng họ đời thứ 3' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(1000)
  bio?: string;

  @ApiPropertyOptional({
    enum: CreatorRelationToAncestor,
    default: CreatorRelationToAncestor.UNKNOWN,
    description: 'Quan hệ của người khởi tạo với Cụ Tổ: CHILD, DESCENDANT hoặc UNKNOWN',
  })
  @IsOptional()
  @IsEnum(CreatorRelationToAncestor, {
    message: 'relationToAncestor phải là CHILD, DESCENDANT hoặc UNKNOWN',
  })
  relationToAncestor?: CreatorRelationToAncestor;

  @ApiPropertyOptional({
    type: [IntermediateProfileInputDto],
    description:
      'Danh sách các đời trung gian từ con của Cụ Tổ xuống cha/mẹ của người khởi tạo (tối đa 20 người, chỉ dùng với DESCENDANT)',
  })
  @IsOptional()
  @IsArray({ message: 'intermediates phải là một danh sách' })
  @ArrayMaxSize(20, { message: 'Tối đa 20 đời trung gian khi khởi tạo dòng họ' })
  @ValidateNested({ each: true })
  @Type(() => IntermediateProfileInputDto)
  intermediates?: IntermediateProfileInputDto[];
}

export class CreateClanDto {
  @ApiProperty({ example: 'Dòng họ Nguyễn Văn', description: 'Tên dòng họ' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên dòng họ không được để trống' })
  @MaxLength(120)
  name: string;

  @ApiPropertyOptional({
    example: 'CLAN-NGUYEN-01',
    description: 'Mã dòng họ duy nhất (tự sinh nếu bỏ trống)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Mã dòng họ không được chỉ chứa khoảng trắng' })
  @MaxLength(40)
  @Matches(/^[A-Za-z0-9_-]+$/, {
    message: 'Mã dòng họ chỉ được gồm chữ cái, số, dấu gạch ngang hoặc gạch dưới',
  })
  clanCode?: string;

  @ApiPropertyOptional({
    description:
      'Mã khởi tạo do người quản trị máy chủ cấp; bắt buộc khi máy chủ đặt CLAN_SETUP_CODE',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(128)
  setupCode?: string;

  @ApiProperty({ type: AncestorProfileInputDto })
  @ValidateNested()
  @Type(() => AncestorProfileInputDto)
  ancestor: AncestorProfileInputDto;

  @ApiProperty({ type: CreatorProfileInputDto })
  @ValidateNested()
  @Type(() => CreatorProfileInputDto)
  creator: CreatorProfileInputDto;
}

export class ListBranchesQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ description: 'Tìm kiếm theo tên chi (không phân biệt hoa thường)' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class CreateBranchDto {
  @ApiProperty({ example: 'Chi Ba', description: 'Tên chi trong dòng họ' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên chi không được để trống' })
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'ID hồ sơ Trưởng chi được chỉ định ngay (tùy chọn)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchHeadProfileId phải là UUID hợp lệ' })
  branchHeadProfileId?: string;
}

export class UpdateBranchDto {
  @ApiPropertyOptional({ example: 'Chi Ba (Cành Đông)' })
  @IsOptional()
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Tên chi không được để trống' })
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'ID hồ sơ Trưởng chi mới; truyền null để bỏ trống Trưởng chi (BR-04)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'branchHeadProfileId phải là UUID hợp lệ' })
  branchHeadProfileId?: string | null;
}

export class CreateProfileDto {
  @ApiPropertyOptional({
    nullable: true,
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'ID chi (null nếu thuộc gốc toàn họ)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string | null;

  @ApiProperty({ example: 'Nguyễn Minh Quân' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName: string;

  @ApiProperty({ enum: Gender, example: Gender.MALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ' })
  gender: Gender;

  @ApiPropertyOptional({ example: '1999-09-20' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string;

  @ApiPropertyOptional({ example: '2024-02-01' })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày mất phải đúng định dạng ISO 8601' })
  deathDate?: string;

  @ApiPropertyOptional({ enum: CalendarType })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'Loại lịch ngày mất phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType;

  @ApiPropertyOptional({
    enum: [MemberStatus.ALIVE, MemberStatus.DECEASED],
    default: MemberStatus.ALIVE,
  })
  @IsOptional()
  @IsIn([MemberStatus.ALIVE, MemberStatus.DECEASED], {
    message: 'Trạng thái tạo mới chỉ được là ALIVE hoặc DECEASED',
  })
  status?: MemberStatus;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  generation?: number;

  @ApiPropertyOptional({ example: 'Kỹ sư phần mềm' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(1000)
  bio?: string;
}

export class UpdateProfileDto {
  @ApiProperty({
    example: '2026-10-25T08:00:00.000Z',
    description: 'Giá trị updatedAt hiện có của hồ sơ để khóa lạc quan (tránh ghi đè đồng thời)',
  })
  @IsISO8601({}, { message: 'expectedUpdatedAt phải đúng định dạng ISO 8601' })
  expectedUpdatedAt: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'ID MediaAsset ảnh chân dung phả hệ' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID('all', { message: 'portraitMediaId phải là UUID hợp lệ' })
  portraitMediaId?: string | null;

  @ApiPropertyOptional({ example: 'Nguyễn Minh Quân' })
  @IsOptional()
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên không được để trống' })
  @MaxLength(120)
  @Matches(PERSON_NAME_REGEX, { message: PERSON_NAME_INVALID_MESSAGE })
  fullName?: string;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ' })
  gender?: Gender;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({}, { message: 'Ngày mất phải đúng định dạng ISO 8601' })
  deathDate?: string | null;

  @ApiPropertyOptional({ enum: CalendarType, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEnum(CalendarType, { message: 'Loại lịch ngày mất phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType | null;

  @ApiPropertyOptional({ enum: [MemberStatus.ALIVE, MemberStatus.DECEASED] })
  @IsOptional()
  @IsIn([MemberStatus.ALIVE, MemberStatus.DECEASED], {
    message: 'Trạng thái cập nhật chỉ được là ALIVE hoặc DECEASED (muốn xóa hãy dùng DELETE)',
  })
  status?: MemberStatus;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  generation?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @trimString()
  @IsString()
  @MaxLength(1000)
  bio?: string | null;
}

export class SoftDeleteProfileQueryDto {
  @ApiPropertyOptional({
    example: '2026-10-25T08:00:00.000Z',
    description: 'Tùy chọn khóa lạc quan ISO 8601 khi xóa mềm',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'expectedUpdatedAt phải đúng định dạng ISO 8601' })
  expectedUpdatedAt?: string;
}

export class FindDuplicateProfilesQueryDto {
  @ApiProperty({
    example: 'Nguyễn Minh Quân',
    description: 'Họ tên cần đối chiếu hồ sơ nghi trùng trong dòng họ (UC-10)',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên không được để trống' })
  @MaxLength(120)
  fullName: string;

  @ApiPropertyOptional({
    example: '1999-09-20',
    description: 'Ngày sinh (ISO 8601) để ưu tiên khớp chính xác',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601' })
  birthDate?: string;

  @ApiPropertyOptional({ description: 'Loại trừ ID hồ sơ đang sửa khỏi kết quả nghi trùng' })
  @IsOptional()
  @IsUUID('all', { message: 'excludeProfileId phải là UUID hợp lệ' })
  excludeProfileId?: string;
}

export class ListProfilesQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ description: 'Lọc theo chi' })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({ description: 'Lọc theo đời/thế hệ' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  generation?: number;

  @ApiPropertyOptional({
    enum: MemberStatus,
    description: 'Lọc theo trạng thái (mặc định trả toàn bộ kể cả REMOVED trừ khi chỉ định)',
  })
  @IsOptional()
  @IsEnum(MemberStatus)
  status?: MemberStatus;

  @ApiPropertyOptional({ description: 'Tìm kiếm theo họ tên (không phân biệt hoa thường)' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(120)
  search?: string;

  @ApiPropertyOptional({
    description:
      'Chỉ lấy các hồ sơ chưa liên kết tài khoản (phục vụ hộp duyệt gia nhập UC-05 / B2-05)',
  })
  @IsOptional()
  @parseOptionalBoolean()
  @IsBoolean({ message: 'unlinkedOnly phải là giá trị boolean (true/false)' })
  unlinkedOnly?: boolean;
}

export class CreateRelationshipDto {
  @ApiProperty({ enum: RelationType, example: RelationType.PARENT_CHILD })
  @IsEnum(RelationType, { message: 'Loại quan hệ phải là PARENT_CHILD hoặc SPOUSE' })
  type: RelationType;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440001',
    description: 'Hồ sơ nguồn (với PARENT_CHILD là ID cha/mẹ)',
  })
  @IsUUID('all', { message: 'fromId phải là UUID hợp lệ' })
  fromId: string;

  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440002',
    description: 'Hồ sơ đích (với PARENT_CHILD là ID con)',
  })
  @IsUUID('all', { message: 'toId phải là UUID hợp lệ' })
  toId: string;

  @ApiPropertyOptional({
    example: '2000-06-18',
    description: 'Ngày bắt đầu quan hệ (VD ngày cưới)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'startDate phải đúng định dạng ISO 8601' })
  startDate?: string;
}

export class ListRelationshipsQueryDto {
  @ApiPropertyOptional({ description: 'Lọc các quan hệ liên quan đến một hồ sơ cụ thể' })
  @IsOptional()
  @IsUUID('all', { message: 'profileId phải là UUID hợp lệ' })
  profileId?: string;
}

export class PlaceProfileDto {
  @ApiProperty({
    format: 'uuid',
    description: 'ID hồ sơ đang chờ xếp vị trí cần nối vào cây',
  })
  @IsUUID('all', { message: 'profileId phải là UUID hợp lệ' })
  profileId: string;

  @ApiProperty({
    enum: PlacementRelation,
    description: 'Quan hệ của profileId với relativeProfileId (CHILD_OF, PARENT_OF, SPOUSE_OF)',
  })
  @IsEnum(PlacementRelation, {
    message: 'Quan hệ phải là CHILD_OF, PARENT_OF hoặc SPOUSE_OF',
  })
  relation: PlacementRelation;

  @ApiProperty({
    format: 'uuid',
    description: 'ID hồ sơ người thân để nối quan hệ',
  })
  @IsUUID('all', { message: 'relativeProfileId phải là UUID hợp lệ' })
  relativeProfileId: string;

  @ApiProperty({
    example: 'Bổ sung vị trí trên cây theo xác minh của dòng họ',
    description: 'Lý do nối hồ sơ vào cây gia phả (bắt buộc)',
  })
  @trimString()
  @IsString({ message: 'Lý do phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do nối hồ sơ vào cây gia phả' })
  @MaxLength(1000, { message: 'Lý do không vượt quá 1000 ký tự' })
  reason: string;
}

const normalizeScope = () => Transform(({ value }) => normalizeVisibilityScopeInput(value));

const trimOptionalNullableString = () =>
  Transform(({ value }) => {
    if (value === undefined || value === null) return value;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  });

/**
 * UC-11 (B3-06): DTO cho phép thành viên tự cập nhật các trường cá nhân được phép
 * trên hồ sơ của chính mình (có kiểm tra version khóa lạc quan).
 * Các trường phả hệ (họ tên, chi, thế hệ, trạng thái, ngày mất) không được sửa qua endpoint này.
 */
export class UpdateMyPersonalInfoDto {
  @ApiProperty({
    example: 1,
    description: 'Phiên bản hiện tại của hồ sơ dùng cho khóa lạc quan (optimistic locking)',
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt({ message: 'expectedVersion phải là số nguyên dương' })
  @Min(1, { message: 'expectedVersion tối thiểu là 1' })
  expectedVersion!: number;

  @ApiPropertyOptional({
    example: '0909123456',
    nullable: true,
    description: 'Số điện thoại liên hệ cá nhân (8–15 chữ số, hỗ trợ +84)',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Số điện thoại phải là chuỗi ký tự' })
  @Matches(/^\+?[0-9]{8,15}$/, {
    message: 'Số điện thoại phải gồm 8–15 chữ số (có thể bắt đầu bằng dấu +)',
  })
  phone?: string | null;

  @ApiPropertyOptional({
    example: 'nguyen.an@example.com',
    nullable: true,
    description: 'Email liên hệ cá nhân',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsEmail({}, { message: 'Email không đúng định dạng' })
  @MaxLength(254, { message: 'Email tối đa 254 ký tự' })
  email?: string | null;

  @ApiPropertyOptional({
    example: '123 Lê Lợi, Quận 1, TP.HCM',
    nullable: true,
    description: 'Địa chỉ hiện tại',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Địa chỉ phải là chuỗi ký tự' })
  @MaxLength(500, { message: 'Địa chỉ tối đa 500 ký tự' })
  address?: string | null;

  @ApiPropertyOptional({
    example: 'Đặng Giang, Hải Phòng',
    nullable: true,
    description: 'Quê quán',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Quê quán phải là chuỗi ký tự' })
  @MaxLength(300, { message: 'Quê quán tối đa 300 ký tự' })
  hometown?: string | null;

  @ApiPropertyOptional({
    example: '1995-11-05',
    nullable: true,
    description: 'Ngày sinh (ISO 8601 YYYY-MM-DD, không vượt quá ngày hiện tại)',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601({}, { message: 'Ngày sinh phải đúng định dạng ISO 8601 (YYYY-MM-DD)' })
  birthDate?: string | null;

  @ApiPropertyOptional({
    example: 'Kỹ sư phần mềm, yêu thích lịch sử gia tộc',
    nullable: true,
    description: 'Tiểu sử cá nhân',
  })
  @IsOptional()
  @trimOptionalNullableString()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Tiểu sử phải là chuỗi ký tự' })
  @MaxLength(1000, { message: 'Tiểu sử tối đa 1000 ký tự' })
  bio?: string | null;
}

/**
 * Bản đồ 7 trường cá nhân theo mã tiếng Việt trong `cau_hinh_rieng_tu`.
 */
export class PrivacyFieldsMapDto {
  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Số điện thoại' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'SO_DIEN_THOAI chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  SO_DIEN_THOAI?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Email' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'EMAIL chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  EMAIL?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Địa chỉ' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'DIA_CHI chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  DIA_CHI?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Quê quán' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'QUE_QUAN chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  QUE_QUAN?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Ngày sinh' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'NGAY_SINH chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  NGAY_SINH?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Tiểu sử' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'TIEU_SU chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  TIEU_SU?: VisibilityScope;

  @ApiPropertyOptional({ enum: VisibilityScope, description: 'Phạm vi hiển thị Ảnh đại diện' })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'ANH_DAI_DIEN chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  ANH_DAI_DIEN?: VisibilityScope;
}

/**
 * UC-41 (B3-06): DTO cấu hình phạm vi hiển thị (`CHI_TOI`/`PRIVATE`, `TRONG_CHI`/`BRANCH`, `TOAN_HO`/`CLAN`)
 * cho 7 trường cá nhân theo bảng `cau_hinh_rieng_tu`.
 */
export class UpdateMyPrivacySettingsDto {
  @ApiPropertyOptional({
    enum: VisibilityScope,
    description:
      'Phạm vi hiển thị Số điện thoại (chấp nhận CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'phoneScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  phoneScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Email (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'emailScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  emailScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Địa chỉ (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'addressScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  addressScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Quê quán (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'hometownScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  hometownScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Ngày sinh (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'birthDateScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  birthDateScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Tiểu sử (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'bioScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  bioScope?: VisibilityScope;

  @ApiPropertyOptional({
    enum: VisibilityScope,
    description: 'Phạm vi hiển thị Ảnh đại diện (CHI_TOI/PRIVATE, TRONG_CHI/BRANCH, TOAN_HO/CLAN)',
  })
  @IsOptional()
  @normalizeScope()
  @IsEnum(VisibilityScope, {
    message: 'avatarScope chỉ chấp nhận PRIVATE/CHI_TOI, BRANCH/TRONG_CHI hoặc CLAN/TOAN_HO',
  })
  avatarScope?: VisibilityScope;

  @ApiPropertyOptional({
    type: () => PrivacyFieldsMapDto,
    description: 'Bản đồ 7 trường theo mã cau_hinh_rieng_tu (SO_DIEN_THOAI..ANH_DAI_DIEN)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => PrivacyFieldsMapDto)
  fields?: PrivacyFieldsMapDto;
}

export class TransferClanHeadDto {
  @ApiProperty({ description: 'ID hồ sơ thành viên kế nhiệm (phải ALIVE, có tài khoản ACTIVE cùng họ)' })
  @IsUUID('all', { message: 'successorProfileId phải là UUID hợp lệ' })
  successorProfileId: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Danh sách branchId của các chi có Trưởng chi đương nhiệm đã đồng ý (luồng thường)',
  })
  @IsOptional()
  @IsArray({ message: 'agreedBranchIds phải là danh sách UUID' })
  @IsUUID('all', { each: true, message: 'Mỗi phần tử agreedBranchIds phải là UUID hợp lệ' })
  agreedBranchIds?: string[];

  @ApiPropertyOptional({
    description: 'Căn cứ biên bản họp họ (bắt buộc khi fallbackNoBranchHeads = true)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(1000, { message: 'evidenceNote không được vượt quá 1000 ký tự' })
  evidenceNote?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Nhánh ngoại lệ khi dòng họ không còn Trưởng chi nào đương nhiệm (mẫu số = 0)',
  })
  @IsOptional()
  @IsBoolean({ message: 'fallbackNoBranchHeads phải là true hoặc false' })
  fallbackNoBranchHeads?: boolean;

  @ApiPropertyOptional({
    description: 'Ngày mất của Trưởng họ cũ (YYYY-MM-DD, bắt buộc ở nhánh ngoại lệ khi hồ sơ chưa DECEASED)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Ngày mất phải có định dạng YYYY-MM-DD' })
  deathDate?: string;

  @ApiPropertyOptional({
    enum: CalendarType,
    description: 'Loại lịch ngày mất (SOLAR/LUNAR, bắt buộc ở nhánh ngoại lệ khi hồ sơ chưa DECEASED)',
  })
  @IsOptional()
  @IsEnum(CalendarType, { message: 'deathCalendar phải là SOLAR hoặc LUNAR' })
  deathCalendar?: CalendarType;

  @ApiPropertyOptional({ description: 'Nơi an táng (tùy chọn khi ghi nhận qua đời ở nhánh ngoại lệ)' })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(300, { message: 'burialPlace không được vượt quá 300 ký tự' })
  burialPlace?: string;
}

export class ClanStatsDto {
  @ApiProperty() clanId: string;
  @ApiProperty() totalProfiles: number;
  @ApiProperty() aliveCount: number;
  @ApiProperty() deceasedCount: number;
  @ApiProperty() removedCount: number;
  @ApiProperty() branchCount: number;
  @ApiProperty() relationshipCount: number;
  @ApiProperty() maxGeneration: number;
}

/**
 * UC-41 (T41-1, T41-2): Query tùy chọn cho `GET /api/profiles/me/export`.
 * Nếu client truyền `profileId` khác với hồ sơ của chính mình -> trả `403 Forbidden`.
 */
export class ExportPersonalDataQueryDto {
  @ApiPropertyOptional({
    description: 'Chỉ dùng để kiểm tra phạm vi; nếu khác hồ sơ của chính mình sẽ trả 403',
  })
  @IsOptional()
  @IsUUID('all', { message: 'profileId phải là UUID hợp lệ' })
  profileId?: string;
}

/**
 * UC-41 (T41-3, T41-5, T41-6): Body cho `POST /api/profiles/me/anonymize`.
 */
export class RequestPersonalDataDeletionDto {
  @ApiPropertyOptional({
    description: 'Chỉ dùng để kiểm tra phạm vi; nếu khác hồ sơ của chính mình sẽ trả 403',
  })
  @IsOptional()
  @IsUUID('all', { message: 'profileId phải là UUID hợp lệ' })
  profileId?: string;

  @ApiProperty({
    example: true,
    description: 'Xác nhận hiểu rằng dữ liệu cá nhân sẽ bị ẩn danh và tài khoản sẽ bị khóa',
  })
  @IsBoolean({ message: 'confirm phải là kiểu boolean' })
  @Equals(true, {
    message: 'Vui lòng xác nhận yêu cầu ẩn danh dữ liệu cá nhân (confirm = true)',
  })
  confirm!: boolean;

  @ApiPropertyOptional({
    description: 'Lý do yêu cầu ẩn danh dữ liệu cá nhân (tùy chọn, tối đa 300 ký tự)',
  })
  @IsOptional()
  @trimString()
  @IsString()
  @MaxLength(300, { message: 'Lý do tối đa 300 ký tự' })
  reason?: string;
}

export interface PersonalDataExportDto {
  exportedAt: string;
  retentionNotice: string;
  account: {
    id: string;
    accountCode: string;
    displayName: string | null;
    phone: string;
    email: string | null;
    authType: string;
    status: string;
    gender: string | null;
    birthDate: string | null;
    createdAt: string;
  } | null;
  profile: {
    id: string;
    clanId: string;
    clanName: string | null;
    clanCode: string | null;
    branchId: string | null;
    branchName: string | null;
    fullName: string;
    gender: string;
    status: string;
    generation: number | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    hometown: string | null;
    birthDate: string | null;
    bio: string | null;
    createdAt: string;
    updatedAt: string;
  };
  privacy: {
    profileId: string;
    phoneScope: VisibilityScope;
    emailScope: VisibilityScope;
    addressScope: VisibilityScope;
    hometownScope: VisibilityScope;
    birthDateScope: VisibilityScope;
    bioScope: VisibilityScope;
    avatarScope: VisibilityScope;
    updatedAt: string | null;
  };
  roles: Array<{
    type: string;
    clanId: string;
    branchId: string | null;
    validFrom: string;
    validTo: string | null;
  }>;
  summary: {
    postCount: number;
    commentCount: number;
    contributionCount: number;
  };
}

export interface PersonalDataAnonymizationResultDto {
  profileId: string;
  accountId: string;
  profileStatus: MemberStatus;
  accountStatus: string;
  revokedRoleCount: number;
  anonymizedAt: string;
  preservedRecords: {
    genealogyNodeAndEdges: true;
    financialTransactions: true;
    auditLogs: true;
  };
  message: string;
}
