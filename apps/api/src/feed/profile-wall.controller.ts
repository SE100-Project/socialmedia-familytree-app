import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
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
  ListMemorialWallQueryDto,
  ListProfileWallQueryDto,
  ProfileWallResponseDto,
} from './dto';
import { ProfileWallService } from './profile-wall.service';

@ApiTags('Profile Wall & Memorial (B3-18)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profiles')
export class ProfileWallController {
  constructor(private readonly profileWallService: ProfileWallService) {}

  @Get(':profileId/wall')
  @ApiOperation({
    summary:
      'Tường cá nhân / tường tưởng niệm theo hồ sơ thành viên (bài CỦA người đó và bài VỀ người đó — B3-18)',
    description:
      'Trả về thông tin đầu tường đã lọc theo cài đặt riêng tư (B3-06, không lộ SĐT/email/địa chỉ), thông tin tưởng niệm nếu hồ sơ DECEASED và danh sách bài viết PUBLISHED phân trang cursor (gồm bài đã đăng, gắn thẻ APPROVED, nhắc tên hợp lệ, thẻ tưởng niệm MEMORIAL và bài chia sẻ hồ sơ). Gỡ thẻ có hiệu lực ngay lập tức; hồ sơ REMOVED trả rỗng ẩn danh (BR-13).',
  })
  @ApiParam({ name: 'profileId', format: 'uuid', description: 'UUID hồ sơ thành viên' })
  @ApiOkResponse({ type: ProfileWallResponseDto })
  @ApiBadRequestResponse({
    description:
      'profileId/cursor/mode/category không hợp lệ hoặc gọi chế độ MEMORIAL cho hồ sơ chưa qua đời / REMOVED',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hồ sơ thành viên trong dòng họ' })
  getProfileWall(
    @CurrentUser() user: AuthUser,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @Query() query: ListProfileWallQueryDto,
  ): Promise<ProfileWallResponseDto> {
    return this.profileWallService.getProfileWall(user, profileId, query);
  }

  @Get(':profileId/memorial-wall')
  @ApiOperation({
    summary:
      'Tường tưởng niệm cho hồ sơ đã qua đời (`status = DECEASED`), kết hợp bài MEMORIAL và bài viết liên quan (B3-18)',
    description:
      'Chỉ áp dụng cho hồ sơ DECEASED; trả về ngày mất, nhãn/sự kiện ngày giỗ trong phạm vi xem của người gọi và danh sách bài tưởng niệm cùng bài viết liên quan (hỗ trợ `onlyMemorialPosts=true`).',
  })
  @ApiParam({ name: 'profileId', format: 'uuid', description: 'UUID hồ sơ thành viên đã qua đời' })
  @ApiOkResponse({ type: ProfileWallResponseDto })
  @ApiBadRequestResponse({
    description: 'Hồ sơ chưa qua đời, đã xóa mềm (REMOVED) hoặc tham số truy vấn không hợp lệ',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hồ sơ thành viên trong dòng họ' })
  getMemorialWall(
    @CurrentUser() user: AuthUser,
    @Param('profileId', ParseUUIDPipe) profileId: string,
    @Query() query: ListMemorialWallQueryDto,
  ): Promise<ProfileWallResponseDto> {
    return this.profileWallService.getMemorialWall(user, profileId, query);
  }
}
