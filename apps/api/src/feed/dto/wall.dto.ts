import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CalendarType, Gender, MemberStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import {
  normalizePostCategoryInput,
  POST_CATEGORIES,
  POST_SCOPES,
  PostCategoryDto,
  PostScopeDto,
} from './feed-constants';
import { PostViewDto } from './post.dto';

export const PROFILE_WALL_MODES = ['ALL', 'AUTHORED', 'ABOUT', 'MEMORIAL'] as const;
export type ProfileWallModeDto = (typeof PROFILE_WALL_MODES)[number];

export const PROFILE_WALL_TYPES = ['PERSONAL', 'MEMORIAL'] as const;
export type ProfileWallTypeDto = (typeof PROFILE_WALL_TYPES)[number];

function parseOptionalQueryBoolean(value: unknown): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1') return true;
    if (lower === 'false' || lower === '0') return false;
  }
  return value;
}

export class ListMemorialWallQueryDto {
  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    description: 'Lọc theo một trong 5 chuyên mục bài viết',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục lọc không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description: 'Chỉ lấy các bài tưởng niệm (`PostEmbedType.MEMORIAL`) gắn với hồ sơ này',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalQueryBoolean(value))
  @IsBoolean({ message: 'onlyMemorialPosts phải là kiểu boolean (true/false)' })
  onlyMemorialPosts?: boolean;

  @ApiPropertyOptional({
    description:
      'Con trỏ keyset mã hóa (base64url của (pinned, createdAt, id)) trả về từ trang trước',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'cursor phải là chuỗi hợp lệ' })
  @MaxLength(512, { message: 'cursor không hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class ListProfileWallQueryDto extends ListMemorialWallQueryDto {
  @ApiPropertyOptional({
    enum: PROFILE_WALL_MODES,
    default: 'ALL',
    description:
      'Chế độ lọc tường: ALL (của người đó + về người đó), AUTHORED (bài do người đó đăng), ABOUT (gắn thẻ đã xác nhận, nhắc tên, tưởng niệm, chia sẻ hồ sơ), MEMORIAL (tường tưởng niệm cho hồ sơ DECEASED)',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsIn(PROFILE_WALL_MODES, {
    message: 'mode chỉ chấp nhận ALL, AUTHORED, ABOUT hoặc MEMORIAL',
  })
  mode?: ProfileWallModeDto;
}

export class ProfileWallHeaderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  displayName!: string;

  @ApiProperty({ enum: MemberStatus })
  status!: MemberStatus;

  @ApiProperty()
  isAnonymous!: boolean;

  @ApiProperty()
  isOwner!: boolean;

  @ApiPropertyOptional({ enum: Gender, nullable: true })
  gender!: Gender | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  generation!: number | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '1990-05-12' })
  birthDate!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2020-03-14' })
  deathDate!: string | null;

  @ApiPropertyOptional({ enum: CalendarType, nullable: true })
  deathCalendar!: CalendarType | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  bio!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  hometown!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  avatarUrl!: string | null;
}

export class ProfileWallMemorialEventDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ enum: CalendarType })
  calendar!: CalendarType;

  @ApiProperty({ example: '1999-03-14' })
  originalDate!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2027-04-20' })
  solarDate!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  location!: string | null;

  @ApiProperty({ enum: POST_SCOPES })
  scope!: PostScopeDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;
}

export class ProfileWallMemorialInfoDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: '2020-03-14' })
  deathDate!: string | null;

  @ApiPropertyOptional({ enum: CalendarType, nullable: true })
  deathCalendar!: CalendarType | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '14/03 (Âm lịch)' })
  anniversaryLabel!: string | null;

  @ApiPropertyOptional({ type: () => ProfileWallMemorialEventDto, nullable: true })
  anniversaryEvent!: ProfileWallMemorialEventDto | null;
}

export class ProfileWallResponseDto {
  @ApiProperty({ type: () => ProfileWallHeaderDto })
  profile!: ProfileWallHeaderDto;

  @ApiProperty({ enum: PROFILE_WALL_TYPES })
  wallType!: ProfileWallTypeDto;

  @ApiProperty()
  isMemorialWall!: boolean;

  @ApiPropertyOptional({ type: () => ProfileWallMemorialInfoDto, nullable: true })
  memorial!: ProfileWallMemorialInfoDto | null;

  @ApiProperty({ type: () => [PostViewDto] })
  items!: PostViewDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Con trỏ keyset mã hóa cho trang kế tiếp (null nếu hết)',
  })
  nextCursor!: string | null;
}
