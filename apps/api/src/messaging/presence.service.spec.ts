import { MAX_SOCKETS_PER_USER, PresenceService } from './presence.service';

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    service = new PresenceService();
  });

  it('xử lý chuyển trạng thái online/offline chính xác khi mở nhiều tab', () => {
    expect(service.isOnline('acc-1')).toBe(false);

    expect(service.registerSocket('clan-1', 'acc-1', 'sock-1')).toEqual({
      becameOnline: true,
      count: 1,
    });
    expect(service.isOnline('acc-1')).toBe(true);

    expect(service.registerSocket('clan-1', 'acc-1', 'sock-2')).toEqual({
      becameOnline: false,
      count: 2,
    });

    expect(service.unregisterSocket('acc-1', 'sock-1')).toEqual({
      becameOffline: false,
      lastSeenAt: null,
      clanId: 'clan-1',
    });
    expect(service.isOnline('acc-1')).toBe(true);

    const last = service.unregisterSocket('acc-1', 'sock-2');
    expect(last.becameOffline).toBe(true);
    expect(last.clanId).toBe('clan-1');
    expect(last.lastSeenAt).toBeInstanceOf(Date);
    expect(service.isOnline('acc-1')).toBe(false);
  });

  it('cô lập danh sách tài khoản online theo từng clanId', () => {
    service.registerSocket('clan-1', 'acc-1', 's1');
    service.registerSocket('clan-2', 'acc-2', 's2');

    expect(service.getOnlineAccountIdsInClan('clan-1')).toEqual(['acc-1']);
    expect(service.getOnlineAccountIdsInClan('clan-2')).toEqual(['acc-2']);
  });

  it('giới hạn tối đa số socket đồng thời mỗi tài khoản', () => {
    for (let i = 0; i < MAX_SOCKETS_PER_USER; i += 1) {
      expect(service.canRegisterSocket('acc-1')).toBe(true);
      service.registerSocket('clan-1', 'acc-1', `sock-${i}`);
    }
    expect(service.canRegisterSocket('acc-1')).toBe(false);
    service.unregisterSocket('acc-1', 'sock-0');
    expect(service.canRegisterSocket('acc-1')).toBe(true);
  });
});
