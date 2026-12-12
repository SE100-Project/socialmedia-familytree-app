import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

/**
 * DTO chuẩn cho các API phân trang Cursor-based (phù hợp với đồ thị phả hệ và dòng thời gian mạng xã hội).
 */
export class CursorPaginationDto {
  @ApiPropertyOptional({
    description: 'Mã con trỏ (ID bản ghi cuối của trang trước)',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Số lượng bản ghi tối đa mỗi trang (1–100)',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

/**
 * Interface chuẩn cho kết quả trả về của các API phân trang.
 */
export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}
