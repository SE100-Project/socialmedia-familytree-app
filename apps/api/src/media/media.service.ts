import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  ContentStatus,
  MediaAsset,
  MediaKind,
  MediaStatus,
  MemberStatus,
  Prisma,
  RoleType,
  VisibilityScope,
} from '@prisma/client';
import sharp, { type Metadata } from 'sharp';
import { AuthUser } from '../auth/auth.guard';
import { PolicyService } from '../auth/policy.service';
import {
  canViewerSeeScope,
  DEFAULT_PRIVACY_SCOPES,
  isProfileOwner,
} from '../genealogy/profile-privacy.mapper';
import { acquireTxAdvisoryLock } from '../genealogy/genealogy.helpers';
import { ClanHeadContributionProxy, ContributionScopeRef } from '../funds/clan-head-contribution';
import { PrismaService } from '../prisma/prisma.service';
import {
  ALLOWED_DOCUMENT_MIMES,
  ALLOWED_IMAGE_MIMES,
  ALLOWED_VOUCHER_DOCUMENT_MIMES,
  CompleteUploadDto,
  MAX_CHAT_DOCUMENT_BYTES,
  MAX_DOCUMENT_BYTES,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MediaPurpose,
  PresignUploadDto,
} from './dto';
import { pendingProfileRequestMediaWhere } from './media-lock';
import { purgeMediaObjects, UPLOAD_URL_TTL_SECONDS } from './media-purge';
import { StorageClient } from './storage.client';

const VOUCHER_FUND_SELECT = { clanId: true, branchId: true } as const;
type VoucherFund = { clanId: string; branchId: string | null };

const DOWNLOAD_URL_TTL_SECONDS = 1800; // 30 phút

/**
 * Hạn mức tệp đã xin tải lên nhưng chưa hoàn tất của một tài khoản trong 24 giờ (sau đó lượt dọn xóa).
 * Đủ rộng để mạng yếu thử lại nhiều lần, nhưng không cho đổ rác vô hạn vào kho lưu trữ.
 */
export const PENDING_UPLOAD_WINDOW_HOURS = 24;
export const MAX_PENDING_UPLOADS = 100;
export const MAX_PENDING_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

/** Ảnh nén nhẹ vẫn có thể bung ra rất lớn trong bộ nhớ, nên giới hạn theo số điểm ảnh. */
export const MAX_IMAGE_PIXELS = 40_000_000;
/** `error`: từ chối ảnh hỏng hoặc bị cắt cụt, nhưng bỏ qua các cảnh báo nhỏ hay gặp ở ảnh điện thoại. */
const SHARP_INPUT_OPTIONS = { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'error' } as const;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'application/zip': 'zip',
};

const ZIP_BASED_DOCUMENT_MIMES = new Set<string>([
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
]);

const MAX_BYTES: Record<MediaKind, number> = {
  [MediaKind.IMAGE]: MAX_IMAGE_BYTES,
  [MediaKind.VIDEO]: MAX_VIDEO_BYTES,
  [MediaKind.DOCUMENT]: MAX_CHAT_DOCUMENT_BYTES,
};

const KIND_LABELS: Record<MediaKind, string> = {
  [MediaKind.IMAGE]: 'ảnh',
  [MediaKind.VIDEO]: 'video',
  [MediaKind.DOCUMENT]: 'tệp tài liệu',
};

export function trimTrailingIncompleteUtf8(buf: Buffer): Buffer {
  let i = buf.length - 1;
  let continuations = 0;
  while (i >= 0 && continuations < 3 && (buf[i] & 0xc0) === 0x80) {
    continuations += 1;
    i -= 1;
  }
  if (i < 0) return buf;
  const lead = buf[i];
  const expectedLen =
    lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
  const actualLen = buf.length - i;
  return actualLen < expectedLen ? buf.subarray(0, i) : buf;
}

export function buildAttachmentContentDisposition(fileName: string): string {
  const safeName = fileName.replace(/[\r\n"\\;]/g, '_').trim() || 'download';
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_') || 'download';
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(safeName)}`;
}

export interface MediaAssetUrls {
  url: string;
  thumbnailUrl: string | null;
  expiresInSeconds: number;
}

export interface MediaAssetView {
  id: string;
  clanId: string | null;
  uploaderId: string;
  kind: MediaKind;
  status: MediaStatus;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  createdAt: Date;
  url: string;
  thumbnailUrl: string | null;
  expiresInSeconds: number;
}

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageClient,
    @Optional() private readonly policy?: PolicyService,
  ) {}

  async presignUpload(user: AuthUser, dto: PresignUploadDto) {
    const isImage = (ALLOWED_IMAGE_MIMES as readonly string[]).includes(dto.mimeType);
    const isDocument = (ALLOWED_DOCUMENT_MIMES as readonly string[]).includes(dto.mimeType);
    const kind: MediaKind = isImage
      ? MediaKind.IMAGE
      : isDocument
        ? MediaKind.DOCUMENT
        : MediaKind.VIDEO;
    const purpose: MediaPurpose = dto.purpose ?? 'POST_MEDIA';

    if (!isImage && (purpose === 'AVATAR' || purpose === 'PORTRAIT')) {
      throw new BadRequestException(
        'Ảnh đại diện và ảnh chân dung chỉ chấp nhận định dạng ảnh (JPEG, PNG, WebP)',
      );
    }

    if (kind === MediaKind.DOCUMENT) {
      if (purpose === 'VOUCHER') {
        if (!(ALLOWED_VOUCHER_DOCUMENT_MIMES as readonly string[]).includes(dto.mimeType)) {
          throw new BadRequestException('Chứng từ chỉ chấp nhận ảnh (JPEG, PNG, WebP) hoặc PDF');
        }
      } else if (purpose !== 'CHAT_ATTACHMENT') {
        throw new BadRequestException(
          'Tệp tài liệu chỉ được dùng làm chứng từ (PDF) hoặc tệp đính kèm chat',
        );
      }
    }
    if (kind === MediaKind.VIDEO && purpose === 'VOUCHER') {
      throw new BadRequestException('Chứng từ chỉ chấp nhận ảnh (JPEG, PNG, WebP) hoặc PDF');
    }

    const maxBytes =
      kind === MediaKind.DOCUMENT && purpose === 'VOUCHER'
        ? MAX_DOCUMENT_BYTES
        : MAX_BYTES[kind];
    if (dto.sizeBytes > maxBytes) {
      const maxMb = Math.round(maxBytes / (1024 * 1024));
      throw new BadRequestException(
        `Dung lượng tệp vượt quá giới hạn tối đa ${maxMb}MB cho ${KIND_LABELS[kind]}`,
      );
    }

    const ext = MIME_TO_EXT[dto.mimeType];
    if (!ext) {
      throw new BadRequestException('Định dạng tệp không được hỗ trợ');
    }

    const id = randomUUID();
    const ym = new Date().toISOString().slice(0, 7);
    const scopeFolder = user.clanId ? `clans/${user.clanId}` : `personal/${user.id}`;
    const storageKey = `${scopeFolder}/${ym}/${id}.${ext}`;

    const { asset, uploadUrl } = await this.prisma.$transaction(async (tx) => {
      // Khóa theo tài khoản để nhiều yêu cầu gửi cùng lúc không cùng lọt qua hạn mức
      await acquireTxAdvisoryLock(tx, 'media_upload_quota', user.id);
      await this.assertPendingUploadQuota(tx, user.id, dto.sizeBytes);
      // Ký cục bộ (không gọi mạng) sau khi qua hạn mức để tránh ký thừa khi trả 429
      const signedUrl = await this.storage.presignPutObject({
        key: storageKey,
        contentType: dto.mimeType,
        contentLength: dto.sizeBytes,
        expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      });
      const created = await tx.mediaAsset.create({
        data: {
          id,
          clanId: user.clanId ?? null,
          uploaderId: user.id,
          kind,
          status: MediaStatus.PENDING,
          storageKey,
          fileName: dto.fileName,
          mimeType: dto.mimeType,
          sizeBytes: dto.sizeBytes,
        },
      });
      return { asset: created, uploadUrl: signedUrl };
    });

    return {
      mediaId: asset.id,
      kind: asset.kind,
      storageKey: asset.storageKey,
      uploadUrl,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
      maxBytes,
    };
  }

  private async assertPendingUploadQuota(
    tx: Prisma.TransactionClient,
    uploaderId: string,
    sizeBytes: number,
  ): Promise<void> {
    const since = new Date(Date.now() - PENDING_UPLOAD_WINDOW_HOURS * 60 * 60 * 1000);
    const pending = await tx.mediaAsset.aggregate({
      where: { uploaderId, status: MediaStatus.PENDING, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { sizeBytes: true },
    });
    if (
      pending._count._all >= MAX_PENDING_UPLOADS ||
      (pending._sum.sizeBytes ?? 0) + sizeBytes > MAX_PENDING_UPLOAD_BYTES
    ) {
      throw new HttpException(
        'Bạn có quá nhiều tệp đang tải lên dở dang. Vui lòng thử lại sau.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async completeUpload(
    user: AuthUser,
    mediaId: string,
    dto: CompleteUploadDto = {},
  ): Promise<MediaAssetView> {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id: mediaId } });
    if (!asset || asset.status === MediaStatus.DELETED) {
      throw new NotFoundException('Không tìm thấy tệp media');
    }
    if (asset.uploaderId !== user.id) {
      throw new ForbiddenException('Bạn không có quyền xác nhận tệp media này');
    }

    if (asset.status === MediaStatus.READY) {
      return this.toMediaAssetView(asset);
    }

    const head = await this.storage.headObject(asset.storageKey);
    if (!head) {
      throw new BadRequestException(
        'Chưa nhận được tệp tải lên trên kho lưu trữ. Vui lòng thử tải lại.',
      );
    }

    const actualSize = head.contentLength ?? asset.sizeBytes;
    const purposeMaxBytes =
      asset.kind === MediaKind.DOCUMENT && dto.purpose === 'VOUCHER'
        ? MAX_DOCUMENT_BYTES
        : MAX_BYTES[asset.kind];
    // Với DOCUMENT, không bao giờ chấp nhận tệp thực tế lớn hơn Content-Length đã ký ở bước presignUpload
    // (chống bypass giới hạn 10MB của VOUCHER bằng cách đổi/bỏ dto.purpose ở bước complete)
    const maxBytes =
      asset.kind === MediaKind.DOCUMENT
        ? Math.min(purposeMaxBytes, asset.sizeBytes)
        : MAX_BYTES[asset.kind];
    if (actualSize <= 0 || actualSize > maxBytes) {
      return this.rejectUpload(
        asset,
        'Dung lượng tệp thực tế không hợp lệ hoặc vượt quá giới hạn',
      );
    }

    let width = dto.width ?? null;
    let height = dto.height ?? null;
    let thumbnailKey: string | null = null;

    if (asset.kind === MediaKind.IMAGE) {
      const processed = await this.verifyAndGenerateImageThumbnail(
        asset,
        dto.purpose ?? 'POST_MEDIA',
      );
      width = processed.width ?? width;
      height = processed.height ?? height;
      thumbnailKey = processed.thumbnailKey;
    } else if (asset.kind === MediaKind.VIDEO) {
      await this.verifyVideoSignature(asset, actualSize);
    } else {
      await this.verifyDocumentSignature(asset, actualSize);
    }

    let updated: MediaAsset;
    try {
      updated = await this.prisma.mediaAsset.update({
        // Chỉ nhận dòng còn PENDING: tệp có thể vừa bị xóa trong lúc đang kiểm tra nội dung
        where: { id: asset.id, status: MediaStatus.PENDING },
        data: {
          status: MediaStatus.READY,
          sizeBytes: actualSize,
          width,
          height,
          durationSec: asset.kind === MediaKind.VIDEO ? (dto.durationSec ?? null) : null,
          thumbnailKey,
        },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2025') throw err;
      const current = await this.prisma.mediaAsset.findUnique({ where: { id: asset.id } });
      // Hai yêu cầu xác nhận cùng lúc: yêu cầu kia đã xong thì trả kết quả của nó
      if (current?.status === MediaStatus.READY) return this.toMediaAssetView(current);
      if (thumbnailKey) await this.storage.deleteObject(thumbnailKey);
      throw new NotFoundException('Không tìm thấy tệp media');
    }

    return this.toMediaAssetView(updated);
  }

  /**
   * Tệp sai nội dung: chuyển DELETED trước rồi mới xóa khỏi kho, để dòng không nằm lại PENDING
   * và lượt dọn còn biết mà xóa lại nếu kho đang lỗi.
   */
  private async rejectUpload(asset: MediaAsset, message: string): Promise<never> {
    const { count } = await this.prisma.mediaAsset.updateMany({
      where: { id: asset.id, status: MediaStatus.PENDING },
      data: { status: MediaStatus.DELETED },
    });
    if (count > 0) await purgeMediaObjects(this.prisma, this.storage, asset);
    throw new BadRequestException(message);
  }

  /**
   * Biên lai đóng góp chứa thông tin tài khoản cá nhân nên chỉ người quản lý quỹ xem được,
   * và Trưởng chi xử lý thay yêu cầu của Trưởng họ (ADR-0008).
   * Chứng từ khoản chi mở cho mọi thành viên xem được quỹ. Tệp dùng cho cả hai theo quy tắc chặt hơn.
   */
  private async canViewVouchers(
    user: AuthUser,
    vouchers: Array<{
      contributionRequest: ContributionScopeRef | null;
      fundTransaction: { fund: VoucherFund } | null;
    }>,
  ): Promise<boolean> {
    const policy = this.policy ?? new PolicyService();
    const canManage = (fund: VoucherFund) =>
      policy.canManageFund(user, fund.clanId, fund.branchId);
    const requests = vouchers.flatMap((v) => v.contributionRequest ?? []);
    if (requests.length > 0) {
      for (const request of requests) {
        const { fund } = request.campaign;
        if (canManage(fund)) continue;
        const proxy = await ClanHeadContributionProxy.load(this.prisma, user, fund.clanId);
        if (!proxy.canView(request)) return false;
      }
      return true;
    }

    const funds = vouchers.flatMap((v) => v.fundTransaction?.fund ?? []);
    if (funds.some(canManage)) return true;
    const link = user.profileLinks.find((l) => funds.some((fund) => fund.clanId === l.clanId));
    if (link) {
      const inClan = funds.filter((fund) => fund.clanId === link.clanId);
      if (inClan.some((fund) => fund.branchId === null)) return true;
      const profile = await this.prisma.memberProfile.findFirst({
        where: { id: link.profileId, clanId: link.clanId },
        select: { branchId: true },
      });
      return Boolean(profile?.branchId) && inClan.some((f) => f.branchId === profile!.branchId);
    }
    if (!user.profileId) return false;
    const fundClanIds = Array.from(new Set(funds.map((fund) => fund.clanId)));
    const fallbackProfile = await this.prisma.memberProfile.findFirst({
      where: { id: user.profileId, clanId: { in: fundClanIds } },
      select: { clanId: true, branchId: true },
    });
    if (!fallbackProfile) return false;
    const inClan = funds.filter((fund) => fund.clanId === fallbackProfile.clanId);
    if (inClan.some((fund) => fund.branchId === null)) return true;
    return (
      Boolean(fallbackProfile.branchId) &&
      inClan.some((f) => f.branchId === fallbackProfile.branchId)
    );
  }

  async getSignedDownloadUrl(
    user: AuthUser,
    mediaId: string,
    variant: 'original' | 'thumb' = 'original',
  ): Promise<{ url: string; expiresInSeconds: number; mimeType: string }> {
    const asset = await this.prisma.mediaAsset.findUnique({
      where: { id: mediaId },
      include: {
        profilePortrait: {
          select: {
            id: true,
            clanId: true,
            branchId: true,
            accountId: true,
            status: true,
            privacy: { select: { avatarScope: true } },
          },
        },
        accountAvatar: {
          select: {
            id: true,
            profile: { select: { status: true } },
          },
        },
        financialVouchers: {
          select: {
            contributionRequest: {
              select: {
                requesterId: true,
                status: true,
                decision: { select: { approverId: true } },
                campaign: { select: { fund: { select: VOUCHER_FUND_SELECT } } },
              },
            },
            fundTransaction: { select: { fund: { select: VOUCHER_FUND_SELECT } } },
          },
        },
        attachments: {
          where: { postId: { not: null } },
          select: {
            post: {
              select: {
                id: true,
                clanId: true,
                branchId: true,
                status: true,
              },
            },
          },
        },
        messageAttachments: {
          select: {
            message: {
              select: {
                conversationId: true,
                recalledAt: true,
                deletedByModAt: true,
              },
            },
          },
        },
        conversationAvatar: {
          select: { id: true },
        },
      },
    });

    if (!asset || asset.status !== MediaStatus.READY) {
      throw new NotFoundException('Không tìm thấy tệp media');
    }

    const vouchers = asset.financialVouchers ?? [];
    const messageAttachments = asset.messageAttachments ?? [];
    const conversationAvatar = asset.conversationAvatar ?? null;
    const hasChatReference = messageAttachments.length > 0 || Boolean(conversationAvatar);

    if (vouchers.length > 0) {
      if (asset.uploaderId !== user.id && !(await this.canViewVouchers(user, vouchers))) {
        throw new ForbiddenException('Bạn không có quyền xem chứng từ này');
      }
    } else if (hasChatReference) {
      await this.assertCanAccessChatMedia(user, asset, messageAttachments, conversationAvatar);
    } else if (asset.kind === MediaKind.DOCUMENT) {
      // Tệp tài liệu khi chưa gắn vào chứng từ hoặc tin nhắn thì chỉ người tải lên được xem
      if (asset.uploaderId !== user.id) {
        throw new ForbiddenException('Bạn không có quyền xem tệp tài liệu này');
      }
    } else if (asset.clanId) {
      // Kiểm soát phạm vi truy cập theo dòng họ (nội bộ gia tộc, không công khai).
      // Một tài khoản có thể có hồ sơ ở nhiều họ, `user.clanId` chỉ là họ chính.
      const isInClan =
        user.clanId === asset.clanId ||
        Boolean(user.profileLinks?.some((l) => l.clanId === asset.clanId));
      if (!isInClan && asset.uploaderId !== user.id) {
        throw new ForbiddenException('Bạn không có quyền truy cập tệp thuộc dòng họ khác');
      }
    } else if (asset.uploaderId !== user.id) {
      throw new ForbiddenException('Bạn không có quyền truy cập tệp cá nhân này');
    }

    // BR-13: Hồ sơ đã xóa mềm (REMOVED) không bao giờ trả URL ảnh
    if (
      asset.profilePortrait?.status === MemberStatus.REMOVED ||
      asset.accountAvatar?.profile?.status === MemberStatus.REMOVED
    ) {
      throw new NotFoundException('Không tìm thấy tệp media');
    }

    // UC-18 / UC-41: Kiểm soát quyền xem ảnh chân dung theo PrivacySetting.avatarScope
    if (asset.profilePortrait) {
      const portrait = asset.profilePortrait;
      const hasPrivacyOwner = portrait.accountId !== null || portrait.privacy != null;
      if (hasPrivacyOwner) {
        const policy = this.policy ?? new PolicyService();
        const isOwner = isProfileOwner(portrait, user);
        const isClanHead = policy.isClanHead(user, portrait.clanId);
        const avatarScope = portrait.privacy?.avatarScope ?? DEFAULT_PRIVACY_SCOPES.avatarScope;
        if (!isOwner && !isClanHead && avatarScope !== VisibilityScope.CLAN) {
          let viewerBranchId: string | null = null;
          if (avatarScope === VisibilityScope.BRANCH) {
            const viewerProfile = await this.prisma.memberProfile.findFirst({
              where: {
                clanId: portrait.clanId,
                OR: [
                  { accountId: user.id },
                  { accountProfileLink: { is: { accountId: user.id } } },
                ],
              },
              select: { branchId: true },
            });
            viewerBranchId = viewerProfile?.branchId ?? null;
          }
          const check = canViewerSeeScope(avatarScope, portrait.branchId, false, {
            user,
            clanId: portrait.clanId,
            viewerBranchId,
            policy,
          });
          if (!check.allowed) {
            throw new ForbiddenException(
              check.deniedMessage ?? 'Ảnh chân dung đang được giới hạn theo cài đặt riêng tư',
            );
          }
        }
      }
    }

    // B3-13: Kiểm soát quyền truy cập ảnh gắn với bài viết (chặn ngoài phạm vi chi và bài đã ẩn/xóa)
    const attachedPosts = (asset.attachments ?? [])
      .map((att) => att.post)
      .filter(
        (
          p,
        ): p is {
          id: string;
          clanId: string;
          branchId: string | null;
          status: ContentStatus;
        } => Boolean(p),
      );

    if (attachedPosts.length > 0) {
      await this.assertCanAccessAttachedPosts(user, attachedPosts);
    }

    const useThumb = variant === 'thumb' && Boolean(asset.thumbnailKey);
    const key = useThumb ? asset.thumbnailKey! : asset.storageKey;
    const responseContentDisposition =
      asset.kind === MediaKind.DOCUMENT && !useThumb
        ? buildAttachmentContentDisposition(asset.fileName)
        : undefined;
    const url = await this.storage.presignGetObject({
      key,
      expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
      responseContentDisposition,
    });

    return {
      url,
      expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
      mimeType: useThumb ? 'image/webp' : asset.mimeType,
    };
  }

  private async assertCanAccessChatMedia(
    user: AuthUser,
    asset: { uploaderId: string },
    messageAttachments: Array<{
      message: {
        conversationId: string;
        recalledAt: Date | null;
        deletedByModAt: Date | null;
      };
    }>,
    conversationAvatar: { id: string } | null,
  ): Promise<void> {
    const visibleConversationIds = new Set<string>();
    if (conversationAvatar) {
      visibleConversationIds.add(conversationAvatar.id);
    }
    for (const att of messageAttachments) {
      if (att.message.recalledAt === null && att.message.deletedByModAt === null) {
        visibleConversationIds.add(att.message.conversationId);
      }
    }
    if (visibleConversationIds.size === 0) {
      throw new NotFoundException('Không tìm thấy tệp media');
    }
    if (asset.uploaderId === user.id) {
      return;
    }
    const membership = await this.prisma.conversationMember.findFirst({
      where: {
        conversationId: { in: Array.from(visibleConversationIds) },
        accountId: user.id,
        leftAt: null,
        conversation: { archivedAt: null },
      },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException('Bạn không có quyền truy cập tệp trong hội thoại này');
    }
  }

  private async assertCanAccessAttachedPosts(
    user: AuthUser,
    posts: Array<{ id: string; clanId: string; branchId: string | null; status: ContentStatus }>,
  ): Promise<void> {
    let viewerBranchId: string | null | undefined;

    // Kiểm tra quyền thành viên + phạm vi (clan/branch) TRƯỚC khi kiểm tra trạng thái bài
    // để chặn TECH_SUPPORT / tài khoản chưa liên kết hồ sơ và không rò rỉ trạng thái bài chi khác
    for (const post of posts) {
      const hasLinkedProfileInClan =
        Boolean(user.profileLinks?.some((l) => l.clanId === post.clanId)) ||
        (Boolean(user.profileId) && user.clanId === post.clanId);
      if (!hasLinkedProfileInClan) {
        throw new ForbiddenException(
          'Tài khoản chưa được liên kết với hồ sơ thành viên trong dòng họ để truy cập ảnh bài viết này',
        );
      }
      if (post.branchId) {
        const isClanHead = user.roles.some(
          (r) => r.type === RoleType.CLAN_HEAD && r.clanId === post.clanId,
        );
        const isBranchHead = user.roles.some(
          (r) =>
            r.type === RoleType.BRANCH_HEAD &&
            r.clanId === post.clanId &&
            r.branchId === post.branchId,
        );
        if (!isClanHead && !isBranchHead) {
          if (viewerBranchId === undefined) {
            const profileId =
              user.profileLinks?.find((l) => l.clanId === post.clanId)?.profileId ??
              user.profileId ??
              null;
            const profile = profileId
              ? await this.prisma.memberProfile.findUnique({
                  where: { id: profileId },
                  select: { branchId: true },
                })
              : null;
            viewerBranchId = profile?.branchId ?? null;
          }
          if (viewerBranchId !== post.branchId) {
            throw new ForbiddenException('Bạn không có quyền truy cập ảnh thuộc phạm vi chi khác');
          }
        }
      }
    }

    // Chặn truy cập ảnh gắn với bài viết đã ẩn (HIDDEN / DA_AN) hoặc đã xóa (DELETED / DA_XOA)
    if (posts.some((post) => post.status !== ContentStatus.PUBLISHED)) {
      throw new NotFoundException('Không tìm thấy tệp media');
    }
  }

  async deleteMedia(user: AuthUser, mediaId: string): Promise<{ success: true; message: string }> {
    const deletedAsset = await this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          uploaderId: string;
          status: MediaStatus;
          storageKey: string;
          thumbnailKey: string | null;
          createdAt: Date;
        }>
      >`
        SELECT "id", "uploaderId", "status", "storageKey", "thumbnailKey", "createdAt"
        FROM "MediaAsset"
        WHERE "id" = ${mediaId}
        FOR UPDATE
      `;
      const asset = lockedRows[0];
      if (!asset || asset.status === MediaStatus.DELETED) {
        throw new NotFoundException('Không tìm thấy tệp media');
      }
      if (asset.uploaderId !== user.id) {
        throw new ForbiddenException('Bạn chỉ có thể xóa tệp do chính mình tải lên');
      }

      const usageInfo = await tx.mediaAsset.findUnique({
        where: { id: asset.id },
        select: {
          accountAvatar: { select: { id: true } },
          profilePortrait: { select: { id: true } },
          conversationAvatar: { select: { id: true } },
          _count: {
            select: {
              attachments: true,
              financialVouchers: true,
              messageAttachments: true,
            },
          },
        },
      });

      const pendingProfileRequestCount = await tx.profileUpdateRequest.count({
        where: pendingProfileRequestMediaWhere(asset.id),
      });

      const usages: string[] = [];
      if (usageInfo?.accountAvatar) {
        usages.push('ảnh đại diện');
      }
      if (usageInfo?.profilePortrait) {
        usages.push('ảnh chân dung');
      }
      if (usageInfo?.conversationAvatar) {
        usages.push('ảnh nhóm chat');
      }
      if ((usageInfo?._count?.attachments ?? 0) > 0) {
        usages.push('bài viết hoặc chứng từ');
      }
      if ((usageInfo?._count?.financialVouchers ?? 0) > 0) {
        usages.push('chứng từ tài chính');
      }
      if ((usageInfo?._count?.messageAttachments ?? 0) > 0) {
        usages.push('tin nhắn trò chuyện');
      }
      if (pendingProfileRequestCount > 0) {
        usages.push('yêu cầu cập nhật hồ sơ đang chờ duyệt');
      }
      if (usages.length > 0) {
        throw new ConflictException(
          `Không thể xóa tệp media đang được sử dụng (${usages.join(', ')}). Vui lòng gỡ tệp khỏi nơi sử dụng trước khi xóa.`,
        );
      }

      await tx.mediaAsset.update({
        where: { id: asset.id },
        data: { status: MediaStatus.DELETED },
      });

      return asset;
    });

    await purgeMediaObjects(this.prisma, this.storage, deletedAsset);

    return { success: true, message: 'Đã xóa tệp media' };
  }

  /**
   * Helper dùng chung cho các module khác (Auth, Tree, Genealogy, Feed)
   * để lấy Presigned GET URL ngắn hạn cho 1 MediaAsset đã READY.
   */
  async resolveSignedUrls(
    asset: Pick<MediaAsset, 'storageKey' | 'thumbnailKey' | 'status'> | null | undefined,
    options?: { asAttachment?: boolean; fileName?: string },
  ): Promise<MediaAssetUrls | null> {
    if (!asset || asset.status !== MediaStatus.READY) return null;
    const responseContentDisposition =
      options?.asAttachment && options?.fileName
        ? buildAttachmentContentDisposition(options.fileName)
        : undefined;
    const [url, thumbnailUrl] = await Promise.all([
      this.storage.presignGetObject({
        key: asset.storageKey,
        expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
        responseContentDisposition,
      }),
      asset.thumbnailKey
        ? this.storage.presignGetObject({
            key: asset.thumbnailKey,
            expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
          })
        : Promise.resolve(null),
    ]);
    return { url, thumbnailUrl, expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS };
  }

  /**
   * Chỉ ký đúng 1 key ưu tiên (thumbnail hoặc ảnh gốc) để giảm 50% chi phí ký S3
   * trên các API danh sách lớn như cây gia phả.
   */
  async resolvePreferredSignedUrl(
    asset: Pick<MediaAsset, 'storageKey' | 'thumbnailKey' | 'status'> | null | undefined,
    prefer: 'thumb' | 'original' = 'thumb',
  ): Promise<string | null> {
    if (!asset || asset.status !== MediaStatus.READY) return null;
    const key =
      prefer === 'thumb' ? (asset.thumbnailKey ?? asset.storageKey) : asset.storageKey;
    return this.storage.presignGetObject({
      key,
      expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
    });
  }

  private async toMediaAssetView(asset: MediaAsset): Promise<MediaAssetView> {
    const urls = await this.resolveSignedUrls(asset);
    return {
      id: asset.id,
      clanId: asset.clanId,
      uploaderId: asset.uploaderId,
      kind: asset.kind,
      status: asset.status,
      fileName: asset.fileName,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      width: asset.width,
      height: asset.height,
      durationSec: asset.durationSec,
      createdAt: asset.createdAt,
      url: urls?.url ?? '',
      thumbnailUrl: urls?.thumbnailUrl ?? null,
      expiresInSeconds: urls?.expiresInSeconds ?? DOWNLOAD_URL_TTL_SECONDS,
    };
  }

  private async verifyAndGenerateImageThumbnail(
    asset: MediaAsset,
    purpose: MediaPurpose,
  ): Promise<{ width: number | null; height: number | null; thumbnailKey: string | null }> {
    const { storageKey } = asset;
    const sourceBuffer = await this.storage.getObjectBuffer(storageKey);

    let meta: Metadata;
    try {
      // Chỉ đọc phần đầu tệp, chưa bung điểm ảnh, nên bỏ giới hạn để báo đúng lý do ở dưới
      meta = await sharp(sourceBuffer, { ...SHARP_INPUT_OPTIONS, limitInputPixels: false }).metadata();
    } catch {
      return this.rejectUpload(asset, 'Tệp tải lên không phải là ảnh hợp lệ');
    }

    if (!meta.format || !['jpeg', 'png', 'webp'].includes(meta.format)) {
      return this.rejectUpload(
        asset,
        'Nội dung tệp không đúng định dạng ảnh được hỗ trợ (JPEG, PNG, WebP)',
      );
    }

    if ((meta.width ?? 0) * (meta.height ?? 0) > MAX_IMAGE_PIXELS) {
      return this.rejectUpload(
        asset,
        `Ảnh có độ phân giải quá lớn (tối đa ${MAX_IMAGE_PIXELS / 1_000_000} triệu điểm ảnh). Vui lòng thu nhỏ ảnh rồi tải lại.`,
      );
    }

    let thumbBuffer: Buffer;
    try {
      const isSquare = purpose === 'AVATAR' || purpose === 'PORTRAIT';
      const image = sharp(sourceBuffer, SHARP_INPUT_OPTIONS).rotate();
      thumbBuffer = isSquare
        ? await image
            .resize(256, 256, { fit: 'cover', position: 'attention' })
            .webp({ quality: 82 })
            .toBuffer()
        : await image
            .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer();
    } catch (err) {
      this.logger.warn(`Không đọc được nội dung ảnh ${storageKey}: ${(err as Error).message}`);
      return this.rejectUpload(asset, 'Ảnh bị hỏng hoặc tải lên chưa đủ. Vui lòng tải lại ảnh khác.');
    }

    try {
      const thumbnailKey = storageKey.replace(/\.[^.]+$/, '.thumb.webp');
      await this.storage.putObjectBuffer(thumbnailKey, thumbBuffer, 'image/webp');

      return {
        width: meta.width ?? null,
        height: meta.height ?? null,
        thumbnailKey,
      };
    } catch (err) {
      this.logger.warn(
        `Không lưu được thumbnail của ${storageKey} (vẫn giữ ảnh gốc hợp lệ): ${(err as Error).message}`,
      );
      return {
        width: meta.width ?? null,
        height: meta.height ?? null,
        thumbnailKey: null,
      };
    }
  }

  private async verifyDocumentSignature(asset: MediaAsset, actualSize: number): Promise<void> {
    if (asset.mimeType === 'application/pdf') {
      const header =
        actualSize >= 5 ? await this.storage.getObjectRange(asset.storageKey, 0, 4) : Buffer.alloc(0);
      if (header.toString('latin1') !== '%PDF-') {
        await this.rejectUpload(asset, 'Nội dung tệp không đúng định dạng PDF');
      }
      return;
    }

    if (ZIP_BASED_DOCUMENT_MIMES.has(asset.mimeType)) {
      const header =
        actualSize >= 4 ? await this.storage.getObjectRange(asset.storageKey, 0, 3) : Buffer.alloc(0);
      const isZip =
        header.length >= 4 &&
        header[0] === 0x50 &&
        header[1] === 0x4b &&
        ((header[2] === 0x03 && header[3] === 0x04) || (header[2] === 0x05 && header[3] === 0x06));
      if (!isZip) {
        await this.rejectUpload(asset, 'Nội dung tệp không đúng định dạng tài liệu/nén được hỗ trợ');
      }
      return;
    }

    if (asset.mimeType === 'text/plain') {
      const endInclusive = Math.min(4095, actualSize - 1);
      const sample = await this.storage.getObjectRange(asset.storageKey, 0, endInclusive);
      if (sample.includes(0x00)) {
        await this.rejectUpload(asset, 'Nội dung tệp văn bản chứa dữ liệu nhị phân không hợp lệ');
      }
      // Khi cắt ở giữa ký tự UTF-8 đa byte tại byte 4096, bỏ qua tối đa 3 byte cuối dở dang
      const checkSlice =
        actualSize > 4096 ? trimTrailingIncompleteUtf8(sample) : sample;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(checkSlice);
      } catch {
        await this.rejectUpload(asset, 'Nội dung tệp văn bản phải là UTF-8 hợp lệ');
      }
      return;
    }

    await this.rejectUpload(asset, 'Định dạng tài liệu không được hỗ trợ');
  }

  private async verifyVideoSignature(asset: MediaAsset, actualSize: number): Promise<void> {
    const { storageKey, mimeType } = asset;
    const minBytes = mimeType === 'video/mp4' ? 8 : mimeType === 'video/webm' ? 4 : null;
    if (minBytes === null || actualSize < minBytes) {
      return this.rejectUpload(
        asset,
        'Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)',
      );
    }

    const endInclusive = Math.min(15, actualSize - 1);
    const header = await this.storage.getObjectRange(storageKey, 0, endInclusive);
    let isValid = false;

    if (mimeType === 'video/mp4') {
      isValid = header.length >= 8 && header.subarray(4, 8).toString('ascii') === 'ftyp';
    } else if (mimeType === 'video/webm') {
      isValid =
        header.length >= 4 &&
        header[0] === 0x1a &&
        header[1] === 0x45 &&
        header[2] === 0xdf &&
        header[3] === 0xa3;
    }

    if (!isValid) {
      await this.rejectUpload(
        asset,
        'Nội dung tệp không đúng định dạng video được hỗ trợ (MP4, WebM)',
      );
    }
  }
}
