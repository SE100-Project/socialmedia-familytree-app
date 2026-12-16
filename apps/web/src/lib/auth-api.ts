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

export const authApi = {
  register: (payload: RegisterPayload) =>
    api<RegisterResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePersonalInfo: (payload: PersonalInfo) =>
    api<AuthActionResponse & { data: PersonalInfo }>('/auth/me/personal-info', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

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
