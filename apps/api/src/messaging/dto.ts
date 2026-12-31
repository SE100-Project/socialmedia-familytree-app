import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ConversationMemberRole, ConversationType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ALLOWED_REACTION_EMOJIS,
  AllowedReactionEmoji,
  DEFAULT_CONVERSATION_LIMIT,
  DEFAULT_MESSAGE_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  MAX_GROUP_INITIAL_MEMBERS,
  MAX_GROUP_NAME_LENGTH,
  MAX_MESSAGE_ATTACHMENTS,
  MAX_MESSAGE_CONTENT_LENGTH,
  MAX_PAGE_LIMIT,
} from './messaging.constants';

export class ListConversationsQueryDto {
  @ApiPropertyOptional({ description: 'Con trỏ base64 từ trang trước' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: DEFAULT_CONVERSATION_LIMIT, minimum: 1, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number = DEFAULT_CONVERSATION_LIMIT;

  @ApiPropertyOptional({ enum: ConversationType })
  @IsOptional()
  @IsEnum(ConversationType)
  type?: ConversationType;
}

export class OpenDirectConversationDto {
  @ApiPropertyOptional({ description: 'ID tài khoản thành viên cùng dòng họ' })
  @IsOptional()
  @IsUUID()
  targetAccountId?: string;

  @ApiPropertyOptional({ description: 'ID hồ sơ phả hệ thành viên cùng dòng họ (tự quy đổi tài khoản ở backend)' })
  @IsOptional()
  @IsUUID()
  targetProfileId?: string;
}

export class CreateGroupConversationDto {
  @ApiProperty({ example: 'Nhóm chuẩn bị Giỗ Tổ', maxLength: MAX_GROUP_NAME_LENGTH })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tên nhóm' })
  @MaxLength(MAX_GROUP_NAME_LENGTH)
  name: string;

  @ApiProperty({ type: [String], description: 'Danh sách ID tài khoản thành viên cùng dòng họ' })
  @IsArray()
  @ArrayMinSize(1, { message: 'Nhóm cần có ít nhất 1 thành viên khác' })
  @ArrayMaxSize(MAX_GROUP_INITIAL_MEMBERS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  memberAccountIds: string[];
}

export class UpdateConversationDto {
  @ApiPropertyOptional({ maxLength: MAX_GROUP_NAME_LENGTH })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tên nhóm không được để trống' })
  @MaxLength(MAX_GROUP_NAME_LENGTH)
  name?: string;

  @ApiPropertyOptional({ nullable: true, description: 'ID MediaAsset ảnh đại diện nhóm (hoặc null để gỡ)' })
  @IsOptional()
  @ValidateIf((_obj, value) => value !== null)
  @IsUUID()
  avatarMediaId?: string | null;

  @ApiPropertyOptional({ description: 'Bật/tắt chế độ chỉ quản trị viên được gửi tin' })
  @IsOptional()
  @IsBoolean()
  onlyAdminsCanPost?: boolean;
}

export class AddConversationMembersDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_GROUP_INITIAL_MEMBERS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  accountIds: string[];
}

export class UpdateConversationMemberRoleDto {
  @ApiProperty({ enum: ConversationMemberRole })
  @IsEnum(ConversationMemberRole)
  role: ConversationMemberRole;
}

export class MarkConversationReadDto {
  @ApiPropertyOptional({ description: 'ID tin nhắn đã đọc tới (bỏ trống = mới nhất)' })
  @IsOptional()
  @IsUUID()
  lastReadMessageId?: string;
}

export class MuteConversationDto {
  @ApiProperty({ nullable: true, description: 'Thời điểm tắt thông báo (ISO 8601) hoặc null để bật lại' })
  @ValidateIf((_obj, value) => value !== null)
  @IsISO8601()
  mutedUntil: string | null;
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ description: 'Con trỏ base64 tải tin nhắn cũ hơn' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: DEFAULT_MESSAGE_LIMIT, minimum: 1, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number = DEFAULT_MESSAGE_LIMIT;

  @ApiPropertyOptional({ description: 'Tải tin nhắn xung quanh một tin cụ thể (nhảy từ kết quả tìm kiếm)' })
  @IsOptional()
  @IsUUID()
  aroundMessageId?: string;
}

export class SendMessageDto {
  @ApiPropertyOptional({ maxLength: MAX_MESSAGE_CONTENT_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_MESSAGE_CONTENT_LENGTH)
  content?: string;

  @ApiPropertyOptional({ description: 'ID tin nhắn được trả lời trong cùng hội thoại' })
  @IsOptional()
  @IsUUID()
  replyToId?: string;

  @ApiPropertyOptional({ type: [String], maxItems: MAX_MESSAGE_ATTACHMENTS })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_MESSAGE_ATTACHMENTS, {
    message: `Mỗi tin nhắn tối đa ${MAX_MESSAGE_ATTACHMENTS} tệp đính kèm`,
  })
  @ArrayUnique()
  @IsUUID('all', { each: true })
  mediaAssetIds?: string[];

  @ApiPropertyOptional({ description: 'Khóa chống gửi trùng từ client' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  clientMessageId?: string;
}

export class ToggleReactionDto {
  @ApiProperty({ enum: ALLOWED_REACTION_EMOJIS })
  @IsIn(ALLOWED_REACTION_EMOJIS, {
    message: 'Biểu tượng cảm xúc không được hỗ trợ',
  })
  emoji: AllowedReactionEmoji;
}

export class SearchMessagesQueryDto {
  @ApiProperty({ description: 'Từ khóa tìm kiếm nội dung tin nhắn' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập từ khóa tìm kiếm' })
  @MaxLength(200)
  q: string;

  @ApiPropertyOptional({ description: 'Giới hạn tìm trong một hội thoại cụ thể' })
  @IsOptional()
  @IsUUID()
  conversationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: DEFAULT_SEARCH_LIMIT, minimum: 1, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number = DEFAULT_SEARCH_LIMIT;
}

export class SearchChatMembersQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({ default: DEFAULT_SEARCH_LIMIT, minimum: 1, maximum: MAX_PAGE_LIMIT })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_LIMIT)
  limit?: number = DEFAULT_SEARCH_LIMIT;
}
