import { BadRequestException, ForbiddenException } from '@nestjs/common';

export const CHAT_ERROR_CODES = {
  CHAT_NOT_MEMBER: 'CHAT_NOT_MEMBER',
  CHAT_ADMIN_ONLY: 'CHAT_ADMIN_ONLY',
  CHAT_BLOCKED: 'CHAT_BLOCKED',
  CHAT_FORBIDDEN_ROLE: 'CHAT_FORBIDDEN_ROLE',
  CHAT_EMPTY_MESSAGE: 'CHAT_EMPTY_MESSAGE',
  CHAT_MEDIA_INVALID: 'CHAT_MEDIA_INVALID',
  CHAT_RATE_LIMITED: 'CHAT_RATE_LIMITED',
  CHAT_CONTENT_TOO_LONG: 'CHAT_CONTENT_TOO_LONG',
} as const;

export type ChatErrorCode = (typeof CHAT_ERROR_CODES)[keyof typeof CHAT_ERROR_CODES];

export function throwChatForbidden(code: ChatErrorCode, message: string): never {
  throw new ForbiddenException({ code, message });
}

export function throwChatBadRequest(code: ChatErrorCode, message: string): never {
  throw new BadRequestException({ code, message });
}
