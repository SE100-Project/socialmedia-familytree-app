import { describe, expect, it } from 'vitest';
import {
  amountInWords,
  formatLedgerDate,
  formatMoney,
  formatMoneyShort,
  formatSignedMoney,
} from './fund-format';

describe('fund-format', () => {
  describe('formatMoney', () => {
    it('định dạng tiếng Việt với khoảng trắng không ngắt và dấu chấm nhóm nghìn', () => {
      expect(formatMoney(0, 'vi')).toBe('0\u00A0đ');
      expect(formatMoney(2_000_000, 'vi')).toBe('2.000.000\u00A0đ');
      expect(formatMoney(-1_500_000, 'vi')).toBe('-1.500.000\u00A0đ');
    });

    it('định dạng tiếng Anh với dấu phẩy nhóm nghìn và đơn vị VND', () => {
      expect(formatMoney(0, 'en')).toBe('0\u00A0VND');
      expect(formatMoney(2_000_000, 'en')).toBe('2,000,000\u00A0VND');
      expect(formatMoney(-1_500_000, 'en')).toBe('-1,500,000\u00A0VND');
    });
  });

  describe('formatSignedMoney', () => {
    it('gắn dấu + cho khoản thu và - cho khoản chi', () => {
      expect(formatSignedMoney('INCOME', 5_000_000, 'vi')).toBe('+5.000.000\u00A0đ');
      expect(formatSignedMoney('EXPENSE', 9_500_000, 'vi')).toBe('-9.500.000\u00A0đ');
      expect(formatSignedMoney('INCOME', 500_000, 'en')).toBe('+500,000\u00A0VND');
      expect(formatSignedMoney('EXPENSE', 500_000, 'en')).toBe('-500,000\u00A0VND');
    });
  });

  describe('formatMoneyShort', () => {
    it('làm tròn xuống và bỏ ,0 với triệu và tỷ, dưới 1 triệu dùng formatMoney', () => {
      expect(formatMoneyShort(500_000, 'vi')).toBe('500.000\u00A0đ');
      expect(formatMoneyShort(999_999, 'vi')).toBe('999.999\u00A0đ');
      expect(formatMoneyShort(1_000_000, 'vi')).toBe('1 triệu');
      expect(formatMoneyShort(134_000_000, 'vi')).toBe('134 triệu');
      expect(formatMoneyShort(134_960_000, 'vi')).toBe('134,9 triệu');
      expect(formatMoneyShort(186_500_000, 'vi')).toBe('186,5 triệu');
      expect(formatMoneyShort(1_200_000_000, 'vi')).toBe('1,2 tỷ');
      expect(formatMoneyShort(1_090_000_000, 'vi')).toBe('1 tỷ');
    });

    it('hỗ trợ bản tiếng Anh với million và billion', () => {
      expect(formatMoneyShort(500_000, 'en')).toBe('500,000\u00A0VND');
      expect(formatMoneyShort(134_000_000, 'en')).toBe('134 million');
      expect(formatMoneyShort(134_960_000, 'en')).toBe('134.9 million');
      expect(formatMoneyShort(1_200_000_000, 'en')).toBe('1.2 billion');
    });
  });

  describe('amountInWords', () => {
    it('đọc đúng các mốc đặc biệt: 0, 21, 105, 1 triệu, 1,05 triệu, 24,6 triệu, 999 tỷ+', () => {
      expect(amountInWords(0)).toBe('Không đồng');
      expect(amountInWords(21)).toBe('Hai mươi mốt đồng');
      expect(amountInWords(15)).toBe('Mười lăm đồng');
      expect(amountInWords(25)).toBe('Hai mươi lăm đồng');
      expect(amountInWords(105)).toBe('Một trăm linh năm đồng');
      expect(amountInWords(1_000_000)).toBe('Một triệu đồng');
      expect(amountInWords(1_050_000)).toBe('Một triệu không trăm năm mươi nghìn đồng');
      expect(amountInWords(2_000_000)).toBe('Hai triệu đồng');
      expect(amountInWords(24_600_000)).toBe('Hai mươi bốn triệu sáu trăm nghìn đồng');
      expect(amountInWords(999_999_999_999)).toBe(
        'Chín trăm chín mươi chín tỷ chín trăm chín mươi chín triệu chín trăm chín mươi chín nghìn chín trăm chín mươi chín đồng',
      );
    });

    it('trả rỗng khi vượt ngưỡng hoặc không hợp lệ', () => {
      expect(amountInWords(-1)).toBe('');
      expect(amountInWords(1_000_000_000_000)).toBe('');
      expect(amountInWords(Number.NaN)).toBe('');
    });
  });

  describe('formatLedgerDate', () => {
    it('hiện dd/mm trong năm hiện tại và dd/mm/yyyy khi khác năm', () => {
      expect(formatLedgerDate('2026-12-20', '2026-12-25')).toBe('20/12');
      expect(formatLedgerDate('2025-12-20', '2026-12-25')).toBe('20/12/2025');
    });
  });
});
