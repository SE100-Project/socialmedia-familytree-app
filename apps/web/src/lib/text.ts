/** Chuẩn hóa chuỗi để so khớp không dấu tiếng Việt ("Nguyễn" ~ "nguyen"). */
export function normalizeSearchText(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').trim();
}

const HONORIFICS = new Set(['bà', 'ông', 'cụ']);

/**
 * Chữ cái ở ảnh đại diện. Tên người lấy chữ đầu của hai từ cuối, bỏ danh xưng ở đầu
 * khi còn từ hai từ trở lên. `person: false` dành cho chuỗi không phải tên người (email, số điện
 * thoại, tên quỹ): lấy chữ đầu và chữ cuối.
 */
export function getInitials(
  text: string | null | undefined,
  fallback = 'TV',
  { person = true }: { person?: boolean } = {},
): string {
  const cleaned = text?.normalize('NFC').trim();
  if (!cleaned) return fallback;
  let words = cleaned.split(/\s+/);
  const firstLetter = (word: string) => Array.from(word)[0];

  if (!person) {
    const letters =
      words.length >= 2
        ? firstLetter(words[0]) + firstLetter(words[words.length - 1])
        : cleaned.slice(0, 2);
    return letters.toLocaleUpperCase('vi');
  }

  if (words.length >= 3 && HONORIFICS.has(words[0].toLocaleLowerCase('vi'))) {
    words = words.slice(1);
  }
  return words.slice(-2).map(firstLetter).join('').toLocaleUpperCase('vi');
}
