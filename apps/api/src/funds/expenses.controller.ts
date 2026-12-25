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
import {
  AdjustExpenseDto,
  AdjustExpenseResponseDto,
  CreateExpenseDto,
  FundTransactionHistoryDto,
  FundTransactionViewDto,
  ReverseFundTransactionDto,
} from './dto';
import { ExpenseService } from './expense.service';

@ApiTags('Khoản chi & Điều chỉnh giao dịch (UC-32)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('fund-transactions')
export class FundTransactionsController {
  constructor(private readonly expenses: ExpenseService) {}

  @Post('expenses')
  @ApiOperation({
    summary: 'Ghi nhận khoản chi kèm chứng từ và người thụ hưởng (UC-32 / BR-09, BR-10)',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Khóa chống trừ tiền hai lần khi retry request',
  })
  @ApiResponse({ status: 201, type: FundTransactionViewDto })
  @ApiResponse({ status: 400, description: 'Thiếu chứng từ, người thụ hưởng hoặc ngày không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền quản lý quỹ này' })
  @ApiResponse({ status: 409, description: 'Số dư không đủ, chứng từ đang dùng nơi khác hoặc khóa retry trùng payload khác' })
  createExpense(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateExpenseDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.expenses.createExpense(user, dto, idempotencyKey);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Chi tiết một giao dịch quỹ và chứng từ đính kèm' })
  @ApiResponse({ status: 200, type: FundTransactionViewDto })
  @ApiResponse({ status: 404, description: 'Không tồn tại hoặc ngoài phạm vi được xem' })
  getTransaction(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.getTransaction(user, id);
  }

  @Get(':id/history')
  @ApiOperation({
    summary: 'Toàn bộ chuỗi lịch sử đảo / điều chỉnh của một giao dịch quỹ (UC-32)',
  })
  @ApiResponse({ status: 200, type: FundTransactionHistoryDto })
  @ApiResponse({ status: 404, description: 'Không tồn tại hoặc ngoài phạm vi được xem' })
  getTransactionHistory(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.expenses.getTransactionHistory(user, id);
  }

  @Post(':id/reverse')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lập bút toán đảo cho một giao dịch thu/chi đã ghi sổ (bắt buộc lý do)' })
  @ApiResponse({ status: 200, type: FundTransactionViewDto })
  @ApiResponse({ status: 400, description: 'Thiếu lý do hoặc đang cố đảo một bút toán đảo' })
  @ApiResponse({ status: 409, description: 'Đã bị đảo trước đó hoặc đảo khoản thu làm âm số dư' })
  reverseTransaction(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseFundTransactionDto,
  ) {
    return this.expenses.reverseTransaction(user, id, dto);
  }

  @Post(':id/adjust')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Điều chỉnh một bước cho khoản chi (tạo bút toán đảo + khoản chi thay thế trong 1 transaction)',
  })
  @ApiResponse({ status: 200, type: AdjustExpenseResponseDto })
  @ApiResponse({ status: 400, description: 'Không phải khoản chi, thiếu lý do hoặc chứng từ' })
  @ApiResponse({ status: 409, description: 'Đã đảo/điều chỉnh trước đó hoặc số dư không đủ sau điều chỉnh' })
  adjustExpense(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustExpenseDto,
  ) {
    return this.expenses.adjustExpense(user, id, dto);
  }
}
