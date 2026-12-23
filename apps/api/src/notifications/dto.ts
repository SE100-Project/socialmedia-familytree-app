import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional } from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';

const parseOptionalStrictBoolean = () =>
  Transform(({ obj, key, value }) => {
    const raw = obj && key && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : value;
    if (raw === undefined || raw === null || raw === '') {
      return undefined;
    }
    if (typeof raw === 'boolean') {
      return raw;
    }
    if (typeof raw === 'string') {
      const normalized = raw.trim().toLowerCase();
      if (normalized === 'true') {
        return true;
      }
      if (normalized === 'false') {
        return false;
      }
    }
    return raw;
  });

export class ListNotificationsQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({
    description: 'Lọc chỉ lấy thông báo chưa đọc (true) hoặc lấy tất cả (false / bỏ trống)',
    type: Boolean,
    example: true,
  })
  @IsOptional()
  @parseOptionalStrictBoolean()
  @IsBoolean({ message: 'Tham số unread phải là true hoặc false' })
  unread?: boolean;
}

export class NotificationItemDto {
  @ApiProperty({ example: '40be3e41-4758-473e-84a8-665ccabeb24f' })
  id: string;

  @ApiProperty({ example: 'JOIN_REQUEST_APPROVED' })
  type: string;

  @ApiProperty({ example: 'Yêu cầu gia nhập (#40BE3E41) của bạn đã được phê duyệt.' })
  content: string;

  @ApiProperty({ nullable: true, example: 'JOIN_REQUEST' })
  refType: string | null;

  @ApiProperty({ nullable: true, example: '40be3e41-4758-473e-84a8-665ccabeb24f' })
  refId: string | null;

  @ApiProperty({ example: false })
  read: boolean;

  @ApiProperty({ example: '2026-12-23T09:00:00.000Z' })
  createdAt: Date;
}

export class UnreadCountResponseDto {
  @ApiProperty({ example: 3, description: 'Số lượng thông báo trong ứng dụng chưa đọc' })
  count: number;
}

export class ReadAllNotificationsResponseDto {
  @ApiProperty({ example: 5, description: 'Số lượng thông báo đã được đánh dấu đã đọc' })
  updated: number;
}
