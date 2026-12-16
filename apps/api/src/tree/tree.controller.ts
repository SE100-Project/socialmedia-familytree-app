import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { GetTreeQueryDto } from './dto';
import { TreeService } from './tree.service';

@ApiTags('Tree (UC-16)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tree')
export class TreeController {
  constructor(private readonly treeService: TreeService) {}

  @Get()
  @ApiOperation({ summary: 'Xem sơ đồ cây gia phả khởi tạo theo rootId và depth (UC-16)' })
  @ApiResponse({ status: 200, description: 'Cây gia phả (trả root=null nếu chưa có hồ sơ)' })
  getTree(@CurrentUser() user: AuthUser, @Query() query: GetTreeQueryDto) {
    return this.treeService.getTreeRoot(user, query);
  }

  @Get(':profileId/children')
  @ApiOperation({ summary: 'Tải nhánh con trực tiếp của một hồ sơ trên cây (UC-16)' })
  @ApiResponse({ status: 200, description: 'Danh sách hộ con trực tiếp' })
  @ApiResponse({ status: 404, description: 'Không tìm thấy hồ sơ trong dòng họ' })
  getChildren(
    @CurrentUser() user: AuthUser,
    @Param('profileId', ParseUUIDPipe) profileId: string,
  ) {
    return this.treeService.getTreeChildren(user, profileId);
  }
}
