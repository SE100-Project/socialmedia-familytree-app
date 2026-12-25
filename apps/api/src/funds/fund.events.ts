import { Injectable, Logger } from '@nestjs/common';

export const FUND_DOMAIN_EVENT_BUS = Symbol('FUND_DOMAIN_EVENT_BUS');

export const CAMPAIGN_CREATED = 'funds.campaign.created' as const;
export const CAMPAIGN_UPDATED = 'funds.campaign.updated' as const;
export const CAMPAIGN_CLOSED = 'funds.campaign.closed' as const;
export const CONTRIBUTION_APPROVED = 'funds.contribution.approved' as const;
export const CONTRIBUTION_HONOR_CHANGED = 'funds.contribution.honor-changed' as const;

/** Hợp đồng đầu vào cho thẻ đợt huy động trên bảng tin (B3-17). */
export interface CampaignDomainEvent {
  eventType: typeof CAMPAIGN_CREATED | typeof CAMPAIGN_UPDATED | typeof CAMPAIGN_CLOSED;
  /** Khóa chống xử lý trùng cho subscriber. */
  eventId: string;
  /** Mã đợt huy động: mỗi đợt một thẻ. */
  entityId: string;
  clanId: string;
  /** `null` = quỹ toàn họ. Bài đăng không được rộng hơn phạm vi này. */
  branchId: string | null;
  fundId: string;
  fundName: string;
  name: string;
  purpose: string | null;
  targetAmount: number | null;
  startDate: string | null;
  endDate: string | null;
  closedAt: string | null;
  actorId: string;
  occurredAt: string;
}

/**
 * Đóng góp đã được xác nhận: cập nhật tiến độ thẻ đợt và ghi nhận người đóng góp (FR-36).
 * `honor-changed` phát khi người đóng góp đổi ý sau đó; `false` thì phải gỡ tên đã hiện.
 * Hai sự kiện của cùng `entityId` lấy theo `occurredAt` mới nhất.
 */
export interface ContributionDomainEvent {
  eventType: typeof CONTRIBUTION_APPROVED | typeof CONTRIBUTION_HONOR_CHANGED;
  eventId: string;
  /** Mã yêu cầu đóng góp. */
  entityId: string;
  campaignId: string;
  fundId: string;
  clanId: string;
  branchId: string | null;
  contributorAccountId: string;
  /** `false`: tuyệt đối không hiện tên người đóng góp. */
  honorConsent: boolean;
  actorId: string;
  occurredAt: string;
}

export type FundDomainEvent = CampaignDomainEvent | ContributionDomainEvent;
export type FundEventListener = (event: FundDomainEvent) => void | Promise<void>;

/**
 * Domain event bus trong tiến trình cho phân hệ quỹ, cùng cách làm với `EventDomainEventBus`:
 * chỉ phát sau khi transaction đã commit; lỗi của subscriber không ảnh hưởng nghiệp vụ quỹ.
 */
@Injectable()
export class FundDomainEventBus {
  private readonly logger = new Logger(FundDomainEventBus.name);
  private readonly listeners = new Set<FundEventListener>();

  onEvent(listener: FundEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publishEvent(event: FundDomainEvent): void {
    for (const listener of Array.from(this.listeners)) {
      void (async () => listener(event))().catch((err: unknown) => {
        this.logger.warn(
          `Lỗi khi xử lý sự kiện ${event.eventType} [${event.eventId}]: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      });
    }
  }
}
