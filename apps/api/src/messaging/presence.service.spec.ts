import { Logger } from '@nestjs/common';
import { PresenceStore } from './presence-store';
import { MAX_SOCKETS_PER_USER, PresenceService } from './presence.service';

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    service = new PresenceService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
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

  it('đồng bộ online/offline với PresenceStore và gộp kết quả nhiều instance', async () => {
    const store: jest.Mocked<PresenceStore> = {
      connect: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn().mockResolvedValue(undefined),
      setOnline: jest.fn().mockResolvedValue(undefined),
      setOffline: jest.fn().mockResolvedValue(undefined),
      getOnlineAccountIdsInClan: jest.fn().mockResolvedValue(['acc-remote', 'acc-local']),
      getLastSeenAt: jest.fn().mockResolvedValue(null),
    };

    const distributed = new PresenceService(store);
    await distributed.onModuleInit();
    expect(store.connect).toHaveBeenCalledTimes(1);

    distributed.registerSocket('clan-1', 'acc-local', 'sock-1');
    distributed.registerSocket('clan-1', 'acc-local', 'sock-2');
    expect(store.setOnline).toHaveBeenCalledTimes(1);
    expect(store.setOnline).toHaveBeenCalledWith('clan-1', 'acc-local', expect.any(String));

    const online = await distributed.getOnlineAccountIdsInClanAsync('clan-1');
    expect(online.sort()).toEqual(['acc-local', 'acc-remote']);

    distributed.unregisterSocket('acc-local', 'sock-1');
    expect(store.setOffline).not.toHaveBeenCalled();

    distributed.unregisterSocket('acc-local', 'sock-2');
    expect(store.setOffline).toHaveBeenCalledTimes(1);
    expect(store.setOffline).toHaveBeenCalledWith(
      'clan-1',
      'acc-local',
      expect.any(String),
      expect.any(Date),
    );

    await distributed.onModuleDestroy();
    expect(store.disconnect).toHaveBeenCalledTimes(1);
  });

  it('hạ cấp an toàn về bộ nhớ cục bộ khi PresenceStore ném lỗi', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const store: PresenceStore = {
      setOnline: jest.fn().mockRejectedValue(new Error('redis down')),
      setOffline: jest.fn().mockRejectedValue(new Error('redis down')),
      getOnlineAccountIdsInClan: jest.fn().mockRejectedValue(new Error('redis timeout')),
      getLastSeenAt: jest.fn().mockResolvedValue(null),
    };

    const distributed = new PresenceService(store);
    expect(() => distributed.registerSocket('clan-1', 'acc-1', 'sock-1')).not.toThrow();
    await expect(distributed.getOnlineAccountIdsInClanAsync('clan-1')).resolves.toEqual(['acc-1']);
    expect(() => distributed.unregisterSocket('acc-1', 'sock-1')).not.toThrow();
    await Promise.resolve();
  });
});
