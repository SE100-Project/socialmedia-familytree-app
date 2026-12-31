export type Translate = (text: string, params?: Record<string, string | number>) => string;

interface ServerMessagePattern {
  pattern: RegExp;
  template: string;
  extract: (match: RegExpExecArray) => Record<string, string | number>;
}

const SERVER_MESSAGE_PATTERNS: readonly ServerMessagePattern[] = [
  {
    pattern: /^Năm âm lịch (\d+) không có tháng (\d+) nhuận$/,
    template: 'Năm âm lịch {year} không có tháng {month} nhuận',
    extract: (match) => ({ year: match[1], month: match[2] }),
  },
  {
    pattern: /^Tháng (\d+) âm lịch năm (\d+) chỉ có (\d+) ngày$/,
    template: 'Tháng {month} âm lịch năm {year} chỉ có {days} ngày',
    extract: (match) => ({ month: match[1], year: match[2], days: match[3] }),
  },
  {
    pattern: /^Tháng (\d+) nhuận âm lịch năm (\d+) chỉ có (\d+) ngày$/,
    template: 'Tháng {month} nhuận âm lịch năm {year} chỉ có {days} ngày',
    extract: (match) => ({ month: match[1], year: match[2], days: match[3] }),
  },
  {
    pattern: /^Khoảng thời gian truy vấn không được vượt quá (\d+) ngày$/,
    template: 'Khoảng thời gian truy vấn không được vượt quá {days} ngày',
    extract: (match) => ({ days: match[1] }),
  },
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
  {
    pattern: /^(?:Internal server error|Bad Gateway|Service Unavailable|Gateway Timeout)\.?$/i,
    template: 'Máy chủ đang gặp lỗi. Thử lại sau ít phút.',
    extract: () => ({}),
  },
  {
    pattern: /^(?:ThrottlerException:\s*)?Too Many Requests\.?$/i,
    template: 'Bạn thao tác quá nhanh. Thử lại sau ít phút.',
    extract: () => ({}),
  },
  {
    pattern: /^Forbidden(?:\s+resource)?\.?$/i,
    template: 'Bạn không có quyền làm việc này.',
    extract: () => ({}),
  },
  {
    pattern: /^Validation failed \(uuid is expected\)\.?$/i,
    template: 'Đường dẫn hồ sơ không hợp lệ.',
    extract: () => ({}),
  },
  {
    pattern: /^(\S+) chỉ chấp nhận PRIVATE\/CHI_TOI, BRANCH\/TRONG_CHI hoặc CLAN\/TOAN_HO\.?$/,
    template: 'Phạm vi hiển thị không hợp lệ.',
    extract: () => ({}),
  },
  {
    pattern: /^(?:Not Found|Cannot (?:GET|POST|PUT|PATCH|DELETE)\s+.+)\.?$/i,
    template: 'Không tìm thấy dữ liệu.',
    extract: () => ({}),
  },
  {
    pattern: /^Trường đề nghị chỉnh sửa không hợp lệ:\s*(.+)$/,
    template: 'Trường đề nghị chỉnh sửa không hợp lệ: {field}',
    extract: (match) => ({ field: match[1] }),
  },
  {
    pattern: /^Trường đề nghị ghi nhận qua đời không hợp lệ:\s*(.+)$/,
    template: 'Trường đề nghị ghi nhận qua đời không hợp lệ: {field}',
    extract: (match) => ({ field: match[1] }),
  },
  {
    pattern: /^Chi "(.+)" đã tồn tại trong dòng họ$/,
    template: 'Chi "{name}" đã tồn tại trong dòng họ',
    extract: (match) => ({ name: match[1] }),
  },
  {
    pattern: /^Chỉ được đính kèm tối đa (\d+) biên lai\.?$/,
    template: 'Chỉ được đính kèm tối đa {max} biên lai.',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Chỉ được đính kèm tối đa (\d+) chứng từ\.?$/,
    template: 'Chỉ được đính kèm tối đa {max} chứng từ.',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Không thể xuất báo cáo \(HTTP (\d+)\)\.?$/,
    template: 'Không thể xuất báo cáo (HTTP {status}).',
    extract: (match) => ({ status: Number(match[1]) }),
  },
  {
    pattern: /^Không tìm thấy tài khoản với mã "(.+)"$/,
    template: 'Không tìm thấy tài khoản với mã "{code}"',
    extract: (match) => ({ code: match[1] }),
  },
  {
    pattern: /^Bình luận trả lời chỉ hỗ trợ tối đa (\d+) cấp lồng nhau$/,
    template: 'Chỉ trả lời bình luận được tối đa {max} cấp',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Tối đa (\d+) lượt nhắc tên mỗi (?:bình luận|bài viết|nội dung)$/,
    template: 'Chỉ nhắc tên được tối đa {max} người',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Lý do(?: kiểm duyệt)? tối đa (\d+) ký tự$/,
    template: 'Lý do tối đa {max} ký tự',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Mỗi bài viết tối đa (\d+) (?:tệp|ảnh) đính kèm$/,
    template: 'Mỗi bài viết tối đa {max} ảnh hoặc video',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Mỗi bài viết chỉ hỗ trợ tối đa (\d+) video$/,
    template: 'Mỗi bài viết tối đa {max} video',
    extract: (match) => ({ max: Number(match[1]) }),
  },
  {
    pattern: /^Không tìm thấy tệp media đính kèm \(.+\)$/,
    template: 'Không tìm thấy tệp đính kèm',
    extract: () => ({}),
  },
  {
    pattern: /^Không thể tính ngày âm lịch (\S+) cho năm (\d+)$/,
    template: 'Không tính được ngày âm lịch {date} cho năm {year}',
    extract: (match) => ({ date: match[1], year: match[2] }),
  },
  {
    pattern: /^Ngày.* phải nằm trong khoảng năm 1800–2200$/,
    template: 'Ngày phải nằm trong khoảng năm 1800–2200',
    extract: () => ({}),
  },
  {
    pattern: /^Ngày.* âm lịch phải có (?:tháng từ 01 đến 12|ngày từ 01 đến 30)$/,
    template: 'Ngày âm lịch không hợp lệ',
    extract: () => ({}),
  },
  {
    pattern: /^Ngày.* không được lớn hơn ngày hiện tại$/,
    template: 'Không chọn được ngày trong tương lai',
    extract: () => ({}),
  },
  {
    pattern: /^Không thể xóa tệp media đang được sử dụng .+$/,
    template: 'Tệp này đang được dùng nên chưa xóa được. Gỡ tệp khỏi nơi đang dùng trước.',
    extract: () => ({}),
  },
  {
    pattern: /^Chuyên mục(?: lọc)? không hợp lệ \(.+\)$/,
    template: 'Chuyên mục không hợp lệ',
    extract: () => ({}),
  },
  {
    pattern: /^Chi \S+ không thuộc dòng họ hoặc không có Trưởng chi đương nhiệm hợp lệ$/,
    template: 'Chi được chọn không còn Trưởng chi. Tải lại rồi chọn lại.',
    extract: () => ({}),
  },
  {
    pattern: /^Cần quá nửa \(> 50%\) số Trưởng chi đương nhiệm đồng ý \(hiện đạt (\d+)\/(\d+)\)$/,
    template: 'Cần quá nửa số Trưởng chi đương nhiệm đồng ý (hiện đạt {agreed}/{total})',
    extract: (match) => ({ agreed: Number(match[1]), total: Number(match[2]) }),
  },
];

const RULE_CODES = '(?:BR|NFR|UC)-\\d+(?:\\s*[/,]\\s*(?:BR|NFR|UC)-\\d+)*';
const INTERNAL_NOTE = new RegExp(
  [
    `\\s*\\((?:bắt buộc theo )?${RULE_CODES}\\)`,
    `\\s+theo ${RULE_CODES}`,
    // Tên trường hoặc hằng số trong ngoặc: "(deathDate)", "(ALIVE)".
    '\\s*\\((?:gender|[A-Z_]{4,}(?:, [A-Z_]{4,})*|[a-z]+(?:[A-Z][a-z]+)+(?:\\s*=\\s*\\w+)?)\\)',
  ].join('|'),
  'g',
);

/** Bỏ mã quy tắc, tên trường và cách nói nội bộ khỏi câu lỗi máy chủ. */
export function stripInternalNotes(message: string): string {
  return message.replace(INTERNAL_NOTE, '').replace(/xóa mềm/g, 'xóa');
}

// Câu chỉ gặp khi ứng dụng gọi API sai kiểu dữ liệu; người dùng không sửa được theo câu đó.
const DEVELOPER_ONLY =
  /\b(?:UUID|ISO 8601|JSON|boolean|cursor|scope|limit|idempotency-?key|bytes|YYYY|Authorization)\b|mã định danh|vị trí trang|\b[a-z]+[A-Z]\w*|\b[A-Z]{2,}(?:_[A-Z]+)+\b|phải là (?:true|(?:một )?(?:chuỗi|mảng|danh sách|đối tượng|kiểu|giá trị|số nguyên không âm))|(?:là|nhận|chọn|:) [A-Z]{4,}\b/;

export function translateServerMessage(t: Translate, rawMessage: string): string {
  const message = stripInternalNotes(rawMessage);
  for (const entry of SERVER_MESSAGE_PATTERNS) {
    const match = entry.pattern.exec(message);
    if (match) {
      return t(entry.template, entry.extract(match));
    }
  }
  if (DEVELOPER_ONLY.test(message)) {
    return t('Dữ liệu gửi lên chưa đúng. Tải lại trang rồi thử lại.');
  }
  return t(message);
}
