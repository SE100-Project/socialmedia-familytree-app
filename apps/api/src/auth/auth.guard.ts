import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Gender, RoleType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccessTokenPayload, isCurrentSession } from './access-token';
import { TokenRevocationService } from './token-revocation.service';

export interface AuthUser {
  id: string;
  accountCode?: string;
  displayName?: string | null;
  phone?: string;
  email?: string | null;
  status?: string;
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
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    let payload: AccessTokenPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessTokenPayload>(token);
    } catch {
      throw new UnauthorizedException();
    }
    // Cùng khóa ký còn có token xác minh đăng ký (không có `sub`), không phải access token
    if (!payload.sub) throw new UnauthorizedException();
    // Chỉ tra bảng RevokedToken sau khi chữ ký và hạn JWT đã hợp lệ để tránh truy vấn DB với token rác
    if (this.tokenRevocation && (await this.tokenRevocation.isRevoked(token))) {
      throw new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại');
    }
    const acc = await this.prisma.account.findUnique({
      where: { id: payload.sub },
      // Chạy ở mọi request: chỉ lấy cột cần dùng, không kéo passwordHash hay googleSub vào bộ nhớ
      select: {
        id: true,
        accountCode: true,
        displayName: true,
        phone: true,
        email: true,
        status: true,
        gender: true,
        birthDate: true,
        sessionVersion: true,
        profile: { select: { id: true, clanId: true, fullName: true } },
        accountProfileLinks: { select: { clanId: true, profileId: true } },
        roles: {
          where: { OR: [{ validTo: null }, { validTo: { gt: new Date() } }] },
          select: { type: true, clanId: true, branchId: true },
        },
      },
    });
    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại');
    }
    if (!isCurrentSession(payload, acc)) {
      throw new UnauthorizedException('Phiên đăng nhập đã kết thúc, vui lòng đăng nhập lại');
    }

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
