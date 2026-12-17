import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class GetTreeQueryDto {
  @ApiPropertyOptional({ description: 'UUID hồ sơ gốc để dựng cây (mặc định: Thủy tổ đời nhỏ nhất)' })
  @IsOptional()
  @IsUUID('all', { message: 'rootId phải là UUID hợp lệ' })
  rootId?: string;

  @ApiPropertyOptional({ description: 'Độ sâu khởi tạo (1–5, mặc định 2)', default: 2 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'depth phải là số nguyên' })
  @Min(1, { message: 'depth tối thiểu là 1' })
  @Max(5, { message: 'depth tối đa là 5' })
  depth?: number;
}
