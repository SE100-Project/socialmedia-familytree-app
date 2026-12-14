import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class ListAuditLogsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    description: 'Lọc theo loại đối tượng (VD: MEMBER_PROFILE, RELATIONSHIP, CLAN, BRANCH, JOIN_REQUEST, INVITATION, ROLE_ASSIGNMENT, ACCOUNT)',
    example: 'MEMBER_PROFILE',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityType?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo ID đối tượng cụ thể',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  entityId?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo loại thao tác (VD: CREATE, UPDATE, DELETE, APPROVE_JOIN_REQUEST, ACCEPT_INVITATION)',
    example: 'UPDATE',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  action?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo ID tài khoản người thực hiện',
  })
  @trimString()
  @IsOptional()
  @IsUUID('4', { message: 'actorId phải là UUID hợp lệ' })
  actorId?: string;

  @ApiPropertyOptional({
    description: 'Lọc theo ID chi nhánh (phạm vi chi)',
  })
  @trimString()
  @IsOptional()
  @IsUUID('4', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Thời điểm bắt đầu (ISO 8601, lọc at >= from)',
    example: '2026-01-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Thời điểm bắt đầu (from) phải là chuỗi ngày ISO 8601 hợp lệ' })
  from?: string;

  @ApiPropertyOptional({
    description: 'Thời điểm kết thúc (ISO 8601, lọc at <= to)',
    example: '2026-12-31T23:59:59.999Z',
  })
  @IsOptional()
  @IsDateString({}, { message: 'Thời điểm kết thúc (to) phải là chuỗi ngày ISO 8601 hợp lệ' })
  to?: string;
}
