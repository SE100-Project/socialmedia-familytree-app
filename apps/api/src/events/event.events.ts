import { Injectable, Logger } from '@nestjs/common';
import { CalendarType } from '@prisma/client';
import { CalendarFallbackRule, LunarDateInfo } from './lunar-calendar';

export const EVENT_DOMAIN_EVENT_BUS = Symbol('EVENT_DOMAIN_EVENT_BUS');

/**
 * Tên loại đối tượng ghi vào AuditLog của phân hệ Sự kiện (tách riêng khỏi `genealogy.helpers.ts`
 * để tránh xung đột với các nhánh chỉnh sửa module Genealogy).
 */
export const EVENT_AUDIT_ENTITY_TYPE = 'EVENT' as const;

export const EVENT_MEMORIAL_GENERATED = 'events.memorial.generated' as const;
export const EVENT_MEMORIAL_UPDATED = 'events.memorial.updated' as const;
export const EVENT_CREATED = 'events.event.created' as const;
export const EVENT_UPDATED = 'events.event.updated' as const;
export const EVENT_CANCELLED = 'events.event.cancelled' as const;

export type ClanEventDomainEventType =
  | typeof EVENT_MEMORIAL_GENERATED
  | typeof EVENT_MEMORIAL_UPDATED
  | typeof EVENT_CREATED
  | typeof EVENT_UPDATED
  | typeof EVENT_CANCELLED;

export type EventScopeType = 'TOAN_HO' | 'TRONG_CHI';
export type EventKindType = 'LICH_GIO' | 'SU_KIEN_THUONG';

export interface ClanEventSnapshot {
  branchId: string | null;
  scope: EventScopeType;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  solarDate: string | null;
  recurringYearly: boolean;
  cancelled: boolean;
}

/**
 * Sự kiện nghiệp vụ phát ra SAU KHI giao dịch tạo/sửa/hủy sự kiện (B2-10)
 * hoặc sinh/cập nhật lịch giỗ tự động (B2-09) commit thành công.
 *
 * Dùng trực tiếp làm hợp đồng đầu vào cho:
 * - `B3-17`: tự động đăng / cập nhật bài viết sự kiện, lịch giỗ lên bảng tin gia tộc.
 * - `B1-12`: cập nhật hoặc hủy hàng đợi nhắc sự kiện (mốc T-7, T-1).
 */
export interface ClanEventDomainEvent {
  eventType: ClanEventDomainEventType;
  /** Khóa chống xử lý trùng (idempotency key) cho subscriber B3-17 / B1-12 */
  eventId: string;
  entityId: string;
  clanId: string;
  branchId: string | null;
  scope: EventScopeType;
  kind: EventKindType;
  title: string;
  description: string | null;
  location: string | null;
  calendar: CalendarType;
  originalDate: string;
  solarDate: string | null;
  lunarDate: LunarDateInfo | null;
  recurringYearly: boolean;
  sourceProfileId: string | null;
  cancelled: boolean;
  fallbackRule: CalendarFallbackRule | null;
  actorId: string | null;
  reason: string | null;
  occurredAt: string;
  /** `true` khi phát từ đồng bộ hàng loạt (`POST /events/memorials/sync`), giúp B3-17 không làm ngập bảng tin. */
  isBulkSync?: boolean;
  previous?: ClanEventSnapshot;
}

export type ClanEventListener = (event: ClanEventDomainEvent) => void | Promise<void>;

export interface EventDomainEventPublisher {
  publishEvent(event: ClanEventDomainEvent): void;
  onEvent(listener: ClanEventListener): () => void;
}

/**
 * In-process domain event bus cho phân hệ Events & Memorial Calendar (B2-09 / B2-10 -> B3-17 / B1-12).
 * - Chỉ phát SAU khi Prisma transaction đã commit thành công.
 * - Mọi ngoại lệ (sync/async) từ subscriber đều được bắt và ghi log cảnh báo để không ảnh hưởng
 *   nghiệp vụ quản lý sự kiện / sinh lịch giỗ chính.
 */
@Injectable()
export class EventDomainEventBus implements EventDomainEventPublisher {
  private readonly logger = new Logger(EventDomainEventBus.name);
  private readonly listeners = new Set<ClanEventListener>();

  onEvent(listener: ClanEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publishEvent(event: ClanEventDomainEvent): void {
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
