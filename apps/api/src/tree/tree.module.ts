import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { TREE_ANCESTOR_CHECKER } from '../genealogy/tree-ancestor.port';
import { PrismaModule } from '../prisma/prisma.module';
import { TreeController } from './tree.controller';
import { TreeRepository } from './tree.repository';
import { TreeService } from './tree.service';

/**
 * Module `tree` (UC-16, 17, 18, 37): đọc cây, tra cứu, chi tiết hồ sơ.
 *
 * - B3-01: `TreeRepository` (recursive CTE) + bind `TREE_ANCESTOR_CHECKER`.
 * - B3-02: `TreeService` + `TreeController` phục vụ UI-09 Cây gia phả trực quan.
 */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [TreeController],
  providers: [
    TreeRepository,
    TreeService,
    { provide: TREE_ANCESTOR_CHECKER, useExisting: TreeRepository },
  ],
  exports: [TreeRepository, TreeService, TREE_ANCESTOR_CHECKER],
})
export class TreeModule {}
