import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { BlockService } from './block.service';
import { ChatMemberContext } from './chat-member.guard';

const ctx: ChatMemberContext = {
  accountId: 'acc-1',
  clanId: 'clan-1',
  profileId: 'prof-1',
  branchId: 'branch-1',
  fullName: 'A',
  isClanHead: false,
  headBranchIds: [],
};

describe('BlockService', () => {
  const prisma = {
    userBlock: {
      findMany: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
    memberProfile: {
      findFirst: jest.fn(),
    },
  };
  const media = {
    resolvePreferredSignedUrl: jest.fn().mockResolvedValue(null),
  };
  let service: BlockService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new BlockService(
      prisma as unknown as PrismaService,
      media as unknown as MediaService,
    );
  });

  it('chặn tự chặn chính mình', async () => {
    await expect(service.blockUser(ctx, 'acc-1')).rejects.toThrow(BadRequestException);
  });

  it('báo lỗi khi chặn người ngoài dòng họ', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue(null);
    await expect(service.blockUser(ctx, 'acc-other-clan')).rejects.toThrow(NotFoundException);
  });

  it('trả đúng trạng thái chặn hai chiều', async () => {
    prisma.userBlock.findMany.mockResolvedValue([{ blockerId: 'acc-2', blockedId: 'acc-1' }]);

    await expect(service.getBlockStatus('clan-1', 'acc-1', 'acc-2')).resolves.toEqual({
      isBlocked: true,
      blockedByMe: false,
      blockedByOther: true,
    });
  });

  it('chặn và bỏ chặn thành công', async () => {
    prisma.memberProfile.findFirst.mockResolvedValue({ id: 'prof-2' });
    prisma.userBlock.upsert.mockResolvedValue({});
    prisma.userBlock.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.blockUser(ctx, 'acc-2')).resolves.toEqual({ blocked: true });
    await expect(service.unblockUser(ctx, 'acc-2')).resolves.toEqual({ blocked: false });
  });
});
