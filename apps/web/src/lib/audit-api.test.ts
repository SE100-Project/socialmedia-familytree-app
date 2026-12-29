import { describe, expect, it } from 'vitest';
import { sanitizeUiMessage } from './api';
import {
  buildAuditDiffRows,
  CLAN_ACTION_OPTIONS,
  formatActionLabel,
  formatAuditValue,
  formatEntityTypeLabel,
  TECH_ACTION_OPTIONS,
} from './audit-api';

describe('audit-api & sanitizeUiMessage', () => {
  it('loại bỏ mã UC/BR/FR/NFR và thuật ngữ kỹ thuật khỏi thông báo lỗi', () => {
    expect(
      sanitizeUiMessage('Bạn không có quyền tra cứu nhật ký thay đổi (UC-40)'),
    ).toBe('Bạn không có quyền tra cứu nhật ký thay đổi');
    expect(
      sanitizeUiMessage('Kỹ thuật viên (TECH_SUPPORT) không được lọc chi nhánh (NFR-01).'),
    ).toBe('Kỹ thuật viên không được lọc chi nhánh.');
    expect(
      sanitizeUiMessage('Người duyệt không được tự duyệt (BR-12 / UC-05)'),
    ).toBe('Người duyệt không được tự duyệt');
  });

  it('dịch nhãn đối tượng, thao tác và giá trị thay đổi sang tiếng Việt thân thiện', () => {
    expect(formatEntityTypeLabel('ROLE_ASSIGNMENT')).toBe('Phân quyền quản lý');
    expect(formatEntityTypeLabel('ACCOUNT')).toBe('Tài khoản');
    expect(formatActionLabel('LOCK_ACCOUNT')).toBe('Khóa tài khoản');
    expect(formatActionLabel('APPROVE_JOIN_REQUEST')).toBe('Phê duyệt yêu cầu gia nhập');
    expect(formatAuditValue('[REDACTED]')).toBe('Đã ẩn để bảo mật');
    expect(formatAuditValue('DECEASED')).toBe('Đã mất');
    expect(formatAuditValue('BRANCH_HEAD')).toBe('Trưởng chi');
    expect(formatAuditValue('2020-05-12T00:00:00.000Z')).toBe('12/05/2020');
    expect(formatAuditValue('2020-05-12T08:30:00.000Z')).toMatch(/\d{2}:\d{2}/);
    expect(formatEntityTypeLabel('FUND_TRANSACTION')).toBe('Giao dịch sổ quỹ');
    expect(formatActionLabel('TRANSFER_CLAN_HEAD')).toBe('Chuyển giao quyền Trưởng họ');
    expect(formatActionLabel('SUPPORT_PROFILE_CORRECTION')).toBe(
      'Sửa hồ sơ Đã mất theo phiếu hỗ trợ',
    );
  });

  it('ẩn các trường ID kỹ thuật trong bảng đối chiếu trước/sau', () => {
    const rows = buildAuditDiffRows(
      { id: 'u1', clanId: 'c1', status: 'ACTIVE', fullName: 'Nguyễn Văn A' },
      { id: 'u1', clanId: 'c1', status: 'LOCKED', fullName: 'Nguyễn Văn A' },
    );
    expect(rows.map((r) => r.key)).toEqual(['status', 'fullName']);
    expect(rows[0]).toMatchObject({
      label: 'Trạng thái',
      beforeText: 'Đang hoạt động',
      afterText: 'Đã khóa',
      changed: true,
    });
  });

  it('mọi mã action trong bộ lọc Nhật ký đều khớp ACTION_LABELS và dùng CREATE_SUPPORT_TICKET', () => {
    const clanValues = CLAN_ACTION_OPTIONS.map((opt) => opt.value).filter(Boolean);
    const techValues = TECH_ACTION_OPTIONS.map((opt) => opt.value).filter(Boolean);
    expect(clanValues).toContain('CREATE_SUPPORT_TICKET');
    expect(clanValues).not.toContain('SUPPORT_TICKET_CREATED');
    for (const action of [...clanValues, ...techValues]) {
      expect(formatActionLabel(action)).not.toBe('Cập nhật dữ liệu');
      expect(formatActionLabel(action)).not.toBe(action);
    }
  });
});
