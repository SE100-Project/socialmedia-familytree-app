import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../prisma/prisma.service';

export const DATABASE_CHECK_TIMEOUT_MS = 2_000;

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('live')
  @ApiOperation({ summary: 'Tiến trình API còn chạy (không kiểm tra CSDL)' })
  live() {
    return { status: 'ok' };
  }

  /** `/health` giữ lại cho giao diện web và Docker, trả lời giống `/health/ready` (NFR-05). */
  @Get(['', 'ready'])
  @ApiOperation({ summary: 'API sẵn sàng nhận yêu cầu (có kiểm tra CSDL)' })
  @ApiResponse({ status: 503, description: 'CSDL lỗi hoặc không trả lời trong 2 giây' })
  async ready() {
    if (!(await this.isDatabaseReady())) {
      throw new ServiceUnavailableException('Hệ thống chưa sẵn sàng, vui lòng thử lại sau');
    }
    return { status: 'ok' };
  }

  private async isDatabaseReady(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), DATABASE_CHECK_TIMEOUT_MS);
    });
    const check = this.prisma.$queryRaw`SELECT 1`.then(
      () => true,
      () => false,
    );
    try {
      return await Promise.race([check, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}
