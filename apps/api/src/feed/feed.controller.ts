import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import {
  CommentViewDto,
  CreateCommentDto,
  CreatePostDto,
  ListCommentsQueryDto,
  ListPostsQueryDto,
  PaginatedCommentsResponseDto,
  PutReactionDto,
  ReactionResultDto,
} from './dto';
import { FeedService } from './feed.service';

@ApiTags('Feed (UC-19, 20, 21)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('posts')
export class FeedController {
  constructor(private readonly feedService: FeedService) {}

  @Post()
  @ApiOperation({ summary: 'Đăng bài viết mới lên bảng tin gia tộc (UC-19, BR-07)' })
  @ApiResponse({ status: 201, description: 'Bài viết đã xuất bản ngay' })
  createPost(@CurrentUser() user: AuthUser, @Body() dto: CreatePostDto) {
    return this.feedService.createPost(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Xem danh sách bài viết bảng tin phân trang con trỏ (UC-20)' })
  @ApiResponse({ status: 200, description: 'Danh sách bài viết theo phạm vi quyền xem' })
  listPosts(@CurrentUser() user: AuthUser, @Query() query: ListPostsQueryDto) {
    return this.feedService.listPosts(user, query);
  }

  @Get(':id/comments')
  @ApiOperation({
    summary: 'Lấy danh sách bình luận hiển thị của bài viết phân trang con trỏ (UC-21, B3-05)',
  })
  @ApiResponse({
    status: 200,
    type: PaginatedCommentsResponseDto,
    description: 'Danh sách bình luận đang hiển thị của bài viết',
  })
  @ApiResponse({ status: 400, description: 'Bài viết đã ẩn hoặc đã xóa' })
  @ApiResponse({ status: 401, description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền xem bài viết của chi khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy bài viết' })
  listComments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListCommentsQueryDto,
  ) {
    return this.feedService.listComments(user, id, query);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Thêm bình luận vào bài viết (UC-21, B3-05)' })
  @ApiResponse({ status: 201, type: CommentViewDto, description: 'Bình luận đã được lưu' })
  @ApiResponse({ status: 400, description: 'Nội dung rỗng hoặc bài viết đã ẩn/đã xóa' })
  @ApiResponse({ status: 401, description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền tương tác với bài viết của chi khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy bài viết' })
  createComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.feedService.createComment(user, id, dto);
  }

  @Put(':id/reaction')
  @ApiOperation({ summary: 'Thả, đổi hoặc gỡ cảm xúc trên bài viết (UC-21, B3-05)' })
  @ApiResponse({
    status: 200,
    type: ReactionResultDto,
    description: 'Cập nhật cảm xúc thành công',
  })
  @ApiResponse({ status: 400, description: 'Loại cảm xúc không hợp lệ hoặc bài viết đã ẩn/đã xóa' })
  @ApiResponse({ status: 401, description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền tương tác với bài viết của chi khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy bài viết' })
  putReaction(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PutReactionDto,
  ) {
    return this.feedService.putReaction(user, id, dto);
  }
}
