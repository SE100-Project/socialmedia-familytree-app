import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContentStatus, MediaKind, PostEmbedType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export const POST_SCOPES = ['TOAN_HO', 'TRONG_CHI'] as const;
export type PostScopeDto = (typeof POST_SCOPES)[number];

/**
 * 5 chuyên mục bài viết theo thiết kế UI-13 / UC-19:
 *   - BAO_HY: Báo hỷ
 *   - TIN_BUON: Tin buồn
 *   - KY_NIEM_GIA_DINH: Kỷ niệm gia đình
 *   - KHUYEN_HOC_THANH_TICH: Khuyến học–Thành tích
 *   - GOC_HOAI_NIEM: Góc hoài niệm
 */
export const POST_CATEGORIES = [
  'BAO_HY',
  'TIN_BUON',
  'KY_NIEM_GIA_DINH',
  'KHUYEN_HOC_THANH_TICH',
  'GOC_HOAI_NIEM',
] as const;
export type PostCategoryDto = (typeof POST_CATEGORIES)[number];

export const DEFAULT_POST_CATEGORY: PostCategoryDto = 'KY_NIEM_GIA_DINH';

export const POST_CATEGORY_LABELS: Record<PostCategoryDto, string> = {
  BAO_HY: 'Báo hỷ',
  TIN_BUON: 'Tin buồn',
  KY_NIEM_GIA_DINH: 'Kỷ niệm gia đình',
  KHUYEN_HOC_THANH_TICH: 'Khuyến học–Thành tích',
  GOC_HOAI_NIEM: 'Góc hoài niệm',
};

const CATEGORY_ALIAS_MAP: Record<string, PostCategoryDto> = {
  bao_hy: 'BAO_HY',
  'báo hỷ': 'BAO_HY',
  'báo hỉ': 'BAO_HY',
  tin_buon: 'TIN_BUON',
  'tin buồn': 'TIN_BUON',
  ky_niem_gia_dinh: 'KY_NIEM_GIA_DINH',
  'kỷ niệm gia đình': 'KY_NIEM_GIA_DINH',
  khuyen_hoc_thanh_tich: 'KHUYEN_HOC_THANH_TICH',
  'khuyến học-thành tích': 'KHUYEN_HOC_THANH_TICH',
  goc_hoai_niem: 'GOC_HOAI_NIEM',
  'góc hoài niệm': 'GOC_HOAI_NIEM',
};

const LEGACY_CATEGORY_LABELS: Record<string, string> = {
  THONG_BAO: 'Thông báo',
  CHUNG: POST_CATEGORY_LABELS.KY_NIEM_GIA_DINH,
};

export function normalizePostCategoryInput(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const nfc = trimmed.normalize('NFC');
  const key = nfc
    .replace(/\s+/g, ' ')
    .replace(/\s*[–—-]\s*/g, '-')
    .toLowerCase();
  if (key in CATEGORY_ALIAS_MAP) {
    return CATEGORY_ALIAS_MAP[key];
  }
  const upperCode = nfc.replace(/\s+/g, '_').toUpperCase();
  if ((POST_CATEGORIES as readonly string[]).includes(upperCode)) {
    return upperCode;
  }
  return nfc;
}

export function resolveCategoryLabel(category: string): string {
  const normalized = normalizePostCategoryInput(category);
  if (typeof normalized === 'string') {
    if (normalized in POST_CATEGORY_LABELS) {
      return POST_CATEGORY_LABELS[normalized as PostCategoryDto];
    }
    if (normalized in LEGACY_CATEGORY_LABELS) {
      return LEGACY_CATEGORY_LABELS[normalized];
    }
  }
  return LEGACY_CATEGORY_LABELS[category] ?? category;
}

export const REACTION_KINDS = ['LOVE', 'LIKE', 'CARE', 'JOY'] as const;
export type ReactionKindDto = (typeof REACTION_KINDS)[number];

export const POST_EMBED_TYPES = [
  PostEmbedType.NORMAL,
  PostEmbedType.MEMORIAL,
  PostEmbedType.EVENT,
  PostEmbedType.FUNDRAISING,
  PostEmbedType.SHARE,
] as const;

export const MAX_POST_MEDIA_ITEMS = 10;
export const MAX_POST_VIDEOS = 1;
export const MAX_COMMENT_DEPTH = 2;
export const MAX_MODERATION_REASON_LENGTH = 500;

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

function normalizeOptionalReason(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export class CreatePostMediaItemDto {
  @ApiProperty({
    format: 'uuid',
    description: 'UUID của MediaAsset đã hoàn tất tải lên (status = READY, kind = IMAGE | VIDEO)',
  })
  @IsUUID('all', { message: 'mediaId phải là UUID hợp lệ' })
  mediaId!: string;

  @ApiPropertyOptional({
    description: 'Chú thích cho ảnh (tối đa 300 ký tự)',
    maxLength: 300,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null) return value;
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Chú thích ảnh phải là chuỗi ký tự' })
  @MaxLength(300, { message: 'Chú thích ảnh tối đa 300 ký tự' })
  caption?: string | null;

  @ApiPropertyOptional({
    description: 'Thứ tự hiển thị ảnh trong bài viết (mặc định theo thứ tự mảng, >= 0)',
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'sortOrder phải là số nguyên không âm' })
  @Min(0, { message: 'sortOrder tối thiểu là 0' })
  @Max(100, { message: 'sortOrder tối đa là 100' })
  sortOrder?: number;
}

export class CreatePostDto {
  @ApiProperty({
    description: 'Nội dung bài viết (bắt buộc, không rỗng sau trim, tối đa 5000 ký tự)',
    example: 'Chúc mừng cháu Nguyễn Văn Dũng đỗ đại học!',
  })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bài viết phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Nội dung bài viết không được để trống' })
  @MaxLength(5000, { message: 'Nội dung bài viết tối đa 5000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    enum: POST_SCOPES,
    default: 'TOAN_HO',
    description: 'Phạm vi hiển thị: TOAN_HO hoặc TRONG_CHI',
  })
  @IsOptional()
  @IsIn(POST_SCOPES, { message: 'Phạm vi bài viết chỉ chấp nhận TOAN_HO hoặc TRONG_CHI' })
  scope?: PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'UUID chi phái khi scope = TRONG_CHI (mặc định dùng chi của người đăng)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    default: DEFAULT_POST_CATEGORY,
    description:
      '5 chuyên mục bài viết: BAO_HY (Báo hỷ), TIN_BUON (Tin buồn), KY_NIEM_GIA_DINH (Kỷ niệm gia đình), KHUYEN_HOC_THANH_TICH (Khuyến học–Thành tích), GOC_HOAI_NIEM (Góc hoài niệm). Chấp nhận mã hoặc tên tiếng Việt.',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    type: () => [CreatePostMediaItemDto],
    maxItems: MAX_POST_MEDIA_ITEMS,
    description: `Danh sách tệp đính kèm theo bài (tối đa ${MAX_POST_MEDIA_ITEMS} tệp, gồm ảnh và tối đa ${MAX_POST_VIDEOS} video ở trạng thái READY)`,
  })
  @IsOptional()
  @IsArray({ message: 'mediaItems phải là một mảng tệp đính kèm' })
  @ArrayMaxSize(MAX_POST_MEDIA_ITEMS, {
    message: `Mỗi bài viết tối đa ${MAX_POST_MEDIA_ITEMS} tệp đính kèm`,
  })
  @ValidateNested({ each: true })
  @Type(() => CreatePostMediaItemDto)
  mediaItems?: CreatePostMediaItemDto[];

  @ApiPropertyOptional({
    enum: PostEmbedType,
    default: PostEmbedType.NORMAL,
    description:
      'Loại nội dung nhúng của khung bài viết dùng chung: NORMAL | MEMORIAL | EVENT | FUNDRAISING | SHARE',
  })
  @IsOptional()
  @IsEnum(PostEmbedType, {
    message: 'embedType chỉ chấp nhận NORMAL, MEMORIAL, EVENT, FUNDRAISING hoặc SHARE',
  })
  embedType?: PostEmbedType;

  @ApiPropertyOptional({
    type: 'object',
    nullable: true,
    additionalProperties: true,
    description:
      'Dữ liệu nội dung nhúng đi kèm embedType (chỉ chấp nhận trường cho phép: MEMORIAL: { profileId }; EVENT: { eventId }; FUNDRAISING: { campaignId, targetAmount? }; SHARE: { targetPostId, quote? }; NORMAL: null/không truyền). Dữ liệu hiển thị được máy chủ tải trực tiếp từ bản ghi gốc khi đọc.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject({ message: 'embedPayload phải là một đối tượng JSON hợp lệ' })
  embedPayload?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    default: false,
    description:
      'Đánh dấu thông báo chính thức (UC-22). Chỉ Trưởng họ (toàn họ) hoặc Trưởng chi (đúng chi quản lý) được phép bật.',
  })
  @IsOptional()
  @IsBoolean({ message: 'official phải là kiểu boolean (true/false)' })
  official?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      'Ghim bài viết lên đầu bảng tin ngay khi đăng (UC-22). Chỉ Trưởng họ (toàn họ) hoặc Trưởng chi (đúng chi quản lý) được phép bật.',
  })
  @IsOptional()
  @IsBoolean({ message: 'pinned phải là kiểu boolean (true/false)' })
  pinned?: boolean;
}

export class ListAlbumQueryDto {
  @ApiPropertyOptional({
    enum: ['ALL', 'TOAN_HO', 'TRONG_CHI'],
    default: 'ALL',
    description: 'Lọc phạm vi album ảnh (ALL, TOAN_HO, TRONG_CHI)',
  })
  @IsOptional()
  @IsIn(['ALL', 'TOAN_HO', 'TRONG_CHI'], {
    message: 'Phạm vi lọc album chỉ chấp nhận ALL, TOAN_HO hoặc TRONG_CHI',
  })
  scope?: 'ALL' | PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Lọc album theo chi cụ thể (không hợp lệ khi scope = TOAN_HO)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    description: 'Lọc album ảnh theo 1 trong 5 chuyên mục bài viết',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục lọc không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Con trỏ phân trang (UUID ảnh/tệp đính kèm cuối trang trước)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 24, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class ListPostsQueryDto {
  @ApiPropertyOptional({
    enum: ['ALL', 'TOAN_HO', 'TRONG_CHI'],
    default: 'ALL',
    description: 'Lọc phạm vi hiển thị (ALL, TOAN_HO, TRONG_CHI)',
  })
  @IsOptional()
  @IsIn(['ALL', 'TOAN_HO', 'TRONG_CHI'], {
    message: 'Phạm vi lọc chỉ chấp nhận ALL, TOAN_HO hoặc TRONG_CHI',
  })
  scope?: 'ALL' | PostScopeDto;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Lọc bảng tin theo chi cụ thể (không hợp lệ khi scope = TOAN_HO; thành viên chỉ lọc được chi thuộc phạm vi xem)',
  })
  @IsOptional()
  @IsUUID('all', { message: 'branchId phải là UUID hợp lệ' })
  branchId?: string;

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
    description: 'Lọc các bài thông báo chính thức (true/false)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalQueryBoolean(value))
  @IsBoolean({ message: 'official phải là kiểu boolean (true/false)' })
  official?: boolean;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Lọc các bài đang ghim (true/false)',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalQueryBoolean(value))
  @IsBoolean({ message: 'pinned phải là kiểu boolean (true/false)' })
  pinned?: boolean;

  @ApiPropertyOptional({
    description:
      'Con trỏ keyset ổn định (base64url của (pinned, createdAt, id)) trả về từ trang trước — không lặp/mất bài kể cả khi bài tại cursor bị ẩn/xóa hoặc bỏ ghim (tương thích ngược UUID)',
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

export class CreateCommentDto {
  @ApiProperty({ description: 'Nội dung bình luận (tối đa 2000 ký tự)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: `UUID bình luận cha khi trả lời lồng nhau (tối đa ${MAX_COMMENT_DEPTH} cấp độ sâu)`,
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;
}

export class ListCommentRepliesQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Con trỏ phân trang (UUID bình luận cuối trang trước). Lưu ý: nếu bình luận tại vị trí cursor vừa bị xóa mềm và không còn trả lời con, trang tiếp theo có thể trả rỗng sớm.',
  })
  @IsOptional()
  @IsUUID('all', { message: 'cursor phải là UUID hợp lệ' })
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên' })
  @Min(1, { message: 'limit tối thiểu là 1' })
  @Max(50, { message: 'limit tối đa là 50' })
  limit?: number;
}

export class ListCommentsQueryDto extends ListCommentRepliesQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'UUID bình luận cha để lấy nhánh trả lời; bỏ trống để lấy danh sách bình luận gốc của bài viết',
  })
  @IsOptional()
  @IsUUID('all', { message: 'parentCommentId phải là UUID hợp lệ' })
  parentCommentId?: string;
}

export class PutReactionDto {
  @ApiPropertyOptional({
    enum: REACTION_KINDS,
    nullable: true,
    description: 'Loại cảm xúc (LOVE | LIKE | CARE | JOY), truyền null để gỡ cảm xúc',
  })
  @IsOptional()
  @IsIn(REACTION_KINDS, { message: 'Loại cảm xúc không hợp lệ (LOVE, LIKE, CARE, JOY)' })
  kind?: ReactionKindDto | null;
}

export class PinPostDto {
  @ApiPropertyOptional({
    description: 'Ghim (true) hoặc bỏ ghim (false) bài viết (UC-22)',
  })
  @IsOptional()
  @IsBoolean({ message: 'pinned phải là kiểu boolean (true/false)' })
  pinned?: boolean;

  @ApiPropertyOptional({
    description: 'Đánh dấu (true) hoặc bỏ đánh dấu (false) thông báo chính thức (UC-22)',
  })
  @IsOptional()
  @IsBoolean({ message: 'official phải là kiểu boolean (true/false)' })
  official?: boolean;

  @ApiPropertyOptional({
    description:
      'Ghi chú / lý do thao tác ghim hoặc đánh dấu thông báo chính thức (tối đa 500 ký tự)',
    maxLength: MAX_MODERATION_REASON_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeOptionalReason(value))
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lý do phải là chuỗi ký tự' })
  @MaxLength(MAX_MODERATION_REASON_LENGTH, {
    message: `Lý do tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
  })
  reason?: string | null;
}

export class UpdatePostDto {
  @ApiPropertyOptional({
    description: 'Nội dung bài viết mới (chỉ tác giả bài viết được sửa, tối đa 5000 ký tự — UC-24)',
    maxLength: 5000,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bài viết phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Nội dung bài viết không được để trống' })
  @MaxLength(5000, { message: 'Nội dung bài viết tối đa 5000 ký tự' })
  content?: string;

  @ApiPropertyOptional({
    enum: POST_CATEGORIES,
    description: 'Chuyên mục mới (chỉ tác giả bài viết được sửa — UC-24)',
  })
  @IsOptional()
  @Transform(({ value }) => normalizePostCategoryInput(value))
  @IsIn(POST_CATEGORIES, {
    message:
      'Chuyên mục không hợp lệ (chỉ chấp nhận: Báo hỷ, Tin buồn, Kỷ niệm gia đình, Khuyến học–Thành tích, Góc hoài niệm)',
  })
  category?: PostCategoryDto;

  @ApiPropertyOptional({
    enum: ContentStatus,
    description:
      'Trạng thái kiểm duyệt bài viết (HIDDEN để ẩn, PUBLISHED để khôi phục, DELETED để xóa mềm — UC-23/UC-24). Thao tác kiểm duyệt bởi Trưởng họ/Trưởng chi bắt buộc đi kèm reason.',
  })
  @IsOptional()
  @IsEnum(ContentStatus, {
    message: 'Trạng thái bài viết chỉ chấp nhận PUBLISHED, HIDDEN hoặc DELETED',
  })
  status?: ContentStatus;

  @ApiPropertyOptional({
    description:
      'Lý do kiểm duyệt (bắt buộc khi Trưởng họ/Trưởng chi ẩn, khôi phục hoặc xóa bài người khác — ADR-0004)',
    maxLength: MAX_MODERATION_REASON_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeOptionalReason(value))
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lý do kiểm duyệt phải là chuỗi ký tự' })
  @MaxLength(MAX_MODERATION_REASON_LENGTH, {
    message: `Lý do kiểm duyệt tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
  })
  reason?: string | null;
}

export class UpdateCommentDto {
  @ApiPropertyOptional({
    description:
      'Nội dung bình luận mới (chỉ tác giả bình luận được sửa, tối đa 2000 ký tự — UC-24)',
    maxLength: 2000,
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'Nội dung bình luận phải là chuỗi ký tự' })
  @MinLength(1, { message: 'Vui lòng nhập nội dung bình luận' })
  @MaxLength(2000, { message: 'Nội dung bình luận tối đa 2000 ký tự' })
  content?: string;

  @ApiPropertyOptional({
    enum: ContentStatus,
    description:
      'Trạng thái kiểm duyệt bình luận (HIDDEN để ẩn, PUBLISHED để khôi phục, DELETED để xóa mềm — UC-23/UC-24). Thao tác kiểm duyệt bởi Trưởng họ/Trưởng chi bắt buộc đi kèm reason.',
  })
  @IsOptional()
  @IsEnum(ContentStatus, {
    message: 'Trạng thái bình luận chỉ chấp nhận PUBLISHED, HIDDEN hoặc DELETED',
  })
  status?: ContentStatus;

  @ApiPropertyOptional({
    description:
      'Lý do kiểm duyệt (bắt buộc khi Trưởng họ/Trưởng chi ẩn, khôi phục hoặc xóa bình luận người khác — ADR-0004)',
    maxLength: MAX_MODERATION_REASON_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeOptionalReason(value))
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lý do kiểm duyệt phải là chuỗi ký tự' })
  @MaxLength(MAX_MODERATION_REASON_LENGTH, {
    message: `Lý do kiểm duyệt tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
  })
  reason?: string | null;
}

export class ModerateContentDto {
  @ApiPropertyOptional({
    description:
      'Lý do kiểm duyệt xóa mềm (bắt buộc khi Trưởng họ/Trưởng chi xóa nội dung của người khác theo ADR-0004; tùy chọn khi tác giả tự xóa)',
    maxLength: MAX_MODERATION_REASON_LENGTH,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeOptionalReason(value))
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Lý do kiểm duyệt phải là chuỗi ký tự' })
  @MaxLength(MAX_MODERATION_REASON_LENGTH, {
    message: `Lý do kiểm duyệt tối đa ${MAX_MODERATION_REASON_LENGTH} ký tự`,
  })
  reason?: string | null;
}

export class DeletePostResultDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.DELETED })
  status!: ContentStatus;
}

export class PostAuthorDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'ID tài khoản tác giả (null nếu bình luận đã bị ẩn/xóa mềm)',
  })
  id!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'ID hồ sơ phả hệ tác giả' })
  profileId!: string | null;

  @ApiProperty({ example: 'Nguyễn Văn An', description: 'Tên hiển thị đã lọc riêng tư/ẩn danh' })
  displayName!: string;

  @ApiProperty({ description: 'true nếu hồ sơ tác giả đã xóa mềm (REMOVED / Khuyết danh)' })
  isAnonymous!: boolean;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  generation!: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'URL ảnh đại diện tài khoản (hoặc fallback ảnh chân dung)',
  })
  avatarUrl?: string | null;
}

export class PostMediaItemDto {
  @ApiProperty({ format: 'uuid', description: 'UUID bản ghi tệp đính kèm (Attachment)' })
  id!: string;

  @ApiProperty({ format: 'uuid', description: 'UUID bài viết chứa ảnh' })
  postId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, description: 'UUID MediaAsset (B1-13)' })
  mediaAssetId!: string | null;

  @ApiProperty({ example: 'gio-to-2026.jpg' })
  fileName!: string;

  @ApiProperty({ enum: MediaKind, example: MediaKind.IMAGE })
  kind!: MediaKind;

  @ApiProperty({ example: 'image/jpeg' })
  mimeType!: string;

  @ApiProperty({ example: 245120 })
  sizeBytes!: number;

  @ApiPropertyOptional({ type: Number, nullable: true })
  width!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  height!: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Thời lượng video (giây)' })
  durationSec!: number | null;

  @ApiProperty({ example: 0, description: 'Thứ tự hiển thị ảnh trong bài viết' })
  sortOrder!: number;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Chú thích ảnh' })
  caption!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Presigned GET URL ngắn hạn của ảnh gốc (từ B1-13 MediaService)',
  })
  url!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Presigned GET URL ngắn hạn của ảnh thu nhỏ WebP (từ B1-13 MediaService)',
  })
  thumbnailUrl!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Thời hạn URL (giây)' })
  expiresInSeconds!: number | null;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;
}

export class AlbumMediaItemDto extends PostMediaItemDto {
  @ApiProperty({ enum: POST_SCOPES })
  postScope!: PostScopeDto;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiProperty({ example: 'KY_NIEM_GIA_DINH' })
  category!: string;

  @ApiProperty({ example: 'Kỷ niệm gia đình' })
  categoryLabel!: string;

  @ApiProperty({ format: 'date-time' })
  postCreatedAt!: string;

  @ApiProperty({ type: () => PostAuthorDto })
  author!: PostAuthorDto;
}

export class PaginatedAlbumResponseDto {
  @ApiProperty({ type: () => [AlbumMediaItemDto] })
  items!: AlbumMediaItemDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class PostViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  clanId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  branchId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  branchName!: string | null;

  @ApiProperty({ enum: POST_SCOPES })
  scope!: PostScopeDto;

  @ApiProperty({ example: 'KY_NIEM_GIA_DINH' })
  category!: string;

  @ApiProperty({ example: 'Kỷ niệm gia đình' })
  categoryLabel!: string;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.PUBLISHED })
  status!: ContentStatus;

  @ApiProperty({ format: 'uuid' })
  authorId!: string;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  authorName!: string;

  @ApiProperty({ type: () => PostAuthorDto })
  author!: PostAuthorDto;

  @ApiProperty()
  content!: string;

  @ApiProperty({ enum: PostEmbedType, default: PostEmbedType.NORMAL })
  embedType!: PostEmbedType;

  @ApiPropertyOptional({
    type: 'object',
    nullable: true,
    additionalProperties: true,
    description:
      'Payload nội dung nhúng đã được máy chủ tải mới từ bản ghi gốc (ẩn tự động nếu hồ sơ REMOVED, sự kiện đã hủy hoặc bài gốc bị ẩn/xóa)',
  })
  embedPayload!: Record<string, unknown> | null;

  @ApiProperty({ type: () => [PostMediaItemDto], description: 'Danh sách ảnh đính kèm đã sắp xếp' })
  media!: PostMediaItemDto[];

  @ApiProperty({ description: 'Số lượng ảnh đính kèm của bài viết' })
  mediaCount!: number;

  @ApiProperty({
    type: [String],
    description: 'Danh sách URL ảnh hiển thị nhanh (tương thích ngược với FE)',
  })
  images!: string[];

  @ApiProperty()
  pinned!: boolean;

  @ApiProperty()
  official!: boolean;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ description: 'Tổng số lượt cảm xúc' })
  reactionCount!: number;

  @ApiProperty({
    description: 'Tổng hợp số lượt cảm xúc theo loại (LOVE, LIKE, CARE, JOY)',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty({ description: 'Số lượng bình luận đang hiển thị (PUBLISHED)' })
  commentCount!: number;
}

export class PaginatedPostsResponseDto {
  @ApiProperty({ type: () => [PostViewDto] })
  items!: PostViewDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Con trỏ keyset mã hóa (pinned, createdAt, id) cho trang kế tiếp (null nếu hết)',
  })
  nextCursor!: string | null;
}

export class CommentViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'UUID bình luận cha (null nếu là bình luận gốc)',
  })
  parentCommentId!: string | null;

  @ApiProperty({ example: 0, description: `Độ sâu nhánh bình luận (0..${MAX_COMMENT_DEPTH})` })
  depth!: number;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.PUBLISHED })
  status!: ContentStatus;

  @ApiProperty({
    description:
      'true nếu bình luận đã bị xóa mềm/ẩn nhưng vẫn giữ khung nhánh cho các trả lời con',
  })
  isDeleted!: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'ID tài khoản người bình luận (null khi bình luận đã bị ẩn/xóa mềm)',
  })
  authorId!: string | null;

  @ApiProperty({ example: 'Nguyễn Văn An' })
  authorName!: string;

  @ApiProperty({ type: () => PostAuthorDto })
  author!: PostAuthorDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'URL ảnh đại diện người bình luận (null khi ẩn danh hoặc bình luận đã xóa/ẩn)',
  })
  authorAvatarUrl?: string | null;

  @ApiProperty()
  content!: string;

  @ApiProperty({ format: 'date-time' })
  createdAt!: string;

  @ApiProperty({
    description: 'Số lượng bình luận trả lời trực tiếp đang hiển thị dưới bình luận này',
  })
  replyCount!: number;

  @ApiProperty({ description: 'Tổng số lượt cảm xúc trên bình luận' })
  reactionCount!: number;

  @ApiProperty({
    description: 'Tổng hợp số lượt cảm xúc trên bình luận theo loại (LOVE, LIKE, CARE, JOY)',
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;
}

export class PaginatedCommentsResponseDto {
  @ApiProperty({ type: () => [CommentViewDto] })
  items!: CommentViewDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  nextCursor!: string | null;
}

export class CommentReactionResultDto {
  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ format: 'uuid' })
  commentId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;
}

export class DeleteCommentResultDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiProperty({ enum: ContentStatus, example: ContentStatus.DELETED })
  status!: ContentStatus;

  @ApiProperty({
    description:
      'true nếu bình luận vẫn còn các trả lời con đang hiển thị nên được giữ lại dạng khung ẩn nội dung',
  })
  preservedChildren!: boolean;

  @ApiProperty({ description: 'Số lượng bình luận trả lời con được giữ cấu trúc cây' })
  replyCount!: number;
}

export class ReactionResultDto {
  @ApiProperty({ format: 'uuid' })
  postId!: string;

  @ApiPropertyOptional({ enum: REACTION_KINDS, nullable: true })
  myReaction!: ReactionKindDto | null;

  @ApiProperty()
  reactionCount!: number;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  reactionCounts!: Record<string, number>;
}
