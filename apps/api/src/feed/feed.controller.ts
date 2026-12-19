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
  CreateCommentDto,
  CreatePostDto,
  ListAlbumMediaQueryDto,
  ListPostsQueryDto,
  PaginatedAlbumMediaResponseDto,
  PaginatedPostsResponseDto,
  PostMediaItemDto,
  PostViewDto,
  PutReactionDto,
} from './dto';
import { FeedService } from './feed.service';

@ApiTags('Feed (UC-19, 20, 21)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('posts')
export class FeedController {
  constructor(private readonly feedService: FeedService) {}

  @Post()
  @ApiOperation({
    summary: 'Đăng bài viết mới kèm nhiều ảnh và nội dung nhúng (UC-19, BR-07, B3-13)',
  })
  @ApiResponse({ status: 201, type: PostViewDto, description: 'Bài viết đã xuất bản ngay' })
  @ApiResponse({ status: 400, description: 'Dữ liệu bài viết, ảnh hoặc embedPayload không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Không có quyền đăng bài trong phạm vi chi phái này' })
  createPost(@CurrentUser() user: AuthUser, @Body() dto: CreatePostDto) {
    return this.feedService.createPost(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Xem danh sách bài viết bảng tin phân trang con trỏ (UC-20)' })
  @ApiResponse({
    status: 200,
    type: PaginatedPostsResponseDto,
    description: 'Danh sách bài viết theo phạm vi quyền xem',
  })
  listPosts(@CurrentUser() user: AuthUser, @Query() query: ListPostsQueryDto) {
    return this.feedService.listPosts(user, query);
  }

  @Get('album')
  @ApiOperation({
    summary: 'Lấy album ảnh dòng họ / chi theo phạm vi quyền (UC-19 mở rộng, B3-13)',
  })
  @ApiResponse({
    status: 200,
    type: PaginatedAlbumMediaResponseDto,
    description: 'Danh sách ảnh phân trang con trỏ thuộc các bài viết đang xuất bản trong phạm vi',
  })
  @ApiResponse({ status: 403, description: 'Không có quyền xem album ảnh của chi phái khác' })
  listAlbumMedia(@CurrentUser() user: AuthUser, @Query() query: ListAlbumMediaQueryDto) {
    return this.feedService.listAlbumMedia(user, query);
  }

  @Get(':id/media')
  @ApiOperation({
    summary: 'Lấy danh sách ảnh đính kèm theo thứ tự của một bài viết (B3-13)',
  })
  @ApiResponse({ status: 200, type: [PostMediaItemDto] })
  @ApiResponse({ status: 403, description: 'Không có quyền truy cập ảnh của chi phái khác' })
  @ApiResponse({ status: 404, description: 'Bài viết không tồn tại hoặc đã bị ẩn/xóa' })
  listPostMedia(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedService.listPostMedia(user, id);
  }

  @Get(':id/media/:mediaId')
  @ApiOperation({
    summary: 'Lấy chi tiết một ảnh thuộc bài viết (kiểm tra quyền phạm vi & trạng thái bài, B3-13)',
  })
  @ApiResponse({ status: 200, type: PostMediaItemDto })
  @ApiResponse({ status: 403, description: 'Không có quyền truy cập ảnh của chi phái khác' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy ảnh hoặc bài viết đã bị ẩn/xóa' })
  getPostMediaById(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
  ) {
    return this.feedService.getPostMediaById(user, id, mediaId);
  }

  @Get(':id/comments')
  @ApiOperation({ summary: 'Lấy danh sách bình luận của bài viết (UC-21)' })
  listComments(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.feedService.listComments(user, id);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Thêm bình luận vào bài viết (UC-21)' })
  @ApiResponse({ status: 201, description: 'Bình luận đã được lưu' })
  @ApiResponse({ status: 400, description: 'Bài viết đã ẩn hoặc đã xóa' })
  createComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCommentDto,
  ) {
    return this.feedService.createComment(user, id, dto);
  }

  @Put(':id/reaction')
  @ApiOperation({ summary: 'Thả, đổi hoặc gỡ cảm xúc trên bài viết (UC-21)' })
  @ApiResponse({ status: 200, description: 'Cập nhật cảm xúc thành công' })
  putReaction(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PutReactionDto,
  ) {
    return this.feedService.putReaction(user, id, dto);
  }
}
