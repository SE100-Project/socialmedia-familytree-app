import {
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/auth.guard';
import { BlockService } from './block.service';
import { ChatMemberContext, ChatMemberGuard, CurrentChatMember } from './chat-member.guard';
import { ChatGateway } from './chat.gateway';
import { ConversationService } from './conversation.service';
import {
  AddConversationMembersDto,
  CreateGroupConversationDto,
  ListConversationsQueryDto,
  ListMessagesQueryDto,
  MarkConversationReadDto,
  MuteConversationDto,
  OpenDirectConversationDto,
  SearchChatMembersQueryDto,
  SearchMessagesQueryDto,
  SendMessageDto,
  ToggleReactionDto,
  UpdateConversationDto,
  UpdateConversationMemberRoleDto,
} from './dto';
import { MessageService } from './message.service';

@ApiTags('Messages')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ChatMemberGuard)
@Controller('messages')
export class MessagingController {
  constructor(
    private readonly conversations: ConversationService,
    private readonly messages: MessageService,
    private readonly blocks: BlockService,
    @Optional() private readonly gateway?: ChatGateway,
  ) {}

  @Get('unread-count')
  @ApiOperation({ summary: 'Lấy nhanh tổng số hội thoại và tin nhắn chưa đọc' })
  getUnreadCount(@CurrentChatMember() ctx: ChatMemberContext) {
    return this.conversations.getUnreadCount(ctx);
  }

  @Get('members')
  @ApiOperation({ summary: 'Tìm thành viên cùng dòng họ để nhắn 1–1 hoặc tạo nhóm' })
  searchMembers(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Query() query: SearchChatMembersQueryDto,
  ) {
    return this.conversations.searchClanMembers(ctx, query);
  }

  @Get('search')
  @ApiOperation({ summary: 'Tìm kiếm tin nhắn trong các hội thoại đang tham gia' })
  searchMessages(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Query() query: SearchMessagesQueryDto,
  ) {
    return this.messages.searchMessages(ctx, query);
  }

  @Get('blocks')
  @ApiOperation({ summary: 'Danh sách tài khoản đang chặn 1–1' })
  listBlocks(@CurrentChatMember() ctx: ChatMemberContext) {
    return this.blocks.listBlocks(ctx);
  }

  @Post('blocks/:accountId')
  @ApiOperation({ summary: 'Chặn nhắn tin & gọi điện 1–1 với thành viên' })
  blockUser(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.blocks.blockUser(ctx, accountId);
  }

  @Delete('blocks/:accountId')
  @ApiOperation({ summary: 'Bỏ chặn thành viên' })
  unblockUser(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    return this.blocks.unblockUser(ctx, accountId);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'Danh sách hội thoại của thành viên' })
  listConversations(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Query() query: ListConversationsQueryDto,
  ) {
    return this.conversations.listConversations(ctx, query);
  }

  @Post('conversations/direct')
  @ApiOperation({ summary: 'Mở hoặc tạo phòng nhắn tin 1–1' })
  async openDirect(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Body() dto: OpenDirectConversationDto,
  ) {
    const detail = await this.conversations.openOrCreateDirect(ctx, dto);
    for (const member of detail.members) {
      this.gateway?.joinUserSocketsToConversation(member.accountId, detail.id);
    }
    return detail;
  }

  @Post('conversations/group')
  @ApiOperation({ summary: 'Tạo nhóm chat mới' })
  async createGroup(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Body() dto: CreateGroupConversationDto,
  ) {
    const detail = await this.conversations.createGroup(ctx, dto);
    for (const member of detail.members) {
      this.gateway?.joinUserSocketsToConversation(member.accountId, detail.id);
    }
    return detail;
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'Chi tiết hội thoại, thành viên và trạng thái chặn' })
  getConversation(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.conversations.getConversationDetail(ctx, id);
  }

  @Patch('conversations/:id')
  @ApiOperation({ summary: 'Cập nhật tên, ảnh hoặc chế độ chỉ quản trị viên nhắn' })
  updateConversation(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateConversationDto,
  ) {
    return this.conversations.updateConversation(ctx, id, dto);
  }

  @Post('conversations/:id/members')
  @ApiOperation({ summary: 'Thêm thành viên vào nhóm chat' })
  async addMembers(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddConversationMembersDto,
  ) {
    const detail = await this.conversations.addMembers(ctx, id, dto);
    for (const accountId of dto.accountIds) {
      this.gateway?.joinUserSocketsToConversation(accountId, id);
    }
    return detail;
  }

  @Patch('conversations/:id/members/:accountId')
  @ApiOperation({ summary: 'Đổi vai trò hoặc chuyển Trưởng nhóm' })
  updateMemberRole(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Body() dto: UpdateConversationMemberRoleDto,
  ) {
    return this.conversations.updateMemberRole(ctx, id, accountId, dto);
  }

  @Delete('conversations/:id/members/:accountId')
  @ApiOperation({ summary: 'Rời nhóm hoặc mời thành viên ra khỏi nhóm' })
  async removeMember(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('accountId', ParseUUIDPipe) accountId: string,
  ) {
    const result = await this.conversations.removeOrLeaveMember(ctx, id, accountId);
    this.gateway?.leaveUserSocketsFromConversation(accountId, id);
    return result;
  }

  @Delete('conversations/:id')
  @ApiOperation({ summary: 'Giải tán nhóm chat (soft archive)' })
  async archiveGroup(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const result = await this.conversations.archiveGroup(ctx, id);
    this.gateway?.evictConversationRoom(id);
    return result;
  }

  @Post('conversations/:id/read')
  @ApiOperation({ summary: 'Đánh dấu đã đọc hội thoại' })
  async markRead(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MarkConversationReadDto,
  ) {
    const result = await this.conversations.markRead(ctx, id, dto);
    this.gateway?.emitConversationRead(id, ctx.accountId, {
      conversationId: id,
      accountId: ctx.accountId,
      lastReadAt: result.lastReadAt,
      lastReadMsgId: result.lastReadMsgId,
    });
    return result;
  }

  @Patch('conversations/:id/mute')
  @ApiOperation({ summary: 'Tắt/bật thông báo hội thoại' })
  muteConversation(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MuteConversationDto,
  ) {
    return this.conversations.muteConversation(ctx, id, dto);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Tải lịch sử tin nhắn theo cursor' })
  listMessages(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.messages.listMessages(ctx, id, query);
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'Gửi tin nhắn mới (văn bản, ảnh, video hoặc tệp tài liệu)' })
  async sendMessage(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendMessageDto,
  ) {
    const message = await this.messages.sendMessage(ctx, id, dto);
    this.gateway?.emitMessageNew(id, message);
    return message;
  }

  @Delete(':messageId')
  @ApiOperation({ summary: 'Thu hồi tin nhắn của mình hoặc quản trị viên gỡ tin vi phạm' })
  async recallOrModerate(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    const result = await this.messages.recallOrModerateMessage(ctx, messageId);
    this.gateway?.emitMessageRecalled(result.message.conversationId, {
      conversationId: result.message.conversationId,
      messageId: result.message.id,
      kind: result.kind,
      recalledAt: result.message.recalledAt,
      deletedByModAt: result.message.deletedByModAt,
    });
    return result.message;
  }

  @Put(':messageId/reactions')
  @ApiOperation({ summary: 'Bật/tắt cảm xúc trên tin nhắn' })
  async toggleReaction(
    @CurrentChatMember() ctx: ChatMemberContext,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() dto: ToggleReactionDto,
  ) {
    const result = await this.messages.toggleReaction(ctx, messageId, dto);
    this.gateway?.emitMessageReaction(result.conversationId, {
      conversationId: result.conversationId,
      messageId: result.messageId,
      actorAccountId: result.actorAccountId,
      emoji: result.emoji,
      reacted: result.reacted,
      reactions: result.reactions.map(({ emoji, count }) => ({ emoji, count })),
    });
    return { messageId: result.messageId, reactions: result.reactions };
  }
}
