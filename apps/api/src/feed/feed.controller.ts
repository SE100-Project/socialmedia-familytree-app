import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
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
  CommentReactionResultDto,
  CommentViewDto,
  CreateCommentDto,
  CreatePostDto,
  CreatePostTagsDto,
  DeleteCommentResultDto,
  DeletePostResultDto,
  ListAlbumQueryDto,
  ListCommentRepliesQueryDto,
  ListCommentsQueryDto,
  ListHomeFeedQueryDto,
  ListPendingTagsQueryDto,
  ListPostsQueryDto,
  MentionCandidateDto,
  MentionCandidatesQueryDto,
  ModerateContentDto,
  PaginatedAlbumResponseDto,
  PaginatedCommentsResponseDto,
  PaginatedPendingTagsResponseDto,
  PaginatedPostsResponseDto,
  PinPostDto,
  PostMediaItemDto,
  PostTagViewDto,
  PostViewDto,
  PutReactionDto,
  ReactionResultDto,
  RemovePostTagResultDto,
  RespondPostTagDto,
  SharePostBodyDto,
  ShareTargetDto,
  UpdatePostDto,
} from './dto';
import { FeedService } from './feed.service';

@ApiTags('Feed (UC-19, UC-20, UC-21, UC-22, UC-23, UC-24)')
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

  @Post('share')
  @ApiOperation({
    summary:
      'Chia sẻ bài viết hoặc đối tượng (POST, PROFILE, EVENT, FUNDRAISING) vào bảng tin kèm lời nhắn (B3-15)',
    description:
      'Kiểm tra quyền người chia sẻ và tuyệt đối không nới rộng phạm vi xem của nội dung gốc. Hỗ trợ chia sẻ bài viết, hồ sơ thành viên, sự kiện và đợt vận động quỹ; tự động cập nhật bộ đếm lượt chia sẻ.',
  })
  @ApiCreatedResponse({
    type: PostViewDto,
    description: 'Bài chia sẻ đã xuất bản kèm dữ liệu nhúng được nạp trực tiếp từ bản ghi gốc',
  })
  @ApiBadRequestResponse({
    description: 'Loại đối tượng/ID không hợp lệ hoặc đối tượng gốc đã ẩn/xóa/hủy',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description:
      'Không có quyền xem đối tượng gốc hoặc cố nới rộng nội dung nội bộ chi ra Toàn họ / sang chi khác',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy đối tượng gốc hoặc chi phái trong dòng họ' })
  shareContent(@CurrentUser() user: AuthUser, @Body() dto: ShareTargetDto): Promise<PostViewDto> {
    return this.feedService.shareContent(user, dto);
  }

  @Post(':id/share')
  @ApiOperation({
    summary: 'Chia sẻ một bài viết cụ thể vào bảng tin kèm lời nhắn (B3-15)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết cần chia sẻ' })
  @ApiCreatedResponse({ type: PostViewDto, description: 'Bài chia sẻ đã xuất bản' })
  @ApiBadRequestResponse({ description: 'Bài viết gốc đã bị ẩn/xóa hoặc dữ liệu không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description: 'Không có quyền xem bài viết gốc hoặc cố nới rộng phạm vi bài nội bộ chi',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết gốc trong dòng họ' })
  sharePost(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SharePostBodyDto,
  ): Promise<PostViewDto> {
    return this.feedService.shareContent(user, {
      ...dto,
      targetType: 'POST',
      targetId: id,
    });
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

  @Get('home')
  @ApiOperation({
    summary:
      'Bảng tin trang chủ tổng hợp (gộp Toàn họ + Chi của người xem, keyset cursor ổn định — UC-20 mở rộng / B3-16)',
    description:
      'Tự động gộp bài TOAN_HO và TRONG_CHI trong phạm vi quyền của người xem, sắp xếp ưu tiên bài ghim + thời gian giảm dần (pinned DESC, createdAt DESC, id DESC) với keyset cursor ổn định không lặp/mất bài giữa trang.',
  })
  @ApiOkResponse({
    type: PaginatedPostsResponseDto,
    description: 'Danh sách bài viết trang chủ tổng hợp { items, nextCursor }',
  })
  @ApiBadRequestResponse({ description: 'Con trỏ keyset cursor hoặc chuyên mục lọc không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  listHomeFeed(
    @CurrentUser() user: AuthUser,
    @Query() query: ListHomeFeedQueryDto,
  ): Promise<PaginatedPostsResponseDto> {
    return this.feedService.listHomeFeed(user, query);
  }

  @Get('mention-candidates')
  @ApiOperation({
    summary:
      'Gợi ý danh sách thành viên có thể nhắc tên (@thành viên) theo phạm vi xem bài (B3-16)',
    description:
      'Chỉ trả các thành viên còn sống, có tài khoản ACTIVE và có quyền xem bài/phạm vi tương ứng, kèm đầy đủ profileId, thế hệ, chi phái để chọn đúng hồ sơ khi trùng tên.',
  })
  @ApiOkResponse({
    type: [MentionCandidateDto],
    description: 'Danh sách ứng viên nhắc tên hợp lệ theo phạm vi xem',
  })
  @ApiBadRequestResponse({ description: 'Tham số phạm vi hoặc bài viết không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem phạm vi chi hoặc bài viết được chọn' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy chi phái hoặc bài viết' })
  listMentionCandidates(
    @CurrentUser() user: AuthUser,
    @Query() query: MentionCandidatesQueryDto,
  ): Promise<MentionCandidateDto[]> {
    return this.feedService.listMentionCandidates(user, query);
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

  @Get('tags/pending')
  @ApiOperation({
    summary: 'Danh sách lời mời gắn thẻ bài viết/ảnh đang chờ tôi xác nhận (B3-18)',
  })
  @ApiOkResponse({ type: PaginatedPendingTagsResponseDto })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  listPendingTags(
    @CurrentUser() user: AuthUser,
    @Query() query: ListPendingTagsQueryDto,
  ): Promise<PaginatedPendingTagsResponseDto> {
    return this.feedService.listPendingTags(user, query);
  }

  @Get('profile/:profileId')
  @ApiOperation({
    summary:
      'Tường cá nhân của hồ sơ thành viên: bài viết đã đăng và bài được gắn thẻ đã xác nhận (B3-18)',
    description:
      'Chỉ trả bài viết PUBLISHED trong phạm vi xem của người gọi. Gỡ thẻ (REMOVED) có hiệu lực ngay lập tức. (Tương thích ngược B3-18a — tích hợp FE mới nên dùng GET /profiles/:profileId/wall và GET /profiles/:profileId/memorial-wall.)',
  })
  @ApiParam({ name: 'profileId', format: 'uuid', description: 'UUID hồ sơ thành viên' })
  @ApiOkResponse({ type: PaginatedPostsResponseDto })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hồ sơ thành viên trong dòng họ' })
  listProfilePosts(
    @CurrentUser() user: AuthUser,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @Query() query: ListHomeFeedQueryDto,
  ): Promise<PaginatedPostsResponseDto> {
    return this.feedService.listProfilePosts(user, profileId, query);
  }

  @Post(':id/tags')
  @ApiOperation({
    summary: 'Tác giả gắn thẻ thành viên vào bài viết hoặc ảnh đính kèm (B3-18)',
    description:
      'Chỉ tác giả bài viết được gắn thẻ thành viên có quyền xem bài (chặn hồ sơ REMOVED theo BR-13). Gửi thông báo POST_TAGGED qua NotificationService để người được gắn thẻ xác nhận hoặc gỡ.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiCreatedResponse({ type: [PostTagViewDto] })
  @ApiBadRequestResponse({
    description: 'Bài viết đã ẩn/xóa, hồ sơ REMOVED, vượt quá 20 thẻ hoặc dữ liệu không hợp lệ',
  })
  @ApiForbiddenResponse({
    description: 'Không phải tác giả bài viết hoặc gắn thẻ thành viên ngoài phạm vi xem bài',
  })
  @ApiNotFoundResponse({
    description: 'Không tìm thấy bài viết, ảnh đính kèm hoặc hồ sơ thành viên',
  })
  createPostTags(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreatePostTagsDto,
  ): Promise<PostTagViewDto[]> {
    return this.feedService.createPostTags(user, id, dto);
  }

  @Get(':id/tags')
  @ApiOperation({
    summary: 'Danh sách thẻ thành viên trên bài viết / ảnh (B3-18)',
    description:
      'Trả mọi thẻ APPROVED; thẻ PENDING chỉ hiển thị với tác giả bài viết hoặc chính người được gắn thẻ. Thẻ REMOVED không bao giờ xuất hiện.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: [PostTagViewDto] })
  listPostTags(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PostTagViewDto[]> {
    return this.feedService.listPostTags(user, id);
  }

  @Patch(':id/tags/:tagId')
  @ApiOperation({
    summary: 'Người được gắn thẻ xác nhận (APPROVE) hoặc từ chối (REJECT) thẻ (B3-18)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiParam({ name: 'tagId', format: 'uuid', description: 'UUID thẻ gắn thành viên' })
  @ApiOkResponse({ type: PostTagViewDto })
  @ApiForbiddenResponse({ description: 'Chỉ người được gắn thẻ mới được xác nhận hoặc từ chối' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc thẻ gắn thành viên' })
  respondToPostTag(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tagId', ParseUUIDPipe) tagId: string,
    @Body() dto: RespondPostTagDto,
  ): Promise<PostTagViewDto> {
    return this.feedService.respondToPostTag(user, id, tagId, dto);
  }

  @Delete(':id/tags/:tagId')
  @ApiOperation({
    summary: 'Người được gắn thẻ hoặc tác giả bài viết gỡ thẻ (hiệu lực ngay — B3-18)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiParam({ name: 'tagId', format: 'uuid', description: 'UUID thẻ gắn thành viên' })
  @ApiOkResponse({ type: RemovePostTagResultDto })
  @ApiForbiddenResponse({ description: 'Chỉ tác giả hoặc người được gắn thẻ mới có quyền gỡ thẻ' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc thẻ gắn thành viên' })
  removePostTag(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('tagId', ParseUUIDPipe) tagId: string,
  ): Promise<RemovePostTagResultDto> {
    return this.feedService.removePostTag(user, id, tagId);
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
  @ApiOperation({
    summary:
      'Lấy danh sách bình luận gốc hoặc nhánh trả lời của bài viết theo phân trang cursor (UC-21 / B3-14)',
    description:
      'Truyền parentCommentId để lấy nhánh trả lời; bỏ trống để lấy bình luận gốc. Hỗ trợ replyCount, cảm xúc bình luận và bảo toàn cây khi bình luận cha bị xóa mềm.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({
    type: PaginatedCommentsResponseDto,
    description: 'Danh sách bình luận phân trang { items, nextCursor }',
  })
  @ApiBadRequestResponse({ description: 'Bài viết đã bị ẩn/đã xóa hoặc tham số lọc không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc bình luận cha' })
  listComments(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListCommentsQueryDto,
  ): Promise<PaginatedCommentsResponseDto> {
    return this.feedService.listComments(user, id, query);
  }

  @Get(':id/comments/:commentId/replies')
  @ApiOperation({
    summary: 'Lấy danh sách trả lời theo nhánh của một bình luận cha (phân trang cursor, B3-14)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiParam({ name: 'commentId', format: 'uuid', description: 'UUID bình luận cha' })
  @ApiOkResponse({
    type: PaginatedCommentsResponseDto,
    description: 'Danh sách bình luận trả lời phân trang { items, nextCursor }',
  })
  @ApiBadRequestResponse({ description: 'Bài viết đã bị ẩn/đã xóa hoặc cursor/limit không hợp lệ' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xem bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc bình luận cha' })
  listCommentReplies(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Query() query: ListCommentRepliesQueryDto,
  ): Promise<PaginatedCommentsResponseDto> {
    return this.feedService.listCommentReplies(user, id, commentId, query);
  }

  @Post(':id/comments')
  @ApiOperation({
    summary: 'Thêm bình luận hoặc trả lời lồng nhau vào bài viết (UC-21 / B3-14)',
    description:
      'Truyền parentCommentId để trả lời một bình luận (tối đa 2 cấp lồng nhau). Chặn nếu bài viết hoặc bình luận cha đã ẩn/xóa và ghi AuditLog.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiCreatedResponse({ type: CommentViewDto, description: 'Bình luận đã được lưu' })
  @ApiBadRequestResponse({
    description:
      'Bài viết/bình luận cha đã ẩn/xóa, vượt giới hạn độ sâu lồng nhau hoặc nội dung rỗng',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền bình luận bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc bình luận cha' })
  createComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCommentDto,
  ): Promise<CommentViewDto> {
    return this.feedService.createComment(user, id, dto);
  }

  @Put(':id/comments/:commentId/reaction')
  @ApiOperation({
    summary: 'Thả, đổi hoặc gỡ cảm xúc trên bình luận (UC-21 mở rộng / B3-14)',
    description:
      'Bấm lặp cùng loại cảm xúc hoặc truyền kind = null để gỡ. Chặn nếu bài viết hoặc bình luận đã ẩn/xóa và ghi AuditLog.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiParam({ name: 'commentId', format: 'uuid', description: 'UUID bình luận' })
  @ApiOkResponse({
    type: CommentReactionResultDto,
    description: 'Tổng hợp cảm xúc bình luận sau cập nhật',
  })
  @ApiBadRequestResponse({
    description: 'Bài viết hoặc bình luận đã ẩn/xóa, hoặc loại cảm xúc sai',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền tương tác với bài viết của chi khác' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc bình luận' })
  putCommentReaction(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto: PutReactionDto,
  ): Promise<CommentReactionResultDto> {
    return this.feedService.putCommentReaction(user, id, commentId, dto);
  }

  @Patch(':id/pin')
  @ApiOperation({
    summary: 'Ghim / bỏ ghim hoặc đánh dấu thông báo chính thức cho bài viết (UC-22 / B3-08)',
    description:
      'Bài Toàn họ chỉ Trưởng họ được thao tác; bài Trong chi do Trưởng họ hoặc Trưởng chi quản lý chi đó thao tác. Chặn KTV (403) và bài đã ẩn/xóa (400); ghi AuditLog.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({
    type: PostViewDto,
    description: 'Bài viết sau khi cập nhật trạng thái ghim / thông báo chính thức',
  })
  @ApiBadRequestResponse({ description: 'Thiếu trường cập nhật hoặc bài viết đã bị ẩn/đã xóa' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description: 'Không có quyền ghim/đánh dấu thông báo cho phạm vi bài viết này (hoặc KTV)',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết trong dòng họ' })
  pinPost(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PinPostDto,
  ): Promise<PostViewDto> {
    return this.feedService.pinPost(user, id, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Tác giả sửa bài viết (UC-24) hoặc Trưởng họ/Trưởng chi kiểm duyệt ẩn/khôi phục bài viết (UC-23 / B3-08)',
    description:
      'Chỉ tác giả được sửa content/category của bài đang hiển thị (không sửa được nội dung người khác). Chỉ Trưởng họ (toàn họ) hoặc Trưởng chi (đúng chi quản lý) được ẩn/khôi phục bài viết và bắt buộc cung cấp reason (ADR-0004). Chặn KTV (403) và ghi AuditLog.',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: PostViewDto, description: 'Bài viết sau khi cập nhật hoặc kiểm duyệt' })
  @ApiBadRequestResponse({
    description: 'Dữ liệu rỗng, thiếu lý do kiểm duyệt hoặc bài viết đã xóa',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description:
      'Không có quyền sửa nội dung người khác, ngoài phạm vi kiểm duyệt chi hoặc vai trò KTV',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết trong dòng họ' })
  updatePost(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePostDto,
  ): Promise<PostViewDto> {
    return this.feedService.updatePost(user, id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'Xóa mềm bài viết bởi tác giả (UC-24) hoặc Trưởng họ/Trưởng chi kiểm duyệt (UC-23 / B3-08)',
    description:
      'Chuyển trạng thái bài viết sang DELETED (xóa mềm, bỏ ghim) và ghi AuditLog. Khi Trưởng họ/Trưởng chi xóa bài người khác bắt buộc cung cấp reason (body.reason hoặc query ?reason=). Chặn KTV (403).',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({
    type: DeletePostResultDto,
    description: 'Bài viết đã chuyển sang trạng thái DELETED',
  })
  @ApiBadRequestResponse({ description: 'Thiếu lý do kiểm duyệt hoặc bài viết đã bị xóa trước đó' })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Không có quyền xóa bài viết này (hoặc vai trò KTV)' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết trong dòng họ' })
  deletePost(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto?: ModerateContentDto,
    @Query('reason') queryReason?: string,
  ): Promise<DeletePostResultDto> {
    return this.feedService.deletePost(user, id, dto, queryReason);
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({
    summary:
      'Xóa mềm bình luận, giữ cấu trúc cây nhánh nếu còn trả lời con (UC-23, UC-24 / B3-08, B3-14)',
  })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiParam({ name: 'commentId', format: 'uuid', description: 'UUID bình luận cần xóa mềm' })
  @ApiOkResponse({
    type: DeleteCommentResultDto,
    description: 'Bình luận đã chuyển sang trạng thái DELETED và ghi AuditLog',
  })
  @ApiBadRequestResponse({
    description: 'Bài viết đã ẩn/xóa, bình luận đã bị xóa trước đó hoặc thiếu lý do kiểm duyệt',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description: 'Không có quyền xóa bình luận của người khác (hoặc vai trò KTV)',
  })
  @ApiNotFoundResponse({ description: 'Không tìm thấy bài viết hoặc bình luận' })
  softDeleteComment(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
    @Body() dto?: ModerateContentDto,
    @Query('reason') queryReason?: string,
  ): Promise<DeleteCommentResultDto> {
    return this.feedService.softDeleteComment(user, id, commentId, dto, queryReason);
  }

  @Put(':id/reaction')
  @ApiOperation({ summary: 'Thả, đổi hoặc gỡ cảm xúc trên bài viết (UC-21, B3-05)' })
  @ApiParam({ name: 'id', format: 'uuid', description: 'UUID bài viết' })
  @ApiOkResponse({ type: ReactionResultDto, description: 'Tổng hợp cảm xúc sau cập nhật' })
  @ApiBadRequestResponse({
    description: 'Loại cảm xúc không hợp lệ hoặc bài viết đã ẩn/đã xóa',
  })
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
