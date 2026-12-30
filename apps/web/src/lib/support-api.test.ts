import { describe, expect, it } from 'vitest';
import {
  validateCreateTicketForm,
  validateProfileCorrectionForm,
  validateTicketNote,
  type CorrectableProfile,
} from './support-api';

const deceasedProfile: CorrectableProfile = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  status: 'DECEASED',
  fullName: 'Nguyễn Văn Tổ',
  birthDate: '1910-01-01',
  deathDate: '1985-08-15',
  deathCalendar: 'LUNAR',
  updatedAt: '2026-12-01T08:00:00.000Z',
};

describe('support-api validators', () => {
  it('validateCreateTicketForm bắt buộc targetProfileId UUID khi category = PROFILE_DATA', () => {
    const missing = validateCreateTicketForm({
      category: 'PROFILE_DATA',
      title: 'Sửa ngày mất',
      description: 'Bia mộ ghi khác',
      reason: 'Hồ sơ đã mất',
      targetProfileId: '',
    });
    expect(missing.valid).toBe(false);
    expect(missing.errors.targetProfileId).toBeTruthy();

    const badUuid = validateCreateTicketForm({
      category: 'PROFILE_DATA',
      title: 'Sửa ngày mất',
      description: 'Bia mộ ghi khác',
      reason: 'Hồ sơ đã mất',
      targetProfileId: 'not-a-uuid',
    });
    expect(badUuid.valid).toBe(false);
    expect(badUuid.errors.targetProfileId).toBeTruthy();

    const validOther = validateCreateTicketForm({
      category: 'SYSTEM_ERROR',
      title: 'Lỗi hiển thị',
      description: 'Không tải được dữ liệu',
      reason: 'Cần kiểm tra',
      targetProfileId: '',
    });
    expect(validOther.valid).toBe(true);
  });

  it('validateTicketNote chặn trống và vượt 2000 ký tự', () => {
    expect(validateTicketNote('   ')).toBeTruthy();
    expect(validateTicketNote('a'.repeat(2001))).toBeTruthy();
    expect(validateTicketNote('Đã đối chiếu bia mộ')).toBeNull();
  });

  it('validateProfileCorrectionForm chặn chưa đổi trường nào, deathDate < birthDate, ngày tương lai và chỉ trả trường đã đổi', () => {
    const todayKey = '2026-12-26';

    const unchanged = validateProfileCorrectionForm(
      {
        fullName: deceasedProfile.fullName,
        birthDate: '1910-01-01',
        deathDate: '1985-08-15',
        deathCalendar: 'LUNAR',
        note: 'Kiểm tra lại',
      },
      deceasedProfile,
      todayKey,
    );
    expect(unchanged.valid).toBe(false);
    expect(unchanged.errors.general).toBeTruthy();

    const badDates = validateProfileCorrectionForm(
      {
        fullName: deceasedProfile.fullName,
        birthDate: '1990-01-01',
        deathDate: '1985-08-15',
        deathCalendar: 'LUNAR',
        note: 'Sửa ngày sinh',
      },
      deceasedProfile,
      todayKey,
    );
    expect(badDates.valid).toBe(false);
    expect(badDates.errors.deathDate).toBeTruthy();

    const futureDeath = validateProfileCorrectionForm(
      {
        fullName: deceasedProfile.fullName,
        birthDate: '1910-01-01',
        deathDate: '2027-01-01',
        deathCalendar: 'LUNAR',
        note: 'Sửa ngày mất',
      },
      deceasedProfile,
      todayKey,
    );
    expect(futureDeath.valid).toBe(false);
    expect(futureDeath.errors.deathDate).toBeTruthy();

    const valid = validateProfileCorrectionForm(
      {
        fullName: deceasedProfile.fullName,
        birthDate: '1910-01-01',
        deathDate: '1985-08-16',
        deathCalendar: 'LUNAR',
        note: 'Theo bia mộ dòng họ',
      },
      deceasedProfile,
      todayKey,
    );
    expect(valid.valid).toBe(true);
    expect(valid.changedFields).toEqual({ deathDate: '1985-08-16' });
  });

  it('validateProfileCorrectionForm chấp nhận ngày mất âm lịch 2025-12-15 với ngày sinh dương lịch 2026-01-10', () => {
    const todayKey = '2026-12-26';
    const profile: CorrectableProfile = {
      ...deceasedProfile,
      birthDate: '2026-01-10',
      deathDate: '2026-02-02',
      deathCalendar: 'SOLAR',
    };

    const lunarValid = validateProfileCorrectionForm(
      {
        fullName: profile.fullName,
        birthDate: '2026-01-10',
        deathDate: '2025-12-15',
        deathCalendar: 'LUNAR',
        note: 'Chuyển sang ngày mất âm lịch',
      },
      profile,
      todayKey,
    );
    expect(lunarValid.valid).toBe(true);
    expect(lunarValid.errors.deathDate).toBeUndefined();
    expect(lunarValid.changedFields).toEqual({
      deathDate: '2025-12-15',
      deathCalendar: 'LUNAR',
    });

    const solarInvalid = validateProfileCorrectionForm(
      {
        fullName: profile.fullName,
        birthDate: '2026-01-10',
        deathDate: '2025-12-15',
        deathCalendar: 'SOLAR',
        note: 'Nhập nhầm lịch dương',
      },
      profile,
      todayKey,
    );
    expect(solarInvalid.valid).toBe(false);
    expect(solarInvalid.errors.deathDate).toBeTruthy();

    const lunarFallbackProfile: CorrectableProfile = {
      ...deceasedProfile,
      birthDate: '2026-01-10',
      deathDate: '2025-12-14',
      deathCalendar: 'LUNAR',
    };
    const fallbackResult = validateProfileCorrectionForm(
      {
        fullName: lunarFallbackProfile.fullName,
        birthDate: '2026-01-10',
        deathDate: '2025-12-15',
        deathCalendar: '',
        note: 'Chỉ sửa ngày mất khi chưa truyền lại loại lịch',
      },
      lunarFallbackProfile,
      todayKey,
    );
    expect(fallbackResult.errors.deathDate).toBeUndefined();
  });
});
