import { describe, expect, it } from 'vitest';
import {
  computeCampaignProgressPercent,
  formatIsoDateVi,
  formatVnd,
  isClosingCampaignEarly,
  MAX_MONEY_AMOUNT,
  validateCampaignForm,
  validateFundForm,
} from './funds-api';

describe('funds-api helpers', () => {
  it('formatVnd và formatIsoDateVi định dạng đúng tiếng Việt', () => {
    expect(formatVnd(50_000_000)).toContain('50.000.000');
    expect(formatVnd(0)).toContain('0');
    expect(formatIsoDateVi('2027-01-05')).toBe('05/01/2027');
    expect(formatIsoDateVi(null)).toBe('—');
  });

  it('computeCampaignProgressPercent kẹp 0–100 và an toàn với target null/0', () => {
    expect(computeCampaignProgressPercent(10_000_000, 40_000_000)).toBe(25);
    expect(computeCampaignProgressPercent(60_000_000, 40_000_000)).toBe(100);
    expect(computeCampaignProgressPercent(5_000_000, null)).toBe(0);
    expect(computeCampaignProgressPercent(5_000_000, 0)).toBe(0);
  });

  it('isClosingCampaignEarly phát hiện đúng đóng trước hạn', () => {
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-06-29')).toBe(true);
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-06-30')).toBe(false);
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-07-01')).toBe(false);
    expect(isClosingCampaignEarly({ endDate: null }, '2027-06-29')).toBe(false);
  });

  it('validateFundForm kiểm tra mã quỹ, tên, mục đích và branchId bắt buộc khi BRANCH', () => {
    const invalid = validateFundForm(
      { code: 'a', name: '', purpose: '', scope: 'BRANCH', branchId: '' },
      { isEdit: false },
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.code).toBeTruthy();
    expect(invalid.errors.name).toBeTruthy();
    expect(invalid.errors.purpose).toBeTruthy();
    expect(invalid.errors.branchId).toBeTruthy();

    const valid = validateFundForm(
      {
        code: '  khuyen-hoc ',
        name: 'Quỹ khuyến học',
        purpose: 'Hỗ trợ học bổng',
        scope: 'CLAN',
        branchId: '',
      },
      { isEdit: false },
    );
    expect(valid.valid).toBe(true);
    expect(valid.normalizedCode).toBe('KHUYEN-HOC');
  });

  it('validateCampaignForm chặn tiền <= 0, số thập phân, vượt trần và endDate < startDate', () => {
    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt 1',
          purpose: '',
          audience: '',
          targetAmount: '0',
          startDate: '2027-03-01',
          endDate: '2027-02-01',
        },
        { isEdit: false },
      ).errors,
    ).toMatchObject({
      targetAmount: expect.any(String),
      endDate: expect.any(String),
    });

    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt 1',
          purpose: '',
          audience: '',
          targetAmount: '1000.5',
          startDate: '2027-01-01',
          endDate: '2027-01-10',
        },
        { isEdit: false },
      ).errors.targetAmount,
    ).toBeTruthy();

    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt 1',
          purpose: '',
          audience: '',
          targetAmount: String(MAX_MONEY_AMOUNT + 1),
          startDate: '2027-01-01',
          endDate: '2027-01-10',
        },
        { isEdit: false },
      ).errors.targetAmount,
    ).toBeTruthy();

    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt hợp lệ',
          purpose: 'Mục đích',
          audience: 'Toàn họ',
          targetAmount: '50000000',
          startDate: '2027-01-01',
          endDate: '2027-03-31',
        },
        { isEdit: false },
      ).valid,
    ).toBe(true);
  });
});
