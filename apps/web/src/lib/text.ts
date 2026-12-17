/** Chuẩn hóa chuỗi để so khớp không dấu tiếng Việt ("Nguyễn" ~ "nguyen"). */
export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

/** Lấy 2 chữ cái viết tắt cho avatar từ họ tên. */
export function getInitials(text: string | null | undefined, fallback = 'TV'): string {
  if (!text) return fallback;
  const cleaned = text.trim();
  if (!cleaned) return fallback;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}
