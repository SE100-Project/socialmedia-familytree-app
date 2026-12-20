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
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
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
  CreateCommentDto,
  CreatePostDto,
  ListAlbumQueryDto,
  ListPostsQueryDto,
  PaginatedAlbumResponseDto,
  PaginatedPostsResponseDto,
  PostMediaItemDto,
  PostViewDto,
  PutReactionDto,
  ReactionResultDto,
} from './dto';
import { FeedService } from './feed.service';

@ApiTags('Feed (UC-19, UC-20, UC-21)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('posts')
export class FeedController {
  constructor(private readonly feedService: FeedService) {}

  @Post()
  @ApiOperation({
    summary:
      'Đăng bài viết mới lên bảng tin dòng họ / chi kèm nhiều ảnh và nội dung nhúng (UC-19 / B3-04, B3-13)',
    description:
      'Bài viết hợp lệ được xuất bản ngay lập tức (status = PUBLISHED, BR-07), hỗ trợ phạm vi TOAN_HO / TRONG_CHI, 5 chuyên mục, nhiều ảnh đính kèm (mediaItems từ B1-13) và khung nội dung nhúng (embedType: NORMAL | MEMORIAL | EVENT | FUNDRAISING | SHARE + embedPayload).',
  })
  @ApiCreatedResponse({ type: PostViewDto, description: 'Bài viết đã xuất bản ngay (BR-07)' })
  @ApiBadRequestResponse({
    description: 'Nội dung rỗng, chuyên mục, phạm vi, mediaItems hoặc embedPayload không hợp lệ',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description:
      'Tài khoản chưa liên kết hồ sơ, không có quyền đăng vào chi khác, hoặc đính kèm ảnh/chia sẻ bài ngoài phạm vi',
  })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy chi phái, tệp media đính kèm hoặc bài viết chia sẻ',
  })
  createPost(@CurrentUser() user: AuthUser, @Body() dto: CreatePostDto): Promise<PostViewDto> {
    return this.feedService.createPost(user, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Xem bảng tin dòng họ / chi phân trang con trỏ (UC-20 / UI-13)',
    description:
      'Chỉ trả các bài PUBLISHED; thành viên chỉ thấy bài TOAN_HO của dòng họ mình và bài TRONG_CHI của đúng chi mình (Trưởng họ xem được tất cả các chi). Mỗi bài đi kèm ảnh đính kèm (URL/thumbnailUrl ký tạm từ B1-13) và nội dung nhúng.',
  })
  @ApiOkResponse({
    type: PaginatedPostsResponseDto,
    description:
      'Danh sách bài viết phân trang { items, nextCursor } kèm tác giả, ảnh đính kèm, nội dung nhúng, số bình luận và tổng hợp cảm xúc',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  listPosts(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPostsQueryDto,
  ): Promise<PaginatedPostsResponseDto> {
    return this.feedService.listPosts(user, query);
  }

  @Get('album')
  @ApiOperation({
    summary: 'Lấy album ảnh dòng họ / chi theo phạm vi quyền (UC-19 mở rộng / B3-13)',
    description:
      'Chỉ trả các ảnh READY thuộc bài viết PUBLISHED mà người dùng có quyền xem (TOAN_HO hoặc TRONG_CHI của chi mình; Trưởng họ xem được toàn bộ các chi). Chặn rò rỉ ảnh từ bài HIDDEN/DELETED hoặc chi khác.',
  })
  @ApiOkResponse({
    type: PaginatedAlbumResponseDto,
    description: 'Danh sách ảnh album phân trang { items, nextCursor } kèm thumbnailUrl ký tạm',
  })
  @ApiBadRequestResponse({
    description: 'Tham số lọc không hợp lệ (ví dụ scope = TOAN_HO đi kèm branchId)',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Chưa liên kết hồ sơ hoặc xem album chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy chi phái trong dòng họ' })
  listAlbum(
    @CurrentUser() user: AuthUser,
    @Query() query: ListAlbumQueryDto,
  ): Promise<PaginatedAlbumResponseDto> {
    return this.feedService.listAlbum(user, query);
  }

  @Get(':id/media')
  @ApiOperation({
    summary: 'Lấy danh sách ảnh đính kèm của một bài viết theo thứ tự sortOrder (B3-13)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({
    type: [PostMediaItemDto],
    description: 'Danh sách ảnh của bài viết đã sắp xếp kèm url và thumbnailUrl ký tạm',
  })
  @ApiBadRequestResponse({ description: 'Bài viết đã bị ẩn hoặc đã xóa' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem ảnh của bài viết thuộc chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết' })
  listPostMedia(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PostMediaItemDto[]> {
    return this.feedService.listPostMedia(user, id);
  }

  @Get(':id/comments')
  @ApiOperation({ summary: 'Lấy danh sách bình luận công khai của bài viết (UC-21)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: [CommentViewDto], description: 'Danh sách bình luận đang hiển thị' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết' })
  listComments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<CommentViewDto[]> {
    return this.feedService.listComments(user, id);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Thêm bình luận vào bài viết (UC-21)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiCreatedResponse({ type: CommentViewDto, description: 'Bình luận đã được lưu' })
  @ApiBadRequestResponse({ description: 'Bài viết đã ẩn/đã xóa hoặc nội dung bình luận rỗng' })
  @ApiForbiddenResponse({ description: 'Không có quyền bình luận bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết' })
  createComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    return this.feedService.createComment(user, id, dto);
  }

  @Put(':id/reaction')
  @ApiOperation({ summary: 'Thả, đổi hoặc gỡ cảm xúc trên bài viết (UC-21)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: ReactionResultDto, description: 'Tổng hợp cảm xúc sau cập nhật' })
  @ApiBadRequestResponse({ description: 'Bài viết đã ẩn hoặc đã xóa' })
  @ApiForbiddenResponse({ description: 'Không có quyền tương tác với bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết' })
  putReaction(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PutReactionDto,
  ): Promise<ReactionResultDto> {
    return this.feedService.putReaction(user, id, dto);
  }
}
