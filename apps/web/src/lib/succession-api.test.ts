import { describe, expect, it } from 'vitest';
import { validateTransferClanHeadForm, type SuccessionContext } from './succession-api';

const SUCC_ID = '550e8400-e29b-41d4-a716-446655440099';
const PREV_ID = '550e8400-e29b-41d4-a716-446655440001';
const TECH_PROFILE_ID = '550e8400-e29b-41d4-a716-446655440055';

const normalCtx: SuccessionContext = {
  clanId: 'clan-1',
  clanName: 'Họ Nguyễn',
  previousClanHead: {
    roleAssignmentId: 'r-1',
    accountId: 'acc-head',
    profileId: PREV_ID,
    fullName: 'Nguyễn Văn A',
    status: 'DECEASED',
    roleValidTo: null,
  },
  activeBranchHeads: [
    { roleAssignmentId: 'rb-1', branchId: 'br-1', branchName: 'Chi 1', accountId: 'acc-b1' },
    { roleAssignmentId: 'rb-2', branchId: 'br-2', branchName: 'Chi 2', accountId: 'acc-b2' },
    { roleAssignmentId: 'rb-3', branchId: 'br-3', branchName: 'Chi 3', accountId: 'acc-b3' },
  ],
  activeBranchHeadCount: 3,
  requiredAgreements: 2,
  requiresFallback: false,
};

const fallbackAliveCtx: SuccessionContext = {
  ...normalCtx,
  previousClanHead: { ...normalCtx.previousClanHead!, status: 'ALIVE' },
  activeBranchHeads: [],
  activeBranchHeadCount: 0,
  requiredAgreements: 0,
  requiresFallback: true,
};

describe('succession-api validators', () => {
  it('luồng thường: chặn chưa đủ > 50% chi, tự chuyển cho mình, trùng Trưởng họ cũ và Trưởng họ chưa mất', () => {
    const notEnough = validateTransferClanHeadForm(
      {
        successorProfileId: SUCC_ID,
        agreedBranchIds: ['br-1'],
        evidenceNote: '',
        deathDate: '',
        deathCalendar: '',
        burialPlace: '',
      },
      normalCtx,
    );
    expect(notEnough.valid).toBe(false);
    expect(notEnough.errors.agreedBranchIds).toBeTruthy();

    const selfTransfer = validateTransferClanHeadForm(
      {
        successorProfileId: TECH_PROFILE_ID,
        agreedBranchIds: ['br-1', 'br-2'],
        evidenceNote: '',
        deathDate: '',
        deathCalendar: '',
        burialPlace: '',
      },
      normalCtx,
      { actorProfileId: TECH_PROFILE_ID },
    );
    expect(selfTransfer.valid).toBe(false);
    expect(selfTransfer.errors.successorProfileId).toBeTruthy();

    const sameAsPrev = validateTransferClanHeadForm(
      {
        successorProfileId: PREV_ID,
        agreedBranchIds: ['br-1', 'br-2'],
        evidenceNote: '',
        deathDate: '',
        deathCalendar: '',
        burialPlace: '',
      },
      normalCtx,
    );
    expect(sameAsPrev.valid).toBe(false);
    expect(sameAsPrev.errors.successorProfileId).toBeTruthy();

    const aliveHeadCtx: SuccessionContext = {
      ...normalCtx,
      previousClanHead: { ...normalCtx.previousClanHead!, status: 'ALIVE' },
    };
    expect(
      validateTransferClanHeadForm(
        {
          successorProfileId: SUCC_ID,
          agreedBranchIds: ['br-1', 'br-2'],
          evidenceNote: '',
          deathDate: '',
          deathCalendar: '',
          burialPlace: '',
        },
        aliveHeadCtx,
      ).errors.general,
    ).toBeTruthy();

    expect(
      validateTransferClanHeadForm(
        {
          successorProfileId: SUCC_ID,
          agreedBranchIds: ['br-1', 'br-2'],
          evidenceNote: 'Biên bản số 1',
          deathDate: '',
          deathCalendar: '',
          burialPlace: '',
        },
        normalCtx,
      ).valid,
    ).toBe(true);
  });

  it('nhánh ngoại lệ: bắt buộc biên bản họp họ và ngày mất/loại lịch khi Trưởng họ tiền nhiệm còn ALIVE', () => {
    const missing = validateTransferClanHeadForm(
      {
        successorProfileId: SUCC_ID,
        agreedBranchIds: [],
        evidenceNote: '',
        deathDate: '',
        deathCalendar: '',
        burialPlace: '',
      },
      fallbackAliveCtx,
      { todayKey: '2026-12-26' },
    );
    expect(missing.valid).toBe(false);
    expect(missing.errors.evidenceNote).toBeTruthy();
    expect(missing.errors.deathDate).toBeTruthy();
    expect(missing.errors.deathCalendar).toBeTruthy();

    const futureDeath = validateTransferClanHeadForm(
      {
        successorProfileId: SUCC_ID,
        agreedBranchIds: [],
        evidenceNote: 'BB-01',
        deathDate: '2027-01-01',
        deathCalendar: 'SOLAR',
        burialPlace: '',
      },
      fallbackAliveCtx,
      { todayKey: '2026-12-26' },
    );
    expect(futureDeath.valid).toBe(false);
    expect(futureDeath.errors.deathDate).toBeTruthy();

    expect(
      validateTransferClanHeadForm(
        {
          successorProfileId: SUCC_ID,
          agreedBranchIds: [],
          evidenceNote: 'Biên bản họp họ ngày 20/12/2026',
          deathDate: '2026-12-19',
          deathCalendar: 'SOLAR',
          burialPlace: 'Nghĩa trang dòng họ',
        },
        fallbackAliveCtx,
        { todayKey: '2026-12-26' },
      ).valid,
    ).toBe(true);
  });
});
