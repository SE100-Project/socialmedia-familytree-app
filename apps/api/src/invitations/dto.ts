import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { RequestStatus } from '@prisma/client';
import { CursorPaginationDto } from '../common/pagination.dto';

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CreateInvitationDto {
  @ApiProperty({
    description: 'Mã tài khoản (accountCode) của người cần mời gia nhập',
    example: 'ACC00010',
  })
  @trimString()
  @IsString({ message: 'Mã tài khoản phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập mã tài khoản người cần mời' })
  @MaxLength(64, { message: 'Mã tài khoản không vượt quá 64 ký tự' })
  targetAccountCode: string;

  @ApiProperty({
    description: 'ID hồ sơ thành viên còn sống, chưa có tài khoản sở hữu trong phạm vi quản lý',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @trimString()
  @IsUUID('all', { message: 'ID hồ sơ thành viên không hợp lệ' })
  targetProfileId: string;

  @ApiPropertyOptional({
    description: 'Ghi chú vai vế / vị trí đề xuất cho người được mời (tùy chọn)',
    example: 'Thành viên Chi Trưởng — đời 4',
  })
  @trimString()
  @IsOptional()
  @IsString({ message: 'Vai vế đề xuất phải là chuỗi ký tự' })
  @MaxLength(120, { message: 'Vai vế đề xuất không vượt quá 120 ký tự' })
  proposedRole?: string;
}

export class ListMyInvitationsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    description: 'Mã con trỏ (UUID bản ghi cuối của trang trước)',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @trimString()
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  override cursor?: string = undefined;

  @ApiPropertyOptional({
    enum: RequestStatus,
    description: 'Lọc theo trạng thái lời mời (PENDING, APPROVED, REJECTED, CANCELLED)',
  })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Trạng thái lời mời không hợp lệ' })
  status?: RequestStatus;
}

export class ListInvitationsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    description: 'Mã con trỏ (UUID bản ghi cuối của trang trước)',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @trimString()
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  override cursor?: string = undefined;

  @ApiPropertyOptional({
    enum: RequestStatus,
    description: 'Lọc theo trạng thái lời mời (PENDING, APPROVED, REJECTED, CANCELLED)',
  })
  @IsOptional()
  @IsEnum(RequestStatus, { message: 'Trạng thái lời mời không hợp lệ' })
  status?: RequestStatus;

  @ApiPropertyOptional({
    description: 'Lọc theo ID chi nhánh của hồ sơ đích',
  })
  @trimString()
  @IsOptional()
  @IsUUID('all', { message: 'ID chi nhánh không hợp lệ' })
  branchId?: string;
}
