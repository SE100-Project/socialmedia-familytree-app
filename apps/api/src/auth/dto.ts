import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { Gender } from '@prisma/client';
import {
  IsDateString,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trimString = () =>
  Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

const emptyToUndefined = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  });

/** Thông tin cá nhân người dùng tự khai (UC-01) — dùng chung cho đăng ký và cập nhật. */
export class PersonalInfoDto {
  @ApiProperty({ description: 'Họ và tên đầy đủ', example: 'Nguyễn Thảo Vy' })
  @trimString()
  @IsString({ message: 'Họ và tên phải là chuỗi ký tự' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  @MinLength(2, { message: 'Họ và tên phải có ít nhất 2 ký tự' })
  @MaxLength(120, { message: 'Họ và tên không vượt quá 120 ký tự' })
  fullName: string;

  @ApiProperty({ enum: Gender, description: 'Giới tính', example: Gender.FEMALE })
  @IsEnum(Gender, { message: 'Giới tính không hợp lệ (MALE, FEMALE, OTHER)' })
  gender: Gender;

  @ApiPropertyOptional({ description: 'Ngày sinh (YYYY-MM-DD)', example: '1998-05-20' })
  @emptyToUndefined()
  @IsOptional()
  @IsDateString({ strict: true }, { message: 'Ngày sinh phải có định dạng YYYY-MM-DD' })
  birthDate?: string;
}

export class RegisterDto extends PersonalInfoDto {
  @ApiProperty({
    description: 'Số điện thoại Việt Nam (bắt buộc theo FR-01, hỗ trợ 0xxx hoặc +84xxx)',
    example: '0901234567',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập số điện thoại' })
  @MaxLength(20, { message: 'Số điện thoại quá dài' })
  phone: string;

  @ApiPropertyOptional({
    description: 'Email cá nhân (tùy chọn theo FR-01)',
    example: 'thanhvien@giapha.vn',
  })
  @emptyToUndefined()
  @IsOptional()
  @IsEmail({}, { message: 'Email không đúng định dạng' })
  @MaxLength(254, { message: 'Email quá dài' })
  email?: string;

  @ApiProperty({
    description: 'Mật khẩu tài khoản (tối thiểu 8 ký tự)',
    example: 'MatKhau@123',
    minLength: 8,
  })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải từ 8 ký tự trở lên' })
  @MaxLength(128, { message: 'Mật khẩu không được vượt quá 128 ký tự' })
  password: string;
}

export class LoginDto {
  @ApiPropertyOptional({
    description: 'Số điện thoại hoặc Email đăng nhập (UC-02 / CSDL v1.2 §6.2)',
    example: '0901000001',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(254)
  identifier?: string;

  @ApiPropertyOptional({
    description: 'Số điện thoại (tương thích ngược)',
    example: '0901000001',
  })
  @trimString()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiProperty({
    description: 'Mật khẩu đăng nhập',
    example: 'Dev@123456',
  })
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu' })
  @MaxLength(128)
  password: string;
}

export class ChangePasswordDto {
  @ApiProperty({ description: 'Mật khẩu hiện tại', example: 'OldPass@123' })
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu hiện tại' })
  @MaxLength(128)
  oldPassword: string;

  @ApiProperty({
    description: 'Mật khẩu mới (tối thiểu 8 ký tự)',
    example: 'NewPass@456',
    minLength: 8,
  })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải từ 8 ký tự trở lên' })
  @MaxLength(128, { message: 'Mật khẩu không được vượt quá 128 ký tự' })
  newPassword: string;
}

export class VerifyTotpSetupDto {
  @ApiProperty({
    description: 'Mã OTP 6 chữ số từ Google Authenticator',
    example: '123456',
  })
  @trimString()
  @IsString()
  @Matches(/^[0-9]{6}$/, { message: 'Mã xác thực phải gồm đúng 6 chữ số' })
  code: string;
}

export class ForgotPasswordVerifyTotpDto {
  @ApiProperty({
    description: 'Số điện thoại hoặc Email của tài khoản cần khôi phục',
    example: '0901000001',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập số điện thoại hoặc email' })
  @MaxLength(254)
  identifier: string;

  @ApiProperty({
    description: 'Mã OTP 6 chữ số từ Google Authenticator',
    example: '123456',
  })
  @trimString()
  @IsString()
  @Matches(/^[0-9]{6}$/, { message: 'Mã xác thực phải gồm đúng 6 chữ số' })
  code: string;
}

export class ResetPasswordDto {
  @ApiProperty({
    description: 'Token khôi phục mật khẩu cấp sau khi xác thực TOTP (hạn 15 phút)',
    example: 'a1b2c3d4...',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng cung cấp mã khôi phục' })
  @MaxLength(256)
  resetToken: string;

  @ApiProperty({
    description: 'Mật khẩu mới (tối thiểu 8 ký tự)',
    example: 'BrandNewPass@789',
    minLength: 8,
  })
  @IsString()
  @MinLength(8, { message: 'Mật khẩu phải từ 8 ký tự trở lên' })
  @MaxLength(128, { message: 'Mật khẩu không được vượt quá 128 ký tự' })
  newPassword: string;
}

export class GoogleLoginDto {
  @ApiProperty({
    description: 'Google ID Token (JWT) nhận từ Google Sign-In',
    example: 'eyJhbGciOiJSUzI1NiIs...',
  })
  @trimString()
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng cung cấp Google ID Token' })
  idToken: string;

  @ApiPropertyOptional({
    description: 'Số điện thoại Việt Nam (bắt buộc khi tài khoản Google đăng nhập lần đầu)',
    example: '0977665544',
  })
  @emptyToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;
}
