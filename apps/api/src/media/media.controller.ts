import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { CompleteUploadDto, GetMediaUrlQueryDto, PresignUploadDto } from './dto';
import { MediaService } from './media.service';

@ApiTags('media')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @Post('presign-upload')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Xin Presigned PUT URL để tải ảnh/video trực tiếp lên Object Storage (private bucket)',
  })
  @ApiResponse({ status: 200, description: 'Trả về mediaId và uploadUrl có thời hạn 5 phút' })
  @ApiResponse({ status: 400, description: 'Định dạng tệp hoặc dung lượng không hợp lệ' })
  presignUpload(@CurrentUser() user: AuthUser, @Body() dto: PresignUploadDto) {
    return this.media.presignUpload(user, dto);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Xác nhận hoàn tất tải tệp lên Object Storage và sinh ảnh thu nhỏ WebP (nếu là ảnh)',
  })
  @ApiResponse({ status: 200, description: 'MediaAsset chuyển sang READY kèm URL đọc tạm thời' })
  @ApiResponse({ status: 400, description: 'Tệp chưa tồn tại trên kho lưu trữ hoặc vượt giới hạn' })
  @ApiResponse({ status: 403, description: 'Không phải người tải tệp lên' })
  completeUpload(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CompleteUploadDto,
  ) {
    return this.media.completeUpload(user, id, dto);
  }

  @Get(':id/url')
  @ApiOperation({
    summary: 'Lấy Presigned GET URL ngắn hạn (kiểm tra quyền cùng dòng họ và chặn hồ sơ Khuyết danh)',
  })
  @ApiResponse({ status: 200, description: 'Trả về URL đọc tạm thời và thời gian hết hạn' })
  @ApiResponse({ status: 403, description: 'Không có quyền truy cập tệp của dòng họ khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy tệp hoặc tệp đã bị ẩn' })
  getDownloadUrl(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: GetMediaUrlQueryDto,
  ) {
    return this.media.getSignedDownloadUrl(user, id, query.variant ?? 'original');
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Xóa tệp media do chính mình tải lên' })
  @ApiResponse({ status: 200, description: 'Đã xóa tệp media' })
  @ApiResponse({ status: 403, description: 'Không phải người tải tệp lên' })
  deleteMedia(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.media.deleteMedia(user, id);
  }
}
