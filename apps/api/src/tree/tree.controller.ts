import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import {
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
  GetTreeQueryDto,
  GetUnplacedProfilesQueryDto,
  TreeBranchChildrenResponseDto,
  TreeRootResponseDto,
  UnplacedProfilesResponseDto,
} from './dto';
import { TreeService } from './tree.service';

@ApiTags('Tree')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tree')
export class TreeController {
  constructor(private readonly treeService: TreeService) {}

  @Get()
  @ApiOperation({
    summary: 'Xem sơ đồ cây gia phả theo rootId và depth (UC-16 / UI-09)',
    description:
      'Trả về danh sách nodes/edges chuẩn hóa cho React Flow + dagre kèm cấu trúc hộ gia đình (xếp vợ/chồng cùng hàng). Cây rỗng vẫn trả HTTP 200 với nodes=[], edges=[].',
  })
  @ApiOkResponse({
    type: TreeRootResponseDto,
    description:
      'Dữ liệu cây gia phả (trả nodes=[], edges=[], root=null nếu dòng họ chưa có hồ sơ)',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hồ sơ gốc (rootId) trong dòng họ' })
  getTree(
    @CurrentUser() user: AuthUser,
    @Query() query: GetTreeQueryDto,
  ): Promise<TreeRootResponseDto> {
    return this.treeService.getTreeRoot(user, query);
  }

  @Get('unplaced')
  @ApiOperation({
    summary: 'Danh sách hồ sơ đang chờ xếp vị trí trên cây gia phả (UC-16)',
    description:
      'Trưởng họ thấy toàn họ, Trưởng chi thấy chi mình phụ trách; thành viên thường và KTV bị chặn 403.',
  })
  @ApiOkResponse({
    type: UnplacedProfilesResponseDto,
    description: 'Danh sách phân trang cursor các hồ sơ chưa có vị trí',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({
    description: 'Chỉ Trưởng họ hoặc Trưởng chi mới có quyền xem danh sách chờ xếp vị trí',
  })
  getUnplaced(
    @CurrentUser() user: AuthUser,
    @Query() query: GetUnplacedProfilesQueryDto,
  ): Promise<UnplacedProfilesResponseDto> {
    return this.treeService.getUnplacedProfiles(user, query);
  }

  @Get(':profileId/children')
  @ApiOperation({
    summary: 'Tải mở rộng nhánh con trực tiếp của một nút trên cây (UC-16 / UI-09)',
    description:
      'Lấy các con trực tiếp kèm vợ/chồng của từng con và các cạnh PARENT_CHILD / SPOUSE tương ứng.',
  })
  @ApiParam({ name: 'profileId', description: 'UUID hồ sơ cha/mẹ cần mở rộng', format: 'uuid' })
  @ApiOkResponse({
    type: TreeBranchChildrenResponseDto,
    description: 'Danh sách hộ con trực tiếp và nodes/edges mở rộng',
  })
  @ApiUnauthorizedResponse({ description: 'Chưa đăng nhập hoặc JWT không hợp lệ' })
  @ApiForbiddenResponse({ description: 'Tài khoản chưa liên kết hồ sơ thành viên trong dòng họ' })
  @ApiNotFoundResponse({ description: 'Không tìm thấy hồ sơ trong dòng họ của người dùng' })
  getChildren(
    @CurrentUser() user: AuthUser,
    @Param('profileId', ParseUUIDPipe) profileId: string,
  ): Promise<TreeBranchChildrenResponseDto> {
    return this.treeService.getTreeChildren(user, profileId);
  }
}
