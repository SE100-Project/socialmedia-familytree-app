import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Request, Response } from 'express';

export interface StandardErrorResponse {
  statusCode: number;
  error: string;
  code?: string;
  message: string | string[];
  timestamp: string;
  path: string;
}

/** Lỗi Prisma do dữ liệu hoặc do tranh chấp, không phải máy chủ hỏng. Không trả tên bảng, cột cho client. */
const PRISMA_ERRORS: Record<string, { statusCode: number; error: string; message: string }> = {
  P2002: {
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    message: 'Dữ liệu này đã tồn tại. Vui lòng kiểm tra lại.',
  },
  P2003: {
    statusCode: HttpStatus.BAD_REQUEST,
    error: 'Bad Request',
    message: 'Dữ liệu liên quan không hợp lệ hoặc không còn tồn tại.',
  },
  P2025: {
    statusCode: HttpStatus.NOT_FOUND,
    error: 'Not Found',
    message: 'Không tìm thấy dữ liệu cần thao tác.',
  },
  P2034: {
    statusCode: HttpStatus.CONFLICT,
    error: 'Conflict',
    message: 'Dữ liệu vừa được người khác thay đổi. Vui lòng thử lại.',
  },
};

/** Lỗi do body-parser của Express ném ra (vd nội dung quá lớn), Nest không đổi sang HttpException. */
function clientErrorStatus(exception: unknown): number | null {
  const err = exception as { status?: unknown; expose?: unknown } | null;
  if (!err || err.expose !== true) return null;
  return typeof err.status === 'number' && err.status >= 400 && err.status < 500 ? err.status : null;
}

/**
 * Bộ lọc ngoại lệ toàn cục (Global Exception Filter - NFR-08).
 * Chuẩn hóa tất cả phản hồi lỗi API về một cấu trúc JSON nhất quán cho frontend.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    // Bỏ query string: có thể chứa từ khóa tìm kiếm tên người, mã phân trang
    const path = request.url.split('?', 1)[0];

    if (response.headersSent) {
      this.logger.warn(
        `[${request.method}] ${path} - Exception occurred after headers were already sent: ${
          exception instanceof Error ? exception.message : String(exception)
        }`,
      );
      return;
    }

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let error = 'Internal Server Error';
    let message: string | string[] = 'Đã có lỗi xảy ra trên hệ thống, vui lòng thử lại sau';

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const res = exception.getResponse();

      if (typeof res === 'string') {
        message = res;
        error = exception.name;
      } else if (typeof res === 'object' && res !== null) {
        const body = res as { message?: string | string[]; error?: string };
        message = body.message || exception.message;
        error = body.error || exception.name;
      }
    } else if (
      exception instanceof Prisma.PrismaClientKnownRequestError &&
      PRISMA_ERRORS[exception.code]
    ) {
      ({ statusCode, error, message } = PRISMA_ERRORS[exception.code]);
      // Service nên tự bắt các lỗi này để báo rõ hơn, nên vẫn ghi lại để biết chỗ còn thiếu
      this.logger.warn(
        `[${request.method}] ${path} - Prisma ${exception.code} (${String(exception.meta?.modelName ?? '?')})`,
      );
    } else if (clientErrorStatus(exception) !== null) {
      statusCode = clientErrorStatus(exception)!;
      const tooLarge = statusCode === HttpStatus.PAYLOAD_TOO_LARGE;
      error = tooLarge ? 'Payload Too Large' : 'Bad Request';
      message = tooLarge ? 'Nội dung gửi lên quá lớn.' : 'Yêu cầu không hợp lệ.';
    } else if (exception instanceof Error) {
      this.logger.error(
        `[${request.method}] ${path} - Unhandled Exception: ${exception.message}`,
        exception.stack,
      );
    } else {
      this.logger.error(
        `[${request.method}] ${path} - Unhandled Non-Error Exception: ${String(exception)}`,
      );
    }

    const payload: StandardErrorResponse = {
      statusCode,
      error,
      code: error,
      message,
      timestamp: new Date().toISOString(),
      path,
    };

    response.status(statusCode).json(payload);
  }
}

