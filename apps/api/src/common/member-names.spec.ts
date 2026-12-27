import { MemberStatus } from '@prisma/client';
import {
  ANONYMOUS_MEMBER_NAME,
  formatMemberName,
  loadMemberNames,
  loadMemberNamesByClan,
} from './member-names';

function createMockPrisma(
  ownProfiles: Array<{ clanId: string; accountId: string; fullName: string; status: MemberStatus }>,
  links: Array<{
    clanId: string;
    accountId: string;
    profile: { fullName: string; status: MemberStatus };
  }>,
) {
  return {
    accountProfileLink: {
      findMany: jest.fn().mockResolvedValue(links),
    },
    memberProfile: {
      findMany: jest.fn().mockResolvedValue(ownProfiles),
    },
  } as unknown as Parameters<typeof loadMemberNames>[0];
}

describe('member-names helper', () => {
  it('formatMemberName che hồ sơ REMOVED thành Khuyết danh', () => {
    expect(formatMemberName({ fullName: 'Nguyễn Văn A', status: MemberStatus.ALIVE })).toBe(
      'Nguyễn Văn A',
    );
    expect(formatMemberName({ fullName: 'Nguyễn Văn B', status: MemberStatus.REMOVED })).toBe(
      ANONYMOUS_MEMBER_NAME,
    );
  });

  it('loadMemberNames bỏ qua truy vấn DB khi danh sách accountIds rỗng', async () => {
    const prisma = createMockPrisma([], []);
    const result = await loadMemberNames(prisma, 'clan-1', []);
    expect(result.size).toBe(0);
    expect(prisma.accountProfileLink.findMany).not.toHaveBeenCalled();
    expect(prisma.memberProfile.findMany).not.toHaveBeenCalled();
  });

  it('loadMemberNames ưu tiên AccountProfileLink hơn MemberProfile.accountId cũ', async () => {
    const prisma = createMockPrisma(
      [
        { clanId: 'clan-1', accountId: 'acc-1', fullName: 'Tên Cũ', status: MemberStatus.ALIVE },
        { clanId: 'clan-1', accountId: 'acc-2', fullName: 'Đã Xóa', status: MemberStatus.REMOVED },
      ],
      [
        {
          clanId: 'clan-1',
          accountId: 'acc-1',
          profile: { fullName: 'Tên Liên Kết', status: MemberStatus.ALIVE },
        },
      ],
    );

    const names = await loadMemberNames(prisma, 'clan-1', ['acc-1', 'acc-1', 'acc-2']);
    expect(names.get('acc-1')).toBe('Tên Liên Kết');
    expect(names.get('acc-2')).toBe(ANONYMOUS_MEMBER_NAME);
    expect(prisma.memberProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { clanId: 'clan-1', accountId: { in: ['acc-1', 'acc-2'] } },
      }),
    );
  });

  it('loadMemberNamesByClan trả về Map khóa clanId:accountId và bỏ qua khi rỗng', async () => {
    const emptyPrisma = createMockPrisma([], []);
    expect((await loadMemberNamesByClan(emptyPrisma, [], ['acc-1'])).size).toBe(0);
    expect(emptyPrisma.accountProfileLink.findMany).not.toHaveBeenCalled();

    const prisma = createMockPrisma(
      [{ clanId: 'clan-1', accountId: 'acc-1', fullName: 'A ở họ 1', status: MemberStatus.ALIVE }],
      [
        {
          clanId: 'clan-2',
          accountId: 'acc-1',
          profile: { fullName: 'A ở họ 2', status: MemberStatus.REMOVED },
        },
      ],
    );

    const names = await loadMemberNamesByClan(prisma, ['clan-1', 'clan-2'], ['acc-1']);
    expect(names.get('clan-1:acc-1')).toBe('A ở họ 1');
    expect(names.get('clan-2:acc-1')).toBe(ANONYMOUS_MEMBER_NAME);
  });
});
