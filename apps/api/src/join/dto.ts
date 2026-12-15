import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Gender, JoinRequestKind, RequestStatus } from '@prisma/client';
import { CursorPaginationDto } from '../common/pagination.dto';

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

  @ApiProperty({
    description:
      'Quan hệ với người thân (bắt buộc khi dùng BY_ACCOUNT_CODE theo FR-04) hoặc vai vế/vị trí đề nghị trong dòng họ (bắt buộc khi dùng BY_CLAN_CODE theo FR-05)',
    example: 'Con trai ông Nguyễn Văn Bình (Chi Trưởng)',
  })
  @trimString()
  @IsString({ message: 'Quan hệ hoặc vai vế khai báo phải là chuỗi ký tự' })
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
  declaredRelation: string;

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
    description: 'Lý do hoặc ghi chú phê duyệt',
    example: 'Đã xác minh đúng là con trưởng chi',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'Lý do phê duyệt không vượt quá 500 ký tự' })
  reason?: string;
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
