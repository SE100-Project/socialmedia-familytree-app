export type Translate = (text: string, params?: Record<string, string | number>) => string;

interface ServerMessagePattern {
  pattern: RegExp;
  template: string;
  extract: (match: RegExpExecArray) => Record<string, string | number>;
}

const SERVER_MESSAGE_PATTERNS: readonly ServerMessagePattern[] = [
  {
    pattern: /^Bạn đã nhập sai mật khẩu quá số lần cho phép\. Vui lòng thử lại sau (\d+) phút\.$/,
    template: 'Bạn đã nhập sai mật khẩu quá số lần cho phép. Vui lòng thử lại sau {minutes} phút.',
    extract: (match) => ({ minutes: Number(match[1]) }),
  },
  {
    pattern:
      /^Xác thực Google Authenticator thành công\. Vui lòng đặt mật khẩu mới với token này trong vòng (\d+) phút\.$/,
    template:
      'Xác thực Google Authenticator thành công. Vui lòng đặt mật khẩu mới với token này trong vòng {minutes} phút.',
    extract: (match) => ({ minutes: Number(match[1]) }),
  },
  {
    pattern:
      /^Nếu tài khoản tồn tại và có email, liên kết đặt lại mật khẩu đã được gửi\. Liên kết có hiệu lực trong (\d+) phút\.$/,
    template:
      'Nếu tài khoản tồn tại và có email, liên kết đặt lại mật khẩu đã được gửi. Liên kết có hiệu lực trong {minutes} phút.',
    extract: (match) => ({ minutes: Number(match[1]) }),
  },
  {
    pattern: /^Mã dòng họ "(.+)" đã tồn tại$/,
    template: 'Mã dòng họ "{code}" đã tồn tại',
    extract: (match) => ({ code: match[1] }),
  },
  {
    pattern: /^Tối đa (\d+) đời trung gian khi khởi tạo dòng họ\.?$/,
    template: 'Tối đa {max} đời trung gian khi khởi tạo dòng họ',
    extract: (match) => ({ max: Number(match[1]) }),
  },
];

export function translateServerMessage(t: Translate, message: string): string {
  for (const entry of SERVER_MESSAGE_PATTERNS) {
    const match = entry.pattern.exec(message);
    if (match) {
      return t(entry.template, entry.extract(match));
    }
  }
  return t(message);
}
