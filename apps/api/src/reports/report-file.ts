/** Tệp báo cáo trả về cho trình duyệt tải xuống. */
export interface ReportFile {
  fileName: string;
  content: string;
}

/** `2026-12-31` → `31/12/2026`. */
export function formatDateKey(dateKey: string): string {
  return dateKey.split('-').reverse().join('/');
}

export function formatTimestamp(iso: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}
