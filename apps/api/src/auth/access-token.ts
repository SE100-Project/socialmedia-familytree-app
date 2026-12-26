/** Nội dung access token. Token cấp trước khi có `sv` được coi là phiên bản 0. */
export interface AccessTokenPayload {
  sub: string;
  sv?: number;
}

/** Token chỉ còn hiệu lực khi số phiên trùng với tài khoản (đổi/đặt lại mật khẩu thì tăng số phiên). */
export function isCurrentSession(
  payload: Pick<AccessTokenPayload, 'sv'>,
  account: { sessionVersion?: number },
): boolean {
  return (payload.sv ?? 0) === (account.sessionVersion ?? 0);
}
