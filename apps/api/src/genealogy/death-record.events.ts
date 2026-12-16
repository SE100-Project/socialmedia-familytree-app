import { Injectable, Logger } from '@nestjs/common';
import { CalendarType } from '@prisma/client';

export const GENEALOGY_DOMAIN_EVENT_BUS = Symbol('GENEALOGY_DOMAIN_EVENT_BUS');

export const GENEALOGY_MEMBER_DECEASED_EVENT = 'genealogy.member.deceased' as const;
export const GENEALOGY_DEATH_DATE_UPDATED_EVENT = 'genealogy.member.death_date_updated' as const;

export type GenealogyDeathEventType =
  | typeof GENEALOGY_MEMBER_DECEASED_EVENT
  | typeof GENEALOGY_DEATH_DATE_UPDATED_EVENT;

/**
 * Sự kiện nghiệp vụ phát sau khi giao dịch duyệt ghi nhận qua đời (UC-14 / B2-08)
 * hoặc cập nhật ngày mất commit thành công.
 *
 * Module lịch giỗ (UC-15 / B2-09) đăng ký lắng nghe qua `GenealogyDomainEventBus`
 * và dùng `eventId` (trùng `requestId` trong luồng duyệt, hoặc UUID riêng với cập nhật trực tiếp)
 * để đảm bảo idempotent chống tạo lịch giỗ trùng.
 *
 * Quy ước trường `burialPlace`:
 * - Với `genealogy.member.deceased`: chuỗi nơi an táng hoặc `null` nếu không nhập khi tạo đề xuất UC-14.
 * - Với `genealogy.member.death_date_updated`: không truyền (`undefined`) vì `MemberProfile` không lưu cột
 *   `burialPlace`; consumer `B2-09` phải giữ nguyên địa điểm tổ chức giỗ hiện có, không ghi đè thành rỗng.
 */
export interface MemberDeceasedEvent {
  eventType: GenealogyDeathEventType;
  eventId: string;
  clanId: string;
  branchId: string | null;
  profileId: string;
  fullName: string;
  deathDate: string;
  deathCalendar: CalendarType;
  burialPlace?: string | null;
  previousDeathDate: string | null;
  previousDeathCalendar: CalendarType | null;
  requestId: string | null;
  approverId: string;
  approvedAt: string;
  lockedAccountId: string | null;
  revokedRoleIds: string[];
}

export type MemberDeceasedListener = (event: MemberDeceasedEvent) => void | Promise<void>;

export interface GenealogyDomainEventPublisher {
  publishMemberDeceased(event: MemberDeceasedEvent): void;
  onMemberDeceased(listener: MemberDeceasedListener): () => void;
}

/**
 * In-process domain event bus cho phân hệ Genealogy (B2-08 -> B2-09).
 * - Chỉ được gọi SAU khi Prisma transaction đã commit thành công.
 * - Mọi ngoại lệ (sync/async) từ subscriber đều được bắt và ghi log cảnh báo để không làm hỏng
 *   luồng phê duyệt ghi nhận qua đời chính.
 */
@Injectable()
export class GenealogyDomainEventBus implements GenealogyDomainEventPublisher {
  private readonly logger = new Logger(GenealogyDomainEventBus.name);
  private readonly listeners = new Set<MemberDeceasedListener>();

  onMemberDeceased(listener: MemberDeceasedListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publishMemberDeceased(event: MemberDeceasedEvent): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        const result = listener(event);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          void (result as Promise<void>).catch((err: unknown) => {
            this.logger.warn(
              `Lỗi bất đồng bộ khi xử lý sự kiện ${event.eventType} [${event.eventId}]: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          });
        }
      } catch (err) {
        this.logger.warn(
          `Lỗi đồng bộ khi xử lý sự kiện ${event.eventType} [${event.eventId}]: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }
}
