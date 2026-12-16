import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { TREE_ANCESTOR_CHECKER } from '../genealogy/tree-ancestor.port';
import { PrismaModule } from '../prisma/prisma.module';
import { TreeController } from './tree.controller';
import { TreeRepository } from './tree.repository';
import { TreeService } from './tree.service';

/**
 * Module `tree` (UC-16, 17, 18, 37): đọc cây, tra cứu, chi tiết hồ sơ.
 *
 * `TREE_ANCESTOR_CHECKER` được bind vào `TreeRepository` để thay stub ở
 * `GenealogyModule` — từ nay việc chặn vòng quan hệ cha–con dùng truy vấn CTE thật.
 */
@Module({
  imports: [ConfigModule, PrismaModule, AuthModule],
  controllers: [TreeController],
  providers: [
    TreeRepository,
    TreeService,
    { provide: TREE_ANCESTOR_CHECKER, useExisting: TreeRepository },
  ],
  exports: [TreeRepository, TreeService, TREE_ANCESTOR_CHECKER],
})
export class TreeModule {}
