import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuditLogItem } from '../../lib/audit-api';
import type { Translate } from '../../lib/i18n/server-messages';
import {
  auditActionLabel,
  auditActorLabel,
  auditDetailRows,
  auditEntityLabel,
  auditSubject,
  dayBoundary,
  formatAuditTime,
  recentFromKey,
} from './audit-model';

const t: Translate = (text, params) =>
  Object.entries(params ?? {}).reduce(
    (result, [key, value]) => result.replace(`{${key}}`, String(value)),
    text,
  );
const UUID = '33333333-3333-4333-8333-333333333308';

function log(patch: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: 'log-1',
    entityType: 'MEMBER_PROFILE',
    entityId: UUID,
    action: 'UPDATE_PROFILE',
    before: null,
    after: null,
    actorId: 'acc-1',
    actor: { id: 'acc-1', accountCode: 'ACC00001' },
    reason: null,
    at: '2026-12-30T03:41:00.000Z',
    ...patch,
  };
}

describe('audit-model', () => {
  afterEach(() => vi.useRealTimers());

  it('giờ hôm nay, hôm qua, còn lại hiện đủ ngày', () => {
    const now = new Date(2026, 11, 30, 11, 0);
    expect(formatAuditTime(t, new Date(2026, 11, 30, 10, 41).toISOString(), now)).toBe(
      '10:41 hôm nay',
    );
    expect(formatAuditTime(t, new Date(2026, 11, 29, 16, 2).toISOString(), now)).toBe(
      '16:02 hôm qua',
    );
    expect(formatAuditTime(t, new Date(2026, 11, 20, 9, 15).toISOString(), now)).toBe(
      '20/12/2026 09:15',
    );
    expect(formatAuditTime(t, 'hỏng', now)).toBe('');
  });

  it('lấy tên người hoặc tên mục, không lấy mã nội bộ', () => {
    expect(auditSubject(log({ after: { fullName: 'Nguyễn Gia Bảo' } }))).toBe('Nguyễn Gia Bảo');
    expect(auditSubject(log({ before: { title: 'Giỗ tổ' }, after: { name: UUID } }))).toBe(
      'Giỗ tổ',
    );
    expect(auditSubject(log({ after: { profileId: UUID } }))).toBe('');
  });

  it('người thực hiện là Bạn, mã tài khoản hoặc Hệ thống', () => {
    expect(auditActorLabel(t, log(), 'acc-1')).toBe('Bạn');
    expect(auditActorLabel(t, log(), 'acc-2')).toBe('ACC00001');
    expect(auditActorLabel(t, log({ actorId: null, actor: null }), 'acc-2')).toBe('Hệ thống');
  });

  it('gọi tên được cả việc và nhóm mà thư viện chưa đặt tên', () => {
    expect(auditActionLabel('CREATE_EVENT')).toBe('Tạo sự kiện');
    expect(auditActionLabel('UPDATE_PROFILE')).toBe('Cập nhật hồ sơ thành viên');
    expect(auditEntityLabel('EVENT')).toBe('Sự kiện');
    expect(auditEntityLabel('BRANCH')).toBe('Chi phái');
  });

  it('chi tiết bỏ mã nội bộ, trường chưa đặt tên và giá trị lồng nhau', () => {
    const rows = auditDetailRows(
      log({
        before: { bio: 'Cũ', portraitMediaId: null, version: 1 },
        after: { bio: 'Mới', portraitMediaId: UUID, version: 2, title: UUID, status: 'RESOLVED' },
      }),
    );
    expect(rows.map((row) => [row.label, row.beforeText, row.afterText, row.changed])).toEqual([
      ['Tiểu sử', 'Cũ', 'Mới', true],
      ['Trạng thái', '—', 'Đã xử lý', true],
    ]);
  });

  it('chỉ đánh dấu dịch giá trị đã đổi sang nhãn, chữ người dùng nhập giữ nguyên', () => {
    const rows = auditDetailRows(
      log({
        before: { name: 'Chi', status: 'OPEN', gender: 'MALE', bio: null },
        after: { name: 'Chi', status: 'RESOLVED', gender: 'MALE', bio: 'Mới' },
      }),
    );
    const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
    expect(byKey.name).toMatchObject({
      beforeText: 'Chi',
      afterText: 'Chi',
      beforeMapped: false,
      afterMapped: false,
    });
    expect(byKey.status).toMatchObject({
      beforeText: 'Đang mở',
      afterText: 'Đã xử lý',
      beforeMapped: true,
      afterMapped: true,
    });
    expect(byKey.gender).toMatchObject({ afterText: 'Nam', afterMapped: true });
    expect(byKey.bio).toMatchObject({
      beforeText: '—',
      beforeMapped: true,
      afterText: 'Mới',
      afterMapped: false,
    });
  });

  it('7 ngày gần đây tính cả hôm nay, mốc giờ theo giờ Việt Nam', () => {
    expect(recentFromKey('2026-12-30')).toBe('2026-12-24');
    expect(recentFromKey('2027-01-02')).toBe('2026-12-27');
    expect(dayBoundary('2026-12-24', 'start')).toBe('2026-12-23T17:00:00.000Z');
    expect(dayBoundary('2026-12-30', 'end')).toBe('2026-12-30T16:59:59.999Z');
  });
});
