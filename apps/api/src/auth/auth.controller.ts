import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import {
  ChangePasswordDto,
  ForgotPasswordRequestEmailDto,
  ForgotPasswordVerifyTotpDto,
  GoogleLoginDto,
  LoginDto,
  PersonalInfoDto,
  RegisterDto,
  ResetPasswordDto,
  SetupTotpDto,
  UpdateAvatarDto,
  VerifyRegisterOtpDto,
  VerifyTotpSetupDto,
} from './dto';
import { AuthUser, JwtAuthGuard } from './auth.guard';
import { CurrentUser } from './current-user.decorator';
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from './refresh-cookie';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('register')
  @ApiOperation({
    summary: 'UC-01. Đăng ký không qua mã xác minh (chỉ mở khi NODE_ENV là development hoặc test)',
  })
  @ApiResponse({ status: 201, description: 'Tạo tài khoản thành công, trả về id, accountCode, displayName, phone' })
  @ApiResponse({ status: 400, description: 'Số điện thoại hoặc dữ liệu đầu vào không hợp lệ' })
  @ApiResponse({ status: 403, description: 'Máy chủ thật: phải đăng ký qua mã xác minh' })
  @ApiResponse({ status: 409, description: 'Số điện thoại hoặc email đã được đăng ký' })
  @ApiResponse({ status: 429, description: 'Vượt quá giới hạn số lần đăng ký từ cùng một IP' })
  register(@Body() dto: RegisterDto, @Req() req?: Request) {
    return this.auth.register(dto, this.extractClientIp(req));
  }

  @Post('register/request-otp')
  @HttpCode(200)
  @ApiOperation({ summary: 'Bước 1 đăng ký: gửi mã xác minh 6 số tới email' })
  @ApiResponse({ status: 200, description: 'Trả về challengeToken và thông tin đích đã che' })
  @ApiResponse({ status: 400, description: 'Dữ liệu không hợp lệ hoặc thiếu email để nhận mã' })
  @ApiResponse({ status: 409, description: 'Số điện thoại hoặc email đã được đăng ký' })
  @ApiResponse({ status: 429, description: 'Vượt quá số lần gửi mã từ một IP hoặc tới một email' })
  @ApiResponse({ status: 503, description: 'Máy chủ chưa có kênh gửi mã hoặc gửi không thành công' })
  requestRegisterOtp(@Body() dto: RegisterDto, @Req() req?: Request) {
    return this.auth.requestRegisterOtp(dto, this.extractClientIp(req));
  }

  @Post('register/verify-otp')
  @ApiOperation({ summary: 'Bước 2 đăng ký: xác minh mã OTP 6 số và tạo tài khoản' })
  @ApiResponse({ status: 201, description: 'Xác minh thành công và tạo tài khoản mới' })
  @ApiResponse({ status: 400, description: 'Mã xác minh sai hoặc đã hết hạn' })
  verifyRegisterOtp(@Body() dto: VerifyRegisterOtpDto) {
    return this.auth.verifyRegisterOtp(dto);
  }

  @Post('login')
  @HttpCode(200)
  @ApiOperation({ summary: 'UC-02. Đăng nhập bằng số điện thoại hoặc email' })
  @ApiResponse({ status: 200, description: 'Đăng nhập thành công, trả về accessToken và thông tin cơ bản' })
  @ApiResponse({ status: 401, description: 'Sai thông tin đăng nhập hoặc tài khoản đã bị khóa' })
  @ApiResponse({ status: 429, description: 'Vượt quá giới hạn số lần nhập sai mật khẩu (5 lần / 15 phút)' })
  async login(
    @Body() dto: LoginDto,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.auth.login(dto, this.extractClientIp(req));
    if (res && result?.user?.id) {
      const session = await this.auth.issueRefreshSession(
        result.user.id,
        this.extractRefreshMeta(req),
      );
      setRefreshCookie(res, session.rawToken, session.ttlMs);
    }
    return result;
  }

  /**
   * NFR-02: Không đọc trực tiếp `X-Forwarded-For` (client tự giả được). `req.ip` chỉ lấy từ
   * `X-Forwarded-For` khi Express được cấu hình `trust proxy` (biến TRUST_PROXY), ngược lại là IP kết nối.
   */
  private extractClientIp(req?: Request): string | undefined {
    if (!req) return undefined;
    const raw = req.ip || req.socket?.remoteAddress;
    return raw ? raw.replace(/^::ffff:/, '').trim() : undefined;
  }

  private extractRefreshMeta(req?: Request): { ipAddress?: string; userAgent?: string } {
    const ipAddress = this.extractClientIp(req);
    const rawUa = req?.headers?.['user-agent'];
    const userAgent =
      typeof rawUa === 'string' && rawUa.trim() ? rawUa.trim().slice(0, 512) : undefined;
    return { ipAddress, userAgent };
  }

  @Post('refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Xoay vòng refresh token (cookie HttpOnly) để cấp accessToken mới' })
  @ApiResponse({ status: 200, description: 'Cấp accessToken và xoay vòng cookie refresh thành công' })
  @ApiResponse({ status: 401, description: 'Thiếu, hết hạn hoặc phát hiện dùng lại refresh token' })
  async refresh(@Req() req?: Request, @Res({ passthrough: true }) res?: Response) {
    const rawToken = readRefreshCookie(req);
    if (!rawToken) {
      clearRefreshCookie(res);
      throw new UnauthorizedException('Thiếu phiên làm mới');
    }
    try {
      const session = await this.auth.refreshSession(rawToken, this.extractRefreshMeta(req));
      setRefreshCookie(res, session.refreshToken, session.refreshTtlMs);
      return {
        accessToken: session.accessToken,
        user: session.user,
      };
    } catch (err) {
      clearRefreshCookie(res);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'UC-02 / FR-02. Đăng xuất và thu hồi phiên JWT hiện tại' })
  @ApiResponse({ status: 200, description: 'Đăng xuất thành công, token hiện tại không còn hiệu lực' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res?: Response) {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const rt = readRefreshCookie(req);
    const result = await this.auth.logout(token);
    if (rt) {
      await this.auth.revokeRefreshToken(rt).catch(() => undefined);
    }
    clearRefreshCookie(res);
    return result;
  }

  @Post('google')
  @HttpCode(200)
  @ApiOperation({ summary: 'CSDL v1.2 §6.2: Đăng nhập / Đăng ký qua Google Sign-In' })
  @ApiResponse({ status: 401, description: 'Token không hợp lệ, sai ứng dụng hoặc email chưa xác minh' })
  @ApiResponse({ status: 429, description: 'Quá nhiều lượt thất bại từ cùng một IP (20 lần / 15 phút)' })
  @ApiResponse({ status: 503, description: 'Máy chủ chưa đặt GOOGLE_CLIENT_ID hoặc không gọi được Google' })
  async googleLogin(
    @Body() dto: GoogleLoginDto,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.auth.googleLogin(dto, this.extractClientIp(req));
    if (res && 'user' in result && result.user?.id) {
      const session = await this.auth.issueRefreshSession(
        result.user.id,
        this.extractRefreshMeta(req),
      );
      setRefreshCookie(res, session.rawToken, session.ttlMs);
    }
    return result;
  }

  @Get('me')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Lấy thông tin tài khoản và vai trò đang đăng nhập (hợp đồng FE-1)' })
  async me(@CurrentUser() user: AuthUser) {
    const { avatarUrl, portraitUrl } = await this.auth.getAccountAvatarUrls(user.id);
    return {
      id: user.id,
      accountCode: user.accountCode,
      displayName: user.displayName ?? null,
      phone: user.phone,
      email: user.email,
      status: user.status,
      avatarUrl,
      portraitUrl,
      personalInfo: {
        displayName: user.personalInfo?.displayName ?? null,
        gender: user.personalInfo?.gender ?? null,
        birthDate: user.personalInfo?.birthDate
          ? user.personalInfo.birthDate.toISOString().slice(0, 10)
          : null,
      },
      profileId: user.profileId,
      clanId: user.clanId,
      profileLinks: user.profileLinks,
      roles: user.roles,
    };
  }

  @Patch('me/avatar')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Cập nhật hoặc gỡ ảnh đại diện tài khoản (độc lập với ảnh chân dung phả hệ)' })
  updateAvatar(@CurrentUser() user: AuthUser, @Body() dto: UpdateAvatarDto) {
    return this.auth.updateAvatar(user.id, dto);
  }

  @Patch('me/personal-info')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'UC-01: Cập nhật họ tên, giới tính, ngày sinh tự khai của tài khoản' })
  updatePersonalInfo(@CurrentUser() user: AuthUser, @Body() dto: PersonalInfoDto) {
    return this.auth.updatePersonalInfo(user.id, dto);
  }

  @Post('change-password')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'UC-03. Đổi mật khẩu chủ động khi đang đăng nhập' })
  @ApiResponse({
    status: 200,
    description: 'Mọi phiên khác bị đăng xuất; dùng accessToken trả về cho phiên hiện tại',
  })
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    const result = await this.auth.changePassword(user.id, dto);
    if (res && result.success) {
      const session = await this.auth.issueRefreshSession(user.id, this.extractRefreshMeta(req));
      setRefreshCookie(res, session.rawToken, session.ttlMs);
    }
    return result;
  }

  @Post('totp/setup')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'CSDL v1.2 §6.2: Khởi tạo mã bí mật Google Authenticator' })
  @ApiResponse({ status: 400, description: 'Thiếu hoặc sai mật khẩu hiện tại' })
  @ApiResponse({ status: 429, description: 'Nhập sai mật khẩu hiện tại quá 5 lần trong 15 phút' })
  setupTotp(@CurrentUser() user: AuthUser, @Body() dto: SetupTotpDto) {
    return this.auth.setupTotp(user.id, dto);
  }

  @Post('totp/verify-setup')
  @HttpCode(200)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'CSDL v1.2 §6.2: Xác thực mã 6 số để kích hoạt Google Authenticator' })
  verifyTotpSetup(@CurrentUser() user: AuthUser, @Body() dto: VerifyTotpSetupDto) {
    return this.auth.verifyTotpSetup(user.id, dto);
  }

  @Post('forgot-password/verify-totp')
  @HttpCode(200)
  @ApiOperation({ summary: 'UC-03. Quên mật khẩu: Xác thực mã TOTP từ Google Authenticator để lấy resetToken' })
  @ApiResponse({ status: 429, description: 'Thử sai quá số lần cho phép' })
  forgotPasswordVerifyTotp(@Body() dto: ForgotPasswordVerifyTotpDto, @Req() req?: Request) {
    return this.auth.forgotPasswordVerifyTotp(dto, this.extractClientIp(req));
  }

  @Post('forgot-password/request-email')
  @HttpCode(200)
  @ApiOperation({ summary: 'UC-03. Quên mật khẩu: gửi liên kết đặt lại mật khẩu dùng một lần qua email' })
  @ApiResponse({
    status: 200,
    description: 'Luôn trả cùng một nội dung, không cho biết tài khoản hay email có tồn tại hay không',
  })
  @ApiResponse({ status: 429, description: 'Yêu cầu quá nhiều lần' })
  @ApiResponse({ status: 503, description: 'Máy chủ chưa cấu hình gửi email' })
  forgotPasswordRequestEmail(@Body() dto: ForgotPasswordRequestEmailDto, @Req() req?: Request) {
    return this.auth.forgotPasswordRequestEmail(dto, this.extractClientIp(req));
  }

  @Post('reset-password')
  @HttpCode(200)
  @ApiOperation({ summary: 'UC-03. Đặt lại mật khẩu mới bằng resetToken' })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.auth.resetPassword(dto);
  }
}
