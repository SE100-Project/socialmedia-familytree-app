import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { CalendarType, Gender, MemberStatus } from '@prisma/client';

/**
 * Query cho `GET /api/tree` (UC-16 — UI-09 Cây gia phả trực quan).
 */
export class TreeQueryDto {
  @ApiPropertyOptional({
    description:
      'ID hồ sơ gốc (UUID). Mặc định là nút Thủy tổ của dòng họ (hồ sơ không có cha/mẹ) nếu không truyền.',
    example: '40be3e41-4758-473e-84a8-665ccabeb24f',
  })
  @IsOptional()
  @IsUUID()
  rootId?: string;

  @ApiPropertyOptional({
    description: 'Độ sâu tối đa (số đời) tính từ nút gốc, kẹp trong 1–20.',
    default: 2,
    minimum: 1,
    maximum: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  depth?: number = 2;
}

/**
 * Một hồ sơ thành viên đã chuẩn hoá cho cây (khớp hợp đồng frontend `apps/web/src/lib/tree-api.ts`).
 *
 * Trạng thái hiển thị được đánh dấu qua `status`:
 *   - `REMOVED` (xóa mềm, "Khuyết danh" theo BR-13): `displayName = 'Khuyết danh'`,
 *     `isAnonymous = true` và che toàn bộ thông tin cá nhân (`gender`, năm sinh/mất, tài khoản).
 *   - `DECEASED` ("Đã mất"): giữ nguyên thông tin, frontend render style riêng.
 */
export interface TreeMemberDto {
  id: string;
  displayName: string;
  status: MemberStatus;
  isAnonymous: boolean;
  isSpouse: boolean;
  gender: Gender | null;
  generation: number | null;
  branchId: string | null;
  branchName: string | null;
  birthYear: number | null;
  deathYear: number | null;
  deathCalendar: CalendarType | null;
  hasAccount: boolean;
}

/**
 * Một "hộ gia đình" (family unit): người trực hệ + các vợ/chồng xếp cùng hàng.
 * `members[0]` luôn là người trực hệ (`isSpouse = false`), các phần tử sau là vợ/chồng.
 */
export interface TreeFamilyUnitDto {
  id: string;
  generation: number;
  branchId: string | null;
  branchName: string | null;
  members: TreeMemberDto[];
  childCount: number;
  parentMemberIds?: string[];
}

export interface TreeBranchSummaryDto {
  id: string;
  name: string;
}

/**
 * Kết quả `GET /api/tree`: gốc cây + ánh xạ con theo family id (frontend tự layout bằng dagre).
 * Trả về HTTP 200 với `root = null` khi dòng họ chưa có hồ sơ.
 */
export interface TreeRootResponseDto {
  clanId: string;
  totalProfiles: number;
  connectedProfiles?: number;
  unconnectedCount?: number;
  root: TreeFamilyUnitDto | null;
  childrenByFamilyId: Record<string, TreeFamilyUnitDto[]>;
  branches: TreeBranchSummaryDto[];
}

/** Kết quả `GET /api/tree/:profileId/children`: các hộ gia đình con của một node. */
export interface TreeBranchChildrenResponseDto {
  familyId: string;
  children: TreeFamilyUnitDto[];
}
