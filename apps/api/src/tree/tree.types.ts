import type { Gender, MemberStatus } from '@prisma/client';

/**
 * Một hồ sơ thành viên trong kết quả duyệt cây gia phả.
 *
 * `depth` = số đời tính từ hồ sơ gốc của truy vấn (hồ sơ gốc không nằm trong kết quả):
 *   1 = cha/mẹ (khi duyệt tổ tiên) hoặc con (khi duyệt hậu duệ)
 *   2 = ông/bà hoặc cháu
 *   3 = cụ hoặc chắt, ...
 */
export interface TreeMemberNode {
  id: string;
  fullName: string;
  gender: Gender;
  status: MemberStatus;
  generation: number | null;
  clanId: string;
  branchId: string | null;
  depth: number;
}
