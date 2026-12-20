import {
  CanActivate,
  ExecutionContext,
  forwardRef,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Gender, MemberStatus, RoleType } from '@prisma/client';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { TokenRevocationService } from './token-revocation.service';

export interface AuthUser {
  id: string;
  accountCode?: string;
  displayName?: string | null;
  phone?: string;
  email?: string | null;
  status?: string;
  avatarUrl?: string | null;
  portraitUrl?: string | null;
  /** Thông tin cá nhân tài khoản tự khai (displayName ở trên ưu tiên tên hồ sơ đã liên kết). */
  personalInfo?: {
    displayName: string | null;
    gender: Gender | null;
    birthDate: Date | null;
  };
  profileId: string | null;
  clanId?: string | null;
  profileLinks: { clanId: string; profileId: string }[];
  roles: { type: RoleType; clanId: string; branchId: string | null }[];
}

/**
 * Xác thực JWT, rồi LUÔN nạp lại tài khoản + vai trò từ DB (không tin vai trò trong token),
 * để khóa tài khoản / thu hồi quyền (FR-18) có hiệu lực ngay ở request kế tiếp (NFR-02).
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Optional() private readonly tokenRevocation?: TokenRevocationService,
    @Optional() @Inject(forwardRef(() => MediaService)) private readonly media?: MediaService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    if (this.tokenRevocation && (await this.tokenRevocation.isRevoked(token))) {
      throw new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại');
    }
    let sub: string;
    try {
      sub = (await this.jwt.verifyAsync<{ sub: string }>(token)).sub;
    } catch {
      throw new UnauthorizedException();
    }
    const acc = await this.prisma.account.findUnique({
      where: { id: sub },
      include: {
        avatarMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
        profile: {
          select: {
            id: true,
            clanId: true,
            fullName: true,
            status: true,
            portraitMedia: { select: { storageKey: true, thumbnailKey: true, status: true } },
          },
        },
        accountProfileLinks: { select: { clanId: true, profileId: true } },
        roles: { where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] } },
      },
    });
    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại');
    }

    const isRemoved = acc.profile?.status === MemberStatus.REMOVED;
    const [avatarUrls, portraitUrls] =
      this.media && !isRemoved
        ? await Promise.all([
            this.media.resolveSignedUrls(acc.avatarMedia),
            this.media.resolveSignedUrls(acc.profile?.portraitMedia),
          ])
        : [null, null];

    const primaryLink = acc.accountProfileLinks[0];
    const primaryProfileId = acc.profile?.id ?? primaryLink?.profileId ?? null;
    const primaryClanId = acc.profile?.clanId ?? primaryLink?.clanId ?? acc.roles[0]?.clanId ?? null;

    const user: AuthUser = {
      id: acc.id,
      accountCode: acc.accountCode,
      displayName: acc.profile?.fullName ?? acc.displayName ?? null,
      phone: acc.phone,
      email: acc.email,
      status: acc.status,
      avatarUrl: avatarUrls?.thumbnailUrl ?? avatarUrls?.url ?? null,
      portraitUrl: portraitUrls?.thumbnailUrl ?? portraitUrls?.url ?? null,
      personalInfo: {
        displayName: acc.displayName ?? null,
        gender: acc.gender ?? null,
        birthDate: acc.birthDate ?? null,
      },
      profileId: primaryProfileId,
      clanId: primaryClanId,
      profileLinks: acc.accountProfileLinks.map((l) => ({ clanId: l.clanId, profileId: l.profileId })),
      roles: acc.roles.map((r) => ({ type: r.type, clanId: r.clanId, branchId: r.branchId })),
    };
    req.user = user;
    return true;
  }
}
