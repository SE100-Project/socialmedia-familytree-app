import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AdjustTransactionDto, CreateExpenseDto, ReverseTransactionDto } from './dto';
import { FundExpenseService } from './fund-expense.service';

@ApiTags('Funds — Expenses & Adjustments (UC-32)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('funds')
export class FundExpenseController {
  constructor(private readonly fundExpenseService: FundExpenseService) {}

  @Post(':fundId/expenses')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống trừ tiền hai lần khi retry (khớp hoặc thay thế idempotencyKey trong body)',
  })
  @ApiOperation({
    summary:
      'Ghi nhận khoản chi kèm chứng từ bắt buộc, kiểm quyền quản lý quỹ và chặn chi vượt số dư (UC-32)',
  })
  @ApiResponse({ status: 201, description: 'Khoản chi đã được ghi nhận nguyên tử cùng chứng từ & audit' })
  @ApiResponse({ status: 400, description: 'Số tiền không hợp lệ, thiếu chứng từ hoặc vượt số dư quỹ' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý quỹ này (BR-10)' })
  @ApiResponse({ status: 409, description: 'Idempotency-Key bị tái sử dụng với nội dung khác' })
  recordExpense(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Body() dto: CreateExpenseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.fundExpenseService.recordExpense(user, fundId, dto, idempotencyKey);
  }

  @Post(':fundId/transactions/:transactionId/reverse')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống tạo trùng bút toán đảo khi retry',
  })
  @ApiOperation({
    summary:
      'Đảo giao dịch quỹ bằng bút toán ngược chiều (append-only, không xóa cứng lịch sử) (UC-32)',
  })
  @ApiResponse({ status: 201, description: 'Đã lập bút toán đảo thành công' })
  @ApiResponse({ status: 400, description: 'Không thể đảo bút toán đảo hoặc số dư không đủ để đảo khoản thu' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý quỹ này (BR-10)' })
  @ApiResponse({ status: 409, description: 'Giao dịch đã được đảo trước đó' })
  reverseTransaction(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() dto: ReverseTransactionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.fundExpenseService.reverseTransaction(
      user,
      fundId,
      transactionId,
      dto,
      idempotencyKey,
    );
  }

  @Post(':fundId/transactions/:transactionId/adjust')
  @HttpCode(HttpStatus.CREATED)
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống điều chỉnh trùng khi retry',
  })
  @ApiOperation({
    summary:
      'Điều chỉnh giao dịch nguyên tử trong 1 transaction: lập bút toán đảo + bút toán thay thế mới (UC-32)',
  })
  @ApiResponse({ status: 201, description: 'Đã đảo giao dịch cũ và ghi nhận bút toán thay thế thành công' })
  @ApiResponse({ status: 400, description: 'Số tiền điều chỉnh vượt số dư khả dụng hoặc dữ liệu không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý quỹ này (BR-10)' })
  @ApiResponse({ status: 409, description: 'Giao dịch đã được đảo/điều chỉnh trước đó' })
  adjustTransaction(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Body() dto: AdjustTransactionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.fundExpenseService.adjustTransaction(
      user,
      fundId,
      transactionId,
      dto,
      idempotencyKey,
    );
  }

  @Get(':fundId/transactions/:transactionId/adjustments')
  @ApiOperation({
    summary: 'Xem lịch sử đảo / điều chỉnh của một giao dịch quỹ theo phạm vi quyền xem (UC-32)',
  })
  @ApiResponse({ status: 200, description: 'Danh sách giao dịch gốc và bút toán đảo liên quan' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem sổ quỹ của chi khác' })
  getTransactionAdjustmentHistory(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
  ) {
    return this.fundExpenseService.getTransactionAdjustmentHistory(user, fundId, transactionId);
  }

  @Get(':fundId/transactions/:transactionId/vouchers/:voucherId/download')
  @ApiOperation({
    summary: 'Lấy URL tải chứng từ giao dịch quỹ có kiểm tra quyền theo phạm vi quỹ (NFR-01, UC-32)',
  })
  @ApiResponse({ status: 200, description: 'URL tải chứng từ hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền truy cập chứng từ quỹ chi khác' })
  getVoucherDownloadUrl(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
    @Param('voucherId', ParseUUIDPipe) voucherId: string,
  ) {
    return this.fundExpenseService.getVoucherDownloadUrl(user, fundId, transactionId, voucherId);
  }

  @Get(':fundId/transactions/:transactionId')
  @ApiOperation({
    summary: 'Xem chi tiết giao dịch quỹ kèm chứng từ và thông tin đảo/điều chỉnh (UC-32)',
  })
  @ApiResponse({ status: 200, description: 'Chi tiết giao dịch quỹ' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem sổ quỹ của chi khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy quỹ hoặc giao dịch' })
  getTransactionDetail(
    @CurrentUser() user: AuthUser,
    @Param('fundId', ParseUUIDPipe) fundId: string,
    @Param('transactionId', ParseUUIDPipe) transactionId: string,
  ) {
    return this.fundExpenseService.getTransactionDetail(user, fundId, transactionId);
  }
}
