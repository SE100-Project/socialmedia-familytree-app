import { createHmac } from 'node:crypto';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/auth.guard';
import {
  ChatMemberContext,
  ChatMemberGuard,
  CurrentChatMember,
} from '../messaging/chat-member.guard';
import { CallRegistryService } from './call-registry.service';

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

function splitUrls(raw?: string): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

@ApiTags('Calls')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, ChatMemberGuard)
@Controller('calls')
export class CallController {
  constructor(private readonly registry: CallRegistryService) {}

  @Get('ice-servers')
  @ApiOperation({ summary: 'Lấy cấu hình STUN/TURN cho cuộc gọi WebRTC 1–1' })
  getIceServers(@CurrentChatMember() ctx: ChatMemberContext): {
    iceServers: IceServerConfig[];
    ringTimeoutMs: number;
  } {
    const stunUrls = splitUrls(process.env.STUN_URLS);
    const iceServers: IceServerConfig[] = [
      { urls: stunUrls.length > 0 ? stunUrls : DEFAULT_STUN_URLS },
    ];

    const turnUrls = splitUrls(process.env.TURN_URLS);
    const turnSecret = process.env.TURN_SECRET?.trim();
    const turnUsername = process.env.TURN_USERNAME?.trim();
    const turnCredential = process.env.TURN_CREDENTIAL?.trim() ?? '';

    if (turnUrls.length > 0) {
      if (turnSecret) {
        const expiry = Math.floor(Date.now() / 1000) + 3600;
        const username = `${expiry}:${ctx.accountId}`;
        // Chuẩn REST API của coturn (use-auth-secret) bắt buộc ký bằng HMAC-SHA1.
        const credential = createHmac('sha1', turnSecret).update(username).digest('base64');
        iceServers.push({ urls: turnUrls, username, credential });
      } else if (turnUsername) {
        iceServers.push({ urls: turnUrls, username: turnUsername, credential: turnCredential });
      }
    }

    return {
      iceServers,
      ringTimeoutMs: this.registry.getRingTimeoutMs(),
    };
  }
}
