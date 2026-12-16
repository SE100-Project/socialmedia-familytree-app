import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const TREE_ANCESTOR_CHECKER = Symbol('TREE_ANCESTOR_CHECKER');

/**
 * Giao diện kiểm tra quan hệ tổ tiên do BE-3 (`TreeRepository`, B3-01) cung cấp.
 * Tách qua token để `GenealogyModule` không bị chặn khi `TreeModule` chưa sẵn sàng.
 */
export interface TreeAncestorChecker {
  /**
   * Trả về `true` nếu `ancestorId` đã là tổ tiên (trực tiếp hoặc gián tiếp) của `descendantId`.
   * Truyền `tx` khi gọi bên trong Prisma transaction để đọc nhất quán các cạnh chưa commit.
   */
  isAncestor(
    ancestorId: string,
    descendantId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean>;
}

/**
 * Stub tạm thời cho `B3-01` (`TreeRepository.isAncestor`) trả `false` theo chốt Sprint 0/1.
 * PostgreSQL vẫn còn trigger `trg_relationship_no_cycle` bảo vệ ở tầng CSDL.
 */
@Injectable()
export class StubTreeAncestorChecker implements TreeAncestorChecker {
  async isAncestor(
    _ancestorId: string,
    _descendantId: string,
    _tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    return false;
  }
}
