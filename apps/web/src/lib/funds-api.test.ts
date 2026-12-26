import { describe, expect, it } from 'vitest';
import {
  computeCampaignProgressPercent,
  formatIsoDateVi,
  formatVnd,
  isClosingCampaignEarly,
  MAX_EXPENSE_VOUCHERS,
  MAX_MONEY_AMOUNT,
  MAX_RECEIPTS,
  validateAdjustExpenseForm,
  validateCampaignForm,
  validateContributionForm,
  validateExpenseForm,
  validateFundForm,
  validateReverseForm,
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

  it('isClosingCampaignEarly phát hiện đúng đóng trước hạn (kể cả đúng ngày kết thúc và endDate = null)', () => {
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-06-29')).toBe(true);
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-06-30')).toBe(true);
    expect(isClosingCampaignEarly({ endDate: '2027-06-30' }, '2027-07-01')).toBe(false);
    expect(isClosingCampaignEarly({ endDate: null }, '2027-06-29')).toBe(true);
    expect(isClosingCampaignEarly({ endDate: null, status: 'ENDED' }, '2027-06-29')).toBe(false);
    expect(isClosingCampaignEarly({ endDate: '2027-06-30', status: 'CLOSED' }, '2027-06-29')).toBe(
      false,
    );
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

  it('validateCampaignForm chặn tiền <= 0, số thập phân, vượt trần, endDate < startDate và endDate ở quá khứ', () => {
    const todayKey = '2027-01-01';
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
        { isEdit: false, todayKey },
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
        { isEdit: false, todayKey },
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
        { isEdit: false, todayKey },
      ).errors.targetAmount,
    ).toBeTruthy();

    // Tạo mới với endDate ở quá khứ -> lỗi
    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt quá khứ',
          purpose: '',
          audience: '',
          targetAmount: '1000000',
          startDate: '2026-12-01',
          endDate: '2026-12-31',
        },
        { isEdit: false, todayKey },
      ).errors.endDate,
    ).toBe('Ngày kết thúc không được ở trong quá khứ.');

    // Sửa đợt ENDED nhưng giữ nguyên endDate cũ -> hợp lệ
    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt đã hết hạn',
          purpose: 'Sửa tên',
          audience: '',
          targetAmount: '1000000',
          startDate: '2026-12-01',
          endDate: '2026-12-20',
        },
        { isEdit: true, todayKey, originalEndDate: '2026-12-20' },
      ).valid,
    ).toBe(true);

    // Sửa đợt và đổi endDate sang ngày trong quá khứ -> lỗi
    expect(
      validateCampaignForm(
        {
          fundId: 'f-1',
          name: 'Đợt đổi ngày quá khứ',
          purpose: '',
          audience: '',
          targetAmount: '1000000',
          startDate: '2026-12-01',
          endDate: '2026-12-25',
        },
        { isEdit: true, todayKey, originalEndDate: '2026-12-20' },
      ).errors.endDate,
    ).toBe('Ngày kết thúc không được ở trong quá khứ.');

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
        { isEdit: false, todayKey },
      ).valid,
    ).toBe(true);
  });

  it('validateContributionForm kiểm tra ngày trong đợt, không ở tương lai, tiền và số lượng biên lai', () => {
    const todayKey = '2027-02-15';
    const campaignOpts = {
      todayKey,
      campaignStartDate: '2027-01-01',
      campaignEndDate: '2027-03-31',
    };

    expect(
      validateContributionForm(
        {
          campaignId: '',
          amount: '0',
          transferredDate: '2027-02-16',
          transferContent: '',
          receiptMediaIds: [],
        },
        campaignOpts,
      ).errors,
    ).toMatchObject({
      campaignId: expect.any(String),
      amount: expect.any(String),
      transferredDate: expect.any(String),
      transferContent: expect.any(String),
      receiptMediaIds: expect.any(String),
    });

    // Ngày ngoài khoảng đợt
    expect(
      validateContributionForm(
        {
          campaignId: 'c-1',
          amount: '500000',
          transferredDate: '2026-12-31',
          transferContent: 'Ung ho',
          receiptMediaIds: ['m-1'],
        },
        campaignOpts,
      ).errors.transferredDate,
    ).toBe('Ngày chuyển tiền phải nằm trong thời gian của đợt huy động.');

    // Quá 5 biên lai
    expect(
      validateContributionForm(
        {
          campaignId: 'c-1',
          amount: '500000',
          transferredDate: '2027-01-10',
          transferContent: 'Ung ho',
          receiptMediaIds: Array.from({ length: MAX_RECEIPTS + 1 }, (_, i) => `m-${i}`),
        },
        campaignOpts,
      ).errors.receiptMediaIds,
    ).toContain(`${MAX_RECEIPTS}`);

    // Hợp lệ
    const valid = validateContributionForm(
      {
        campaignId: 'c-1',
        amount: '500000',
        transferredDate: '2027-01-10',
        transferContent: 'Nguyen Van A ung ho',
        receiptMediaIds: ['m-1'],
      },
      campaignOpts,
    );
    expect(valid.valid).toBe(true);
    expect(valid.parsedAmount).toBe(500000);
  });

  it('validateExpenseForm, validateReverseForm và validateAdjustExpenseForm chặn thiếu chứng từ, ngày tương lai và thiếu lý do', () => {
    const todayKey = '2027-02-15';
    expect(
      validateExpenseForm(
        {
          fundId: 'f-1',
          amount: '250000',
          occurredDate: '2027-02-16',
          beneficiaryName: 'a'.repeat(151),
          description: '',
          voucherMediaIds: [],
        },
        { todayKey },
      ).errors,
    ).toMatchObject({
      occurredDate: expect.any(String),
      beneficiaryName: expect.any(String),
      description: expect.any(String),
      voucherMediaIds: expect.any(String),
    });

    expect(
      validateExpenseForm(
        {
          fundId: 'f-1',
          amount: '250000',
          occurredDate: '2027-02-10',
          beneficiaryName: 'Nhà sách Fahasa',
          description: 'Mua vở',
          voucherMediaIds: Array.from({ length: MAX_EXPENSE_VOUCHERS + 1 }, (_, i) => `v-${i}`),
        },
        { todayKey },
      ).errors.voucherMediaIds,
    ).toContain(`${MAX_EXPENSE_VOUCHERS}`);

    expect(validateReverseForm({ reason: '   ', voucherMediaIds: [] }).valid).toBe(false);
    expect(validateReverseForm({ reason: 'Ghi nhầm', voucherMediaIds: [] }).valid).toBe(true);

    expect(
      validateAdjustExpenseForm(
        {
          reason: '',
          amount: '400000',
          occurredDate: '2027-02-10',
          beneficiaryName: 'Nhà sách Phương Nam',
          description: 'Cập nhật hóa đơn',
          voucherMediaIds: ['v-1'],
        },
        { todayKey },
      ).errors.reason,
    ).toBeTruthy();

    expect(
      validateAdjustExpenseForm(
        {
          reason: 'Sửa theo hóa đơn đỏ',
          amount: '400000',
          occurredDate: '2027-02-10',
          beneficiaryName: 'Nhà sách Phương Nam',
          description: 'Cập nhật hóa đơn',
          voucherMediaIds: ['v-1'],
        },
        { todayKey },
      ).valid,
    ).toBe(true);
  });
});
