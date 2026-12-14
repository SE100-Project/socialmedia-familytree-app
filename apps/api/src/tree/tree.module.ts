import { Module } from '@nestjs/common';
import { TREE_ANCESTOR_CHECKER } from '../genealogy/tree-ancestor.port';
import { PrismaModule } from '../prisma/prisma.module';
import { TreeRepository } from './tree.repository';

/**
 * Module `tree` (UC-16, 17, 18, 37): đọc cây, tra cứu, chi tiết hồ sơ.
 *
 * B3-01 mới có tầng repository; service/controller sẽ bổ sung khi làm luồng xem cây.
 * `TREE_ANCESTOR_CHECKER` được bind vào `TreeRepository` để thay stub ở
 * `GenealogyModule` — từ nay việc chặn vòng quan hệ cha–con dùng truy vấn CTE thật.
 */
@Module({
  imports: [PrismaModule],
  providers: [TreeRepository, { provide: TREE_ANCESTOR_CHECKER, useExisting: TreeRepository }],
  exports: [TreeRepository, TREE_ANCESTOR_CHECKER],
})
export class TreeModule {}
