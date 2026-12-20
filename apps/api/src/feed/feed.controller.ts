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
  ListCommentsQueryDto,
  ListPostsQueryDto,
  PaginatedCommentsResponseDto,
  PaginatedPostsResponseDto,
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
    summary: 'Đăng bài viết mới lên bảng tin dòng họ / chi (UC-19 / UI-13, BR-07)',
    description:
      'Bài viết hợp lệ được xuất bản ngay lập tức (status = PUBLISHED), hỗ trợ phạm vi TOAN_HO hoặc TRONG_CHI và 5 chuyên mục theo thiết kế.',
  })
  @ApiCreatedResponse({ type: PostViewDto, description: 'Bài viết đã xuất bản ngay (BR-07)' })
  @ApiBadRequestResponse({ description: 'Nội dung rỗng, chuyên mục hoặc phạm vi không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description: 'Tài khoản chưa liên kết hồ sơ hoặc không có quyền đăng vào chi phái khác',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy chi phái trong dòng họ' })
  createPost(@CurrentUser() user: AuthUser, @Body() dto: CreatePostDto): Promise<PostViewDto> {
    return this.feedService.createPost(user, dto);
  }

  @Get()
  @ApiOperation({
    summary: 'Xem bảng tin dòng họ / chi phân trang con trỏ (UC-20 / UI-13)',
    description:
      'Chỉ trả các bài PUBLISHED; thành viên chỉ thấy bài TOAN_HO của dòng họ mình và bài TRONG_CHI của đúng chi mình (Trưởng họ xem được tất cả các chi).',
  })
  @ApiOkResponse({
    type: PaginatedPostsResponseDto,
    description:
      'Danh sách bài viết phân trang { items, nextCursor } kèm tác giả, số bình luận và tổng hợp cảm xúc',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  listPosts(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPostsQueryDto,
  ): Promise<PaginatedPostsResponseDto> {
    return this.feedService.listPosts(user, query);
  }

  @Get(':id/comments')
  @ApiOperation({
    summary: 'Lấy danh sách bình luận hiển thị của bài viết phân trang con trỏ (UC-21, B3-05)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({
    type: PaginatedCommentsResponseDto,
    description: 'Danh sách bình luận đang hiển thị của bài viết',
  })
  @ApiBadRequestResponse({ description: 'Bài viết đã ẩn hoặc đã xóa' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết' })
  listComments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListCommentsQueryDto,
  ): Promise<PaginatedCommentsResponseDto> {
    return this.feedService.listComments(user, id, query);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Thêm bình luận vào bài viết (UC-21, B3-05)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiCreatedResponse({ type: CommentViewDto, description: 'Bình luận đã được lưu' })
  @ApiBadRequestResponse({ description: 'Bài viết đã ẩn/đã xóa hoặc nội dung bình luận rỗng' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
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
  @ApiOperation({ summary: 'Thả, đổi hoặc gỡ cảm xúc trên bài viết (UC-21, B3-05)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: ReactionResultDto, description: 'Tổng hợp cảm xúc sau cập nhật' })
  @ApiBadRequestResponse({ description: 'Loại cảm xúc không hợp lệ hoặc bài viết đã ẩn/đã xóa' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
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
