import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Gender, JoinRelationKind, JoinRequestKind, RequestStatus } from '@prisma/client';
import { CursorPaginationDto } from '../common/pagination.dto';
import { PlacementRelation } from '../genealogy/genealogy.helpers';

export { PlacementRelation };

export enum PlacementMode {
  CONNECT = 'CONNECT',
  UNDETERMINED = 'UNDETERMINED',
}

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateJoinRequestDto {
  @ApiProperty({
    enum: JoinRequestKind,
    description:
      'Hình thức xin gia nhập: theo mã dòng họ (BY_CLAN_CODE) hoặc theo mã tài khoản người thân (BY_ACCOUNT_CODE)',
    example: JoinRequestKind.BY_CLAN_CODE,
  })
  @IsEnum(JoinRequestKind, {
    message: 'Hình thức xin gia nhập phải là BY_CLAN_CODE hoặc BY_ACCOUNT_CODE',
  })
  kind: JoinRequestKind;

  @ApiProperty({
    description: 'Mã dòng họ (nếu BY_CLAN_CODE) hoặc Mã tài khoản người thân (nếu BY_ACCOUNT_CODE)',
    example: 'CLAN-NGUYEN-DG',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng cung cấp mã tham chiếu (mã gia phả hoặc mã tài khoản)' })
  @MaxLength(64, { message: 'Mã tham chiếu quá dài' })
  referenceCode: string;

  @ApiPropertyOptional({
    enum: JoinRelationKind,
    default: JoinRelationKind.OTHER,
    description:
      'Loại quan hệ với người thân (CHILD_OF, PARENT_OF, SPOUSE_OF, OTHER). Bỏ trống được xem là OTHER.',
  })
  @IsOptional()
  @IsEnum(JoinRelationKind, {
    message: 'Loại quan hệ phải là CHILD_OF, PARENT_OF, SPOUSE_OF hoặc OTHER',
  })
  relationKind?: JoinRelationKind;

  @ApiPropertyOptional({
    description:
      'Tên người thân tham chiếu (bắt buộc khi chọn BY_CLAN_CODE với quan hệ CHILD_OF/PARENT_OF/SPOUSE_OF, tối đa 120 ký tự)',
    example: 'Nguyễn Văn An',
  })
  @trimString()
  @ValidateIf((obj: Partial<CreateJoinRequestDto>) => {
    const isStructured =
      obj.relationKind !== undefined && obj.relationKind !== JoinRelationKind.OTHER;
    return (
      (obj.kind === JoinRequestKind.BY_CLAN_CODE && isStructured) ||
      obj.relativeName !== undefined
    );
  })
  @IsString({ message: 'Tên người thân phải là chuỗi ký tự' })
  @ValidateIf((obj: Partial<CreateJoinRequestDto>) => {
    const isStructured =
      obj.relationKind !== undefined && obj.relationKind !== JoinRelationKind.OTHER;
    return obj.kind === JoinRequestKind.BY_CLAN_CODE && isStructured;
  })
  @IsNotEmpty({ message: 'Vui lòng nhập tên người thân khi chọn quan hệ cụ thể' })
  @MaxLength(120, { message: 'Tên người thân không vượt quá 120 ký tự' })
  relativeName?: string;

  @ApiPropertyOptional({
    description:
      'Quan hệ với người thân hoặc vai vế đề nghị (bắt buộc khi relationKind là OTHER hoặc bỏ trống; tự ghép nếu trống với quan hệ có cấu trúc)',
    example: 'Con trai ông Nguyễn Văn Bình (Chi Trưởng)',
  })
  @trimString()
  @ValidateIf(
    (obj: Partial<CreateJoinRequestDto>) =>
      !obj.relationKind ||
      obj.relationKind === JoinRelationKind.OTHER ||
      obj.declaredRelation !== undefined,
  )
  @IsString({ message: 'Quan hệ hoặc vai vế khai báo phải là chuỗi ký tự' })
  @ValidateIf(
    (obj: Partial<CreateJoinRequestDto>) =>
      !obj.relationKind || obj.relationKind === JoinRelationKind.OTHER,
  )
  @IsNotEmpty({
    message: ({ object }) => {
      const kind = (object as Partial<CreateJoinRequestDto> | undefined)?.kind;
      if (kind === JoinRequestKind.BY_ACCOUNT_CODE) {
        return 'Vui lòng khai báo mối quan hệ với người thân (FR-04)';
      }
      if (kind === JoinRequestKind.BY_CLAN_CODE) {
        return 'Vui lòng khai báo vai vế hoặc vị trí đề nghị trong dòng họ (FR-05)';
      }
      return 'Vui lòng khai báo quan hệ hoặc vai vế đề nghị khi xin gia nhập';
    },
  })
  @MaxLength(200, { message: 'Quan hệ khai báo không vượt quá 200 ký tự' })
  declaredRelation?: string;

  @ApiPropertyOptional({
    description:
      'Mã chi nhánh muốn xin gia nhập (tùy chọn; với BY_ACCOUNT_CODE nếu khác chi của người thân sẽ định tuyến lên Trưởng họ theo BR-02)',
    example: 'uuid-branch-1',
  })
  @trimString()
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'ID hồ sơ thành viên định vị cụ thể (nếu có)',
    example: 'uuid-profile-1',
  })
  @trimString()
  @IsOptional()
  @IsString()
  targetProfileId?: string;
}

export class CreateProfileDataDto {
  @ApiProperty({ example: 'Nguyễn Văn C' })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Họ tên thành viên không được để trống' })
  @MaxLength(120, { message: 'Họ tên thành viên không vượt quá 120 ký tự' })
  fullName: string;

  @ApiProperty({ enum: Gender, example: Gender.MALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ (MALE, FEMALE, OTHER)' })
  gender: Gender;

  @ApiPropertyOptional({ example: '1995-08-20' })
  @IsOptional()
  @IsDateString({}, { message: 'Ngày sinh phải có định dạng YYYY-MM-DD' })
  birthDate?: string;

  @ApiPropertyOptional({ example: 4, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Thế hệ phải là số nguyên' })
  @Min(1, { message: 'Thế hệ phải từ 1 trở lên' })
  @Max(50, { message: 'Thế hệ không được vượt quá 50' })
  generation?: number;

  @ApiPropertyOptional({ example: 'uuid-branch-1' })
  @trimString()
  @IsOptional()
  @IsString()
  branchId?: string;
}

export class JoinPlacementDto {
  @ApiProperty({
    enum: PlacementMode,
    description: 'CONNECT (nối quan hệ ngay khi duyệt) hoặc UNDETERMINED (chờ xếp vị trí)',
    example: PlacementMode.CONNECT,
  })
  @IsEnum(PlacementMode, { message: 'Chế độ xếp vị trí phải là CONNECT hoặc UNDETERMINED' })
  mode: PlacementMode;

  @ApiPropertyOptional({
    enum: PlacementRelation,
    description: 'Quan hệ của người được duyệt với người thân (bắt buộc khi mode = CONNECT)',
  })
  @ValidateIf((obj: Partial<JoinPlacementDto>) => obj.mode === PlacementMode.CONNECT)
  @IsEnum(PlacementRelation, {
    message: 'Quan hệ xếp vị trí phải là CHILD_OF, PARENT_OF hoặc SPOUSE_OF',
  })
  relation?: PlacementRelation;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'ID hồ sơ người thân để nối quan hệ (bắt buộc khi mode = CONNECT)',
  })
  @ValidateIf((obj: Partial<JoinPlacementDto>) => obj.mode === PlacementMode.CONNECT)
  @trimString()
  @IsUUID('all', { message: 'relativeProfileId phải là UUID hợp lệ' })
  relativeProfileId?: string;
}

export class ApproveJoinRequestDto {
  @ApiPropertyOptional({
    description: 'ID hồ sơ có sẵn chưa có chủ để liên kết (nếu chọn hồ sơ sẵn có)',
    example: 'uuid-profile-1',
  })
  @trimString()
  @IsOptional()
  @IsString()
  profileId?: string;

  @ApiPropertyOptional({
    description: 'Dữ liệu tạo hồ sơ mới nếu người xin gia nhập chưa có hồ sơ trên cây',
    type: CreateProfileDataDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreateProfileDataDto)
  newProfileData?: CreateProfileDataDto;

  @ApiPropertyOptional({
    description:
      'Lựa chọn xếp vị trí trên cây (bắt buộc trừ khi duyệt vào hồ sơ có sẵn đã có vị trí)',
    type: JoinPlacementDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => JoinPlacementDto)
  placement?: JoinPlacementDto;

  @ApiPropertyOptional({
    description: 'Lý do hoặc ghi chú phê duyệt',
    example: 'Đã xác minh đúng là con trưởng chi',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Lý do phê duyệt không vượt quá 500 ký tự' })
  reason?: string;
}

export class EscalateJoinRequestDto {
  @ApiProperty({
    description: 'Lý do chuyển cấp yêu cầu gia nhập lên Trưởng họ (bắt buộc)',
    example: 'Người thân thuộc chi khác, đề nghị Trưởng họ xem xét phê duyệt',
  })
  @trimString()
  @IsString({ message: 'Lý do chuyển cấp phải là chuỗi văn bản' })
  @IsNotEmpty({ message: 'Vui lòng nhập lý do chuyển cấp lên Trưởng họ' })
  @MaxLength(500, { message: 'Lý do chuyển cấp không vượt quá 500 ký tự' })
  reason: string;
}

export class RejectJoinRequestDto {
  @ApiProperty({
    description: 'Lý do từ chối (bắt buộc theo BR-12 / UC-05)',
    example: 'Thông tin nhân thân không chính xác',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do từ chối' })
  @MaxLength(500, { message: 'Lý do từ chối không vượt quá 500 ký tự' })
  reason: string;
}

export class ListJoinRequestsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ enum: RequestStatus, description: 'Lọc theo trạng thái yêu cầu' })
  @IsOptional()
  @IsEnum(RequestStatus)
  status?: RequestStatus;

  @ApiPropertyOptional({ description: 'Lọc theo ID dòng họ' })
  @trimString()
  @IsOptional()
  @IsString()
  clanId?: string;

  @ApiPropertyOptional({ description: 'Lọc theo ID chi nhánh' })
  @trimString()
  @IsOptional()
  @IsString()
  branchId?: string;
}
