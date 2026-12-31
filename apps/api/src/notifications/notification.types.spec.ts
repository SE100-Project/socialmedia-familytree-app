import { ProfileRequestType } from '@prisma/client';
import {
  buildNotificationContent,
  NOTIFICATION_TYPES,
  NotificationType,
} from './notification.types';

describe('buildNotificationContent', () => {
  it('mọi loại trong NOTIFICATION_TYPES đều không chứa mã # và đúng định dạng câu', () => {
    const allTypes = Object.values(NOTIFICATION_TYPES);
    expect(allTypes.length).toBeGreaterThan(0);

    for (const type of allTypes) {
      const content = buildNotificationContent(type);
      expect(content).not.toContain('#');
      expect(content).not.toContain('  ');
      expect(content).not.toContain(' .');
      expect(content.endsWith('.')).toBe(true);
    }

    for (const profileRequestType of Object.values(ProfileRequestType)) {
      for (const type of [
        NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
        NOTIFICATION_TYPES.PROFILE_REQUEST_ESCALATED,
        NOTIFICATION_TYPES.PROFILE_REQUEST_APPROVED,
        NOTIFICATION_TYPES.PROFILE_REQUEST_REJECTED,
      ]) {
        const content = buildNotificationContent(type, profileRequestType);
        expect(content).not.toContain('#');
        expect(content).not.toContain('  ');
        expect(content).not.toContain(' .');
        expect(content.endsWith('.')).toBe(true);
      }
    }
  });

  it('trả nguyên văn câu chuẩn (gồm loại đề nghị phả hệ và câu mặc định cho loại lạ)', () => {
    expect(buildNotificationContent(NOTIFICATION_TYPES.JOIN_REQUEST_CREATED)).toBe(
      'Có yêu cầu gia nhập mới đang chờ duyệt.',
    );
    expect(buildNotificationContent(NOTIFICATION_TYPES.CLAN_HEAD_TRANSFERRED)).toBe(
      'Quyền Trưởng họ đã được chuyển giao.',
    );
    expect(
      buildNotificationContent(
        NOTIFICATION_TYPES.PROFILE_REQUEST_CREATED,
        ProfileRequestType.ADD_CHILD,
      ),
    ).toBe('Có yêu cầu phả hệ (thêm con) đang chờ duyệt.');
    expect(buildNotificationContent('UNKNOWN_NOTIFICATION_TYPE' as NotificationType)).toBe(
      'Bạn có thông báo mới.',
    );
  });
});
