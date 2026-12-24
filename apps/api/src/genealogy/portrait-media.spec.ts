import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { MediaKind, MediaStatus, Prisma } from '@prisma/client';
import { assertPortraitMediaValidInTx } from './profile.service';

describe('assertPortraitMediaValidInTx (Phase 3 security & uniqueness)', () => {
  const clanId = '11111111-1111-4111-8111-111111111111';
  const otherClanId = '99999999-9999-4999-8999-999999999999';
  const uploaderId = 'acc-uploader';
  const otherUserId = 'acc-other';
  const profileId = '22222222-2222-4222-8222-222222222222';
  const otherProfileId = '33333333-3333-4333-8333-333333333333';
  const mediaId = '44444444-4444-4444-8444-444444444444';

  function makeTx(asset: Record<string, unknown> | null, lockedRow?: Record<string, unknown> | null) {
    return {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue(
        lockedRow !== undefined ? (lockedRow ? [lockedRow] : []) : asset ? [asset] : [],
      ),
      mediaAsset: {
        findUnique: jest.fn().mockResolvedValue(asset),
        update: jest.fn().mockResolvedValue(asset),
      },
    } as unknown as Prisma.TransactionClient;
  }

  it('chấp nhận ảnh READY, IMAGE cùng dòng họ và chưa gắn hồ sơ khác', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId, currentProfileId: profileId }),
    ).resolves.toBeUndefined();
  });

  it('chấp nhận ảnh đang gắn với chính hồ sơ hiện tại (currentProfileId)', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: { id: profileId },
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId, currentProfileId: profileId }),
    ).resolves.toBeUndefined();
  });

  it('chặn 400 khi ảnh không tồn tại, PENDING, DELETED hoặc là VIDEO', async () => {
    await expect(assertPortraitMediaValidInTx(makeTx(null), clanId, mediaId)).rejects.toThrow(
      BadRequestException,
    );

    await expect(
      assertPortraitMediaValidInTx(
        makeTx({
          id: mediaId,
          clanId,
          uploaderId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.PENDING,
          profilePortrait: null,
        }),
        clanId,
        mediaId,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      assertPortraitMediaValidInTx(
        makeTx({
          id: mediaId,
          clanId,
          uploaderId,
          kind: MediaKind.IMAGE,
          status: MediaStatus.DELETED,
          profilePortrait: null,
        }),
        clanId,
        mediaId,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      assertPortraitMediaValidInTx(
        makeTx({
          id: mediaId,
          clanId,
          uploaderId,
          kind: MediaKind.VIDEO,
          status: MediaStatus.READY,
          profilePortrait: null,
        }),
        clanId,
        mediaId,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('chặn 403 khi dùng ảnh thuộc dòng họ khác (cross-clan IDOR)', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId: otherClanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('chặn 403 khi dùng ảnh cá nhân chưa gắn dòng họ (clanId = null) của tài khoản khác và tự gắn clanId cho chủ ảnh', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId: null,
      uploaderId: otherUserId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
      accountAvatar: null,
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId }),
    ).rejects.toThrow(ForbiddenException);
    expect(tx.mediaAsset.update).not.toHaveBeenCalled();

    // Cho phép nếu chính người tải ảnh sử dụng và gắn clanId để người duyệt xem được preview
    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId: otherUserId }),
    ).resolves.toBeUndefined();
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(tx.mediaAsset.update).toHaveBeenCalledWith({
      where: { id: mediaId },
      data: { clanId },
    });
  });

  it('chặn 409 Conflict khi ảnh đang được dùng làm ảnh đại diện tài khoản (Account.avatarMediaId)', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
      accountAvatar: { id: 'acc-someone' },
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, {
        uploaderId,
        currentProfileId: profileId,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('chặn 409 Conflict khi ảnh đã gắn cho một hồ sơ khác (tránh lỗi 500 P2002)', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: { id: otherProfileId },
      accountAvatar: null,
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, {
        uploaderId,
        currentProfileId: profileId,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('khóa dòng MediaAsset bằng lockMediaForAttach (FOR SHARE) và từ chối nếu bản ghi đã bị xóa đồng thời', async () => {
    const tx = makeTx(
      {
        id: mediaId,
        clanId,
        uploaderId,
        kind: MediaKind.IMAGE,
        status: MediaStatus.READY,
        profilePortrait: null,
        accountAvatar: null,
      },
      {
        id: mediaId,
        clanId,
        uploaderId,
        kind: MediaKind.IMAGE,
        status: MediaStatus.DELETED,
        storageKey: 'k',
        thumbnailKey: null,
      },
    );

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.$queryRaw).toHaveBeenCalled();
  });

  it('chặn 403 khi dùng ảnh cùng dòng họ nhưng do thành viên khác tải lên', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId: otherUserId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
      accountAvatar: null,
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('chặn 409 Conflict khi ảnh đang được đính kèm trong bài viết hoặc chứng từ (Attachment)', async () => {
    const tx = makeTx({
      id: mediaId,
      clanId,
      uploaderId,
      kind: MediaKind.IMAGE,
      status: MediaStatus.READY,
      profilePortrait: null,
      accountAvatar: null,
      _count: { attachments: 1 },
    });

    await expect(
      assertPortraitMediaValidInTx(tx, clanId, mediaId, { uploaderId }),
    ).rejects.toThrow(ConflictException);
  });
});
