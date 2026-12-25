import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CommentViewDto,
  DeleteCommentResultDto,
  ModerateContentDto,
  UpdateCommentDto,
} from './dto';
import { FeedService } from './feed.service';

@ApiTags('Feed — Comments Moderation (UC-23, UC-24)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('comments')
export class CommentsController {
  constructor(private readonly feedService: FeedService) {}

  @Patch(':id')
  @ApiOperation({
    summary:
      'Tác giả sửa bình luận (UC-24) hoặc Trưởng họ/Trưởng chi kiểm duyệt ẩn/khôi phục bình luận (UC-23 / B3-08)',
    description:
      'Chỉ tác giả được sửa nội dung bình luận của chính mình (không sửa được bình luận người khác). Chỉ Trưởng họ (toàn họ) hoặc Trưởng chi (đúng chi của bài viết) được ẩn/khôi phục bình luận và bắt buộc cung cấp reason (ADR-0004). Chặn KTV (403) và ghi AuditLog.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bình luận' })
  @ApiOkResponse({
    type: CommentViewDto,
    description: 'Bình luận sau khi cập nhật hoặc kiểm duyệt',
  })
  @ApiBadRequestResponse({
    description: 'Thiếu trường cập nhật, thiếu lý do kiểm duyệt hoặc bình luận/bài viết đã ẩn/xóa',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description:
      'Không có quyền sửa bình luận người khác, ngoài phạm vi kiểm duyệt chi hoặc vai trò KTV',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bình luận trong dòng họ' })
  updateComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCommentDto,
  ): Promise<CommentViewDto> {
    return this.feedService.updateComment(user, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'Xóa mềm bình luận bởi tác giả (UC-24) hoặc Trưởng họ/Trưởng chi kiểm duyệt (UC-23 / B3-08)',
    description:
      'Chuyển trạng thái bình luận sang DELETED, giữ cấu trúc cây nhánh nếu còn trả lời con và ghi AuditLog. Khi Trưởng họ/Trưởng chi xóa bình luận của người khác bắt buộc cung cấp reason (body.reason hoặc query ?reason=). Chặn KTV (403).',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bình luận' })
  @ApiOkResponse({
    type: DeleteCommentResultDto,
    description: 'Bình luận đã chuyển sang trạng thái DELETED và ghi AuditLog',
  })
  @ApiBadRequestResponse({
    description: 'Thiếu lý do kiểm duyệt, bài viết đã ẩn/xóa hoặc bình luận đã bị xóa trước đó',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xóa bình luận này (hoặc vai trò KTV)' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bình luận trong dòng họ' })
  deleteComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto?: ModerateContentDto,
    @Query('reason') queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    return this.feedService.deleteCommentById(user, id, dto, queryReason);
  }
}
