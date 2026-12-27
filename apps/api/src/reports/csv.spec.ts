import { toCsv } from './csv';

describe('toCsv', () => {
  const cell = (value: string | number | null) => toCsv([[value]]).slice(1, -2);

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', ' =1+1', '   @x', '\u00a0=1'])(
    'vô hiệu hóa ô có thể bị hiểu là công thức: %j',
    (value) => {
      expect(cell(value)).toBe(`'${value}`);
    },
  );

  it('công thức sau dấu xuống dòng vẫn bị vô hiệu hóa và được đặt trong ngoặc kép', () => {
    expect(cell('\r\n=1')).toBe(`"'\r\n=1"`);
  });

  it('giữ nguyên chữ thường, số âm và ô trống', () => {
    expect(cell('Nguyễn Văn An')).toBe('Nguyễn Văn An');
    expect(cell(' Quỹ họ - 2026')).toBe(' Quỹ họ - 2026');
    expect(cell(-250_000)).toBe('-250000');
    expect(cell(null)).toBe('');
  });

  it('đặt trong ngoặc kép khi có dấu phẩy, ngoặc kép hoặc xuống dòng', () => {
    expect(cell('An, "Bình"')).toBe('"An, ""Bình"""');
  });
});
