import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthUser, JwtAuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { TreeQueryDto } from './tree.dto';
import { TreeService } from './tree.service';

@ApiTags('Tree')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('tree')
export class TreeController {
  constructor(private readonly treeService: TreeService) {}

  @Get()
  @ApiOperation({
    summary: 'Get the visualized family tree root with family units (UI-09, UC-16)',
  })
  @ApiOkResponse({
    description:
      'Tree root + childrenByFamilyId + spouses grouped per family unit + branch list. ' +
      'Returns { nodes empty } shape as root=null when the clan has no profiles.',
  })
  @ApiResponse({ status: 403, description: 'Caller has no linked member profile' })
  getTree(@CurrentUser() user: AuthUser, @Query() query: TreeQueryDto) {
    return this.treeService.getTree(user, query);
  }

  @Get(':profileId/children')
  @ApiOperation({
    summary: 'Load the child family units of a node when expanding a branch (UC-16)',
  })
  @ApiOkResponse({ description: 'Child family units of the given family id' })
  @ApiResponse({ status: 403, description: 'Caller has no linked member profile' })
  @ApiResponse({ status: 404, description: 'Family node not found' })
  getChildren(@CurrentUser() user: AuthUser, @Param('profileId', ParseUUIDPipe) profileId: string) {
    return this.treeService.getChildren(user, profileId);
  }
}
