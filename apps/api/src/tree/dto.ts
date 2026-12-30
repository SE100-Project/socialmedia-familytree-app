import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType, Gender, MemberStatus, RelationType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { CursorPaginationDto } from '../common/pagination.dto';

export type ViewerPlacementStatus = 'PLACED' | 'WAITING';

/**
 * Độ sâu khởi tạo mặc định cho màn hình cây gia phả UI-09 (gốc + 2 đời hậu duệ = 3 tầng).
 * Lưu ý: với dòng họ có hệ số phân nhánh rất lớn, client nên truyền tường minh `?depth=2`
 * (như `apps/web/src/lib/tree-api.ts`) để kiểm soát kích thước payload khởi tạo.
 */
export const DEFAULT_INITIAL_TREE_DEPTH = 3;

/** Trần độ sâu tối đa cho một lần gọi GET /api/tree (tránh nghẽn layout React Flow). */
export const MAX_INITIAL_TREE_DEPTH = 10;

export class GetTreeQueryDto {
  @ApiPropertyOptional({
    description:
      'UUID hồ sơ gốc để dựng cây (mặc định tự xác định hồ sơ thủy tổ đời nhỏ nhất của dòng họ)',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID('all', { message: 'rootId phải là UUID hợp lệ' })
  rootId?: string;

  @ApiPropertyOptional({
    description: `Số tầng thế hệ khởi tạo (1–${MAX_INITIAL_TREE_DEPTH}, mặc định ${DEFAULT_INITIAL_TREE_DEPTH})`,
    default: DEFAULT_INITIAL_TREE_DEPTH,
    minimum: 1,
    maximum: MAX_INITIAL_TREE_DEPTH,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'depth phải là số nguyên' })
  @Min(1, { message: 'depth tối thiểu là 1' })
  @Max(MAX_INITIAL_TREE_DEPTH, { message: `depth tối đa là ${MAX_INITIAL_TREE_DEPTH}` })
  depth?: number;
}

export class TreeBranchSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Chi Trưởng' })
  name!: string;
}

export class TreeMemberDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Tên hiển thị; trả về "Khuyết danh" nếu hồ sơ đã xóa mềm (REMOVED / KHUYET_DANH)',
    example: 'Nguyễn Phúc Khang',
  })
  displayName!: string;

  @ApiProperty({
    enum: MemberStatus,
    description: 'Trạng thái hồ sơ: ALIVE (còn sống), DECEASED (đã mất), REMOVED (khuyết danh)',
  })
  status!: MemberStatus;

  @ApiProperty({
    description: 'true khi hồ sơ đã xóa mềm (REMOVED) và đã bị che toàn bộ thông tin cá nhân',
  })
  isAnonymous!: boolean;

  @ApiProperty({
    description: 'true khi hồ sơ có trạng thái DECEASED (đã mất) để frontend render style riêng',
  })
  isDeceased!: boolean;

  @ApiProperty({ description: 'true nếu là vợ/chồng (dâu/rể) xếp cùng hàng với chủ hộ' })
  isSpouse!: boolean;

  @ApiProperty({ description: 'true khi là vợ/chồng của chủ hộ và hai người đã ly hôn' })
  isDivorced!: boolean;

  @ApiPropertyOptional({ enum: Gender, nullable: true })
  gender!: Gender | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1 })
  generation!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Chi Trưởng' })
  branchName!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1910 })
  birthYear!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 1985 })
  deathYear!: number | null;

  @ApiPropertyOptional({ enum: CalendarType, nullable: true })
  deathCalendar!: CalendarType | null;

  @ApiProperty({ description: 'Hồ sơ đã liên kết tài khoản đăng nhập hay chưa' })
  hasAccount!: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'URL ảnh chân dung hồ sơ phả hệ (thu nhỏ WebP; luôn null khi REMOVED)',
  })
  portraitUrl?: string | null;
}

export class TreeFamilyUnitDto {
  @ApiProperty({ format: 'uuid', description: 'ID hồ sơ chính đại diện cho hộ gia đình' })
  id!: string;

  @ApiProperty({ example: 1 })
  generation!: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiProperty({
    type: () => [TreeMemberDto],
    description: 'Danh sách thành viên cùng hàng trong hộ (hồ sơ chính + vợ/chồng)',
  })
  members!: TreeMemberDto[];

  @ApiProperty({ description: 'Tổng số con trực tiếp của hộ gia đình (kể cả chưa tải mở rộng)' })
  childCount!: number;

  @ApiPropertyOptional({
    type: [String],
    description: 'ID cha/mẹ trực tiếp của hồ sơ chính trong hộ',
  })
  parentMemberIds?: string[];
}

export class TreeGraphNodeDataDto extends TreeMemberDto {
  @ApiProperty({
    description: 'Độ sâu tương đối tính từ nút gốc của truy vấn (0 = hàng gốc, 1 = con, ...)',
    example: 0,
  })
  depth!: number;

  @ApiProperty({
    format: 'uuid',
    description: 'ID hộ gia đình chứa nút này — dùng để xếp vợ/chồng cùng hàng',
  })
  familyUnitId!: string;

  @ApiProperty({
    type: [String],
    description: 'Danh sách ID vợ/chồng trong phạm vi để frontend bố trí ngang hàng',
  })
  spouseIds!: string[];

  @ApiProperty({ description: 'Hộ gia đình của nút này có còn nhánh con để mở rộng hay không' })
  hasChildren!: boolean;

  @ApiProperty({ description: 'Số lượng con trực tiếp của hộ gia đình chứa nút này' })
  childCount!: number;
}

export class TreeGraphNodeDto {
  @ApiProperty({ format: 'uuid', description: 'ID nút (trùng với MemberProfile.id)' })
  id!: string;

  @ApiProperty({ example: 'member', enum: ['member'] })
  type!: 'member';

  @ApiProperty({ type: () => TreeGraphNodeDataDto })
  data!: TreeGraphNodeDataDto;
}

export class TreeGraphEdgeDto {
  @ApiProperty({ example: 'parent-child:uuid1->uuid2' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  source!: string;

  @ApiProperty({ format: 'uuid' })
  target!: string;

  @ApiProperty({
    enum: RelationType,
    description: 'PARENT_CHILD (cha/mẹ–con) hoặc SPOUSE (vợ–chồng cùng hàng)',
  })
  type!: RelationType;

  @ApiProperty({
    description:
      'true khi là cạnh SPOUSE đã ly hôn và cả hai hồ sơ không REMOVED; cạnh PARENT_CHILD luôn false',
  })
  isDivorced!: boolean;
}

export class TreeRootResponseDto {
  @ApiProperty({ format: 'uuid' })
  clanId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  rootId!: string | null;

  @ApiProperty({ example: DEFAULT_INITIAL_TREE_DEPTH })
  depth!: number;

  @ApiProperty({ description: 'Tổng số hồ sơ thành viên trong dòng họ' })
  totalProfiles!: number;

  @ApiProperty({
    description:
      'Số hồ sơ đã có vị trí trên cây (đi tới được gốc cố định của dòng họ qua quan hệ active)',
  })
  connectedProfiles!: number;

  @ApiProperty({
    description: 'Số hồ sơ chờ xếp vị trí (không REMOVED và chưa nối tới gốc cố định của dòng họ)',
  })
  unconnectedCount!: number;

  @ApiPropertyOptional({
    enum: ['PLACED', 'WAITING'],
    nullable: true,
    description: 'Trạng thái vị trí của hồ sơ người đang xem so với gốc dòng họ',
  })
  viewerPlacement!: ViewerPlacementStatus | null;

  @ApiPropertyOptional({ type: () => TreeFamilyUnitDto, nullable: true })
  root!: TreeFamilyUnitDto | null;

  @ApiProperty({
    description:
      'Bản đồ các hộ con đã tải theo familyUnitId (phục vụ tương thích ngược UI-09). Lưu ý trường hợp hôn nhân nội tộc: hồ sơ bị ghép vào một hộ với tư cách isSpouse chỉ xuất hiện dưới nhánh duyệt trước trong childrenByFamilyId, trong khi edges vẫn giữ đủ mọi cạnh PARENT_CHILD — FE nên ưu tiên dựng đồ thị từ nodes/edges.',
    type: 'object',
    additionalProperties: {
      type: 'array',
      items: { $ref: '#/components/schemas/TreeFamilyUnitDto' },
    },
  })
  childrenByFamilyId!: Record<string, TreeFamilyUnitDto[]>;

  @ApiProperty({ type: () => [TreeBranchSummaryDto] })
  branches!: TreeBranchSummaryDto[];

  @ApiProperty({
    type: () => [TreeGraphNodeDto],
    description: 'Danh sách node chuẩn hóa cho React Flow + dagre',
  })
  nodes!: TreeGraphNodeDto[];

  @ApiProperty({
    type: () => [TreeGraphEdgeDto],
    description: 'Danh sách cạnh PARENT_CHILD và SPOUSE chuẩn hóa cho React Flow + dagre',
  })
  edges!: TreeGraphEdgeDto[];
}

export class TreeBranchChildrenResponseDto {
  @ApiProperty({ format: 'uuid', description: 'ID hộ cha được mở rộng' })
  familyId!: string;

  @ApiProperty({ format: 'uuid', description: 'ID hồ sơ cha được yêu cầu mở rộng' })
  parentId!: string;

  @ApiProperty({
    type: () => [TreeFamilyUnitDto],
    description: 'Danh sách hộ con trực tiếp (mỗi hộ gồm con + vợ/chồng cùng hàng)',
  })
  children!: TreeFamilyUnitDto[];

  @ApiProperty({
    type: () => [TreeGraphNodeDto],
    description: 'Danh sách node con và vợ/chồng chuẩn hóa cho React Flow',
  })
  nodes!: TreeGraphNodeDto[];

  @ApiProperty({
    type: () => [TreeGraphEdgeDto],
    description: 'Danh sách cạnh PARENT_CHILD (cha/mẹ → con) và SPOUSE (con ↔ vợ/chồng)',
  })
  edges!: TreeGraphEdgeDto[];
}

export class GetUnplacedProfilesQueryDto extends CursorPaginationDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'nextCursor của trang trước' })
  @IsOptional()
  @IsUUID('all', { message: 'Con trỏ phân trang không hợp lệ' })
  cursor?: string = undefined;
}

export class UnplacedProfileItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Nguyễn Văn Chờ' })
  fullName!: string;

  @ApiProperty({ enum: Gender })
  gender!: Gender;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 4 })
  generation!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'Chi Trưởng' })
  branchName!: string | null;

  @ApiProperty({ description: 'Hồ sơ đã liên kết tài khoản đăng nhập hay chưa' })
  hasAccount!: boolean;
}

export class UnplacedProfilesResponseDto {
  @ApiProperty({ type: () => [UnplacedProfileItemDto] })
  items!: UnplacedProfileItemDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}
