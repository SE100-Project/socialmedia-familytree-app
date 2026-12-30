import { api, replaceToken } from './api';

export interface TotpSetupResponse {
  secret: string;
  uri: string;
  message: string;
}

export interface AuthActionResponse {
  success: boolean;
  message: string;
}

export interface ForgotPasswordVerifyTotpResponse {
  resetToken: string;
  expiresInMinutes: number;
  message: string;
}

export type PersonalGender = 'MALE' | 'FEMALE' | 'OTHER';

export interface PersonalInfo {
  displayName: string;
  gender: PersonalGender;
  birthDate?: string | null;
}

export interface RegisterPayload extends PersonalInfo {
  phone: string;
  email?: string;
  password: string;
}

export interface RegisterResponse {
  id: string;
  accountCode: string;
  phone: string;
  displayName?: string | null;
}

export interface RegisterOtpRequestResponse {
  challengeToken: string;
  channel: 'EMAIL' | 'PHONE';
  maskedTarget: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  devOtp?: string;
}

export type RegisterVerifyOtpResponse = RegisterResponse;

export type GoogleLoginResponse =
  | {
      needPhone?: false;
      accessToken: string;
      user: {
        id: string;
        accountCode: string;
        phone: string | null;
        email: string | null;
      };
    }
  | {
      needPhone: true;
      email: string | null;
      googleSub: string;
      message: string;
    };

export const authApi = {
  googleLogin: (payload: { idToken: string; phone?: string }) =>
    api<GoogleLoginResponse>('/auth/google', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuthReset: true,
    }),

  register: (payload: RegisterPayload) =>
    api<RegisterResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestRegisterOtp: (payload: Partial<PersonalInfo> & { phone: string; email?: string; password: string }) =>
    api<RegisterOtpRequestResponse>('/auth/register/request-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyRegisterOtp: (payload: { challengeToken: string; code: string }) =>
    api<RegisterVerifyOtpResponse>('/auth/register/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePersonalInfo: (payload: PersonalInfo) =>
    api<AuthActionResponse & { data: PersonalInfo }>('/auth/me/personal-info', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateAvatar: (mediaId: string | null) =>
    api<AuthActionResponse & { data: { avatarMediaId: string | null; avatarUrl: string | null } }>(
      '/auth/me/avatar',
      {
        method: 'PATCH',
        body: JSON.stringify({ mediaId }),
      },
    ),

  /** Đổi mật khẩu đăng xuất mọi phiên đã cấp; tự thay `accessToken` mới cho phiên hiện tại. */
  changePassword: async (payload: {
    oldPassword: string;
    newPassword: string;
  }): Promise<AuthActionResponse> => {
    const res = await api<AuthActionResponse & { accessToken: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    replaceToken(res.accessToken);
    return { success: res.success, message: res.message };
  },

  setupTotp: (payload: { currentPassword: string }) =>
    api<TotpSetupResponse>('/auth/totp/setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyTotpSetup: (code: string) =>
    api<AuthActionResponse>('/auth/totp/verify-setup', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  forgotPasswordVerifyTotp: (payload: { identifier: string; code: string }) =>
    api<ForgotPasswordVerifyTotpResponse>('/auth/forgot-password/verify-totp', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuthReset: true,
    }),

  forgotPasswordRequestEmail: (payload: { identifier: string }) =>
    api<AuthActionResponse & { expiresInMinutes: number }>('/auth/forgot-password/request-email', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetPassword: (payload: { resetToken: string; newPassword: string }) =>
    api<AuthActionResponse>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
