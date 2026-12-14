import { api } from './api';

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

export const authApi = {
  changePassword: (payload: { oldPassword: string; newPassword: string }) =>
    api<AuthActionResponse>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  setupTotp: () =>
    api<TotpSetupResponse>('/auth/totp/setup', {
      method: 'POST',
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
    }),

  resetPassword: (payload: { resetToken: string; newPassword: string }) =>
    api<AuthActionResponse>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
