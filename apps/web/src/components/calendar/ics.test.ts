import { describe, expect, it } from 'vitest';
import { buildEventIcs } from './ics';

describe('tệp .ics', () => {
  const ics = buildEventIcs(
    {
      id: 'ev-1',
      date: '2026-12-31',
      title: 'Giỗ cụ Thịnh, chi Trưởng; dâng hương',
      location: 'Nhà thờ họ',
      description:
        'Mang hoa quả.\nAi đi xe từ Hà Nội thì liên hệ anh Quân để ghép xe, xuất phát lúc sáng sớm.',
    },
    new Date('2026-12-30T02:03:04.567Z'),
  );

  it('sự kiện cả ngày, ngày kết thúc là hôm sau', () => {
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n');
    expect(ics).toContain('UID:ev-1-20261231\r\n');
    expect(ics).toContain('DTSTAMP:20261230T020304Z\r\n');
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('thoát dấu phẩy, chấm phẩy, xuống dòng và ngắt dòng dưới 75 byte', () => {
    const lines = ics.trimEnd().split('\r\n');
    for (const line of lines) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('SUMMARY:Giỗ cụ Thịnh\\, chi Trưởng\\; dâng hương\r\n');
    expect(unfolded).toContain('DESCRIPTION:Mang hoa quả.\\nAi đi xe từ Hà Nội');
  });

  it('không có địa điểm, nội dung thì bỏ dòng đó', () => {
    const short = buildEventIcs({ id: 'a', date: '2027-02-06', title: 'Họp họ', location: null });
    expect(short).not.toMatch(/LOCATION|DESCRIPTION/);
  });
});
