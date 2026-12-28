import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BranchView,
  CreateJoinRequestResponse,
  JoinRequestInboxItem,
  MemberProfile,
  Relationship,
} from '../lib/genealogy-api';
import type { Me } from '../lib/me';
import { MAX_VIDEO_SIZE_BYTES, mediaApi, validatePostMediaFile } from '../lib/media-api';
import { mockApi, resetMockDb } from './handlers';

describe('Web Mock API - Stage 1 Vertical Flow (UC-01, UC-02, UC-07, UC-08, UC-10)', () => {
  beforeEach(() => {
    resetMockDb();
  });

  it('đăng nhập bằng identifier, lấy /auth/me, kiểm soát phân quyền chi và khóa lạc quan 409', async () => {
    const loginHead = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
    });
    const headToken = loginHead.accessToken;

    const me = await mockApi<Me>('/auth/me', {}, headToken);
    expect(me.profileId).toBeTruthy();
    expect(me.roles[0]?.type).toBe('CLAN_HEAD');

    const newBranch = await mockApi<BranchView>(
      '/branches',
      { method: 'POST', body: JSON.stringify({ name: 'Chi Ba' }) },
      headToken,
    );
    expect(newBranch.name).toBe('Chi Ba');

    // Trưởng chi không được tạo chi mới -> 403
    const loginBranchHead = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000002', password: 'Dev@123456' }),
    });
    await expect(
      mockApi(
        '/branches',
        { method: 'POST', body: JSON.stringify({ name: 'Chi Lậu' }) },
        loginBranchHead.accessToken,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // Tạo hồ sơ, cập nhật thành công và chặn xung đột 409
    const created = await mockApi<MemberProfile>(
      '/profiles',
      {
        method: 'POST',
        body: JSON.stringify({
          branchId: newBranch.id,
          fullName: 'Nguyễn Minh Đức',
          gender: 'MALE',
          generation: 3,
        }),
      },
      headToken,
    );

    const updated = await mockApi<MemberProfile>(
      `/profiles/${created.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          expectedUpdatedAt: created.updatedAt,
          bio: 'Thành viên Chi Ba',
        }),
      },
      headToken,
    );
    expect(updated.bio).toBe('Thành viên Chi Ba');

    await expect(
      mockApi(
        `/profiles/${created.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ expectedUpdatedAt: created.updatedAt, fullName: 'Cũ' }),
        },
        headToken,
      ),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('cho phép khởi tạo dòng họ khi hệ thống trống (UC-07) và chặn vòng tổ tiên (UC-10)', async () => {
    resetMockDb({ emptyClan: true });

    const { accessToken } = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
    });

    const init = await mockApi<{
      clan: { id: string; clanCode: string };
      ancestorProfile: MemberProfile;
      creatorProfile: MemberProfile;
    }>(
      '/clans',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Dòng họ Đặng',
          clanCode: 'CLAN-DANG-99',
          ancestor: { fullName: 'Đặng Cụ Tổ', gender: 'MALE', status: 'DECEASED' },
          creator: { fullName: 'Đặng Đăng Khoa', gender: 'MALE', generation: 2 },
        }),
      },
      accessToken,
    );
    expect(init.clan.clanCode).toBe('CLAN-DANG-99');

    const edge = await mockApi<Relationship>(
      '/relationships',
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'PARENT_CHILD',
          fromId: init.ancestorProfile.id,
          toId: init.creatorProfile.id,
        }),
      },
      accessToken,
    );
    expect(edge.active).toBe(true);

    // Chặn vòng lặp tổ tiên ngược lại
    await expect(
      mockApi(
        '/relationships',
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'PARENT_CHILD',
            fromId: init.creatorProfile.id,
            toId: init.ancestorProfile.id,
          }),
        },
        accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('POST /auth/logout trong chế độ mock thu hồi token hiện tại và từ chối dùng lại (401)', async () => {
    const { accessToken } = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
    });

    await expect(mockApi<Me>('/auth/me', {}, accessToken)).resolves.toMatchObject({
      phone: '0901000001',
    });

    await expect(
      mockApi<{ success: boolean }>('/auth/logout', { method: 'POST' }, accessToken),
    ).resolves.toMatchObject({ success: true });

    await expect(mockApi('/auth/me', {}, accessToken)).rejects.toMatchObject({ status: 401 });
  });

  it('cho phép gửi yêu cầu xin gia nhập (UC-04), chặn trùng 409 và tự hủy khi còn PENDING', async () => {
    const { accessToken } = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
    });

    await expect(
      mockApi(
        '/join-requests',
        {
          method: 'POST',
          body: JSON.stringify({ kind: 'BY_CLAN_CODE', referenceCode: 'CLAN-KHONG-TON-TAI' }),
        },
        accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Thiếu quan hệ/vai vế khai báo (FR-04, FR-05) -> 400 cho cả hai phương thức, kể cả toàn khoảng trắng
    for (const payload of [
      { kind: 'BY_CLAN_CODE', referenceCode: 'CLAN-NGUYEN-DG' },
      { kind: 'BY_ACCOUNT_CODE', referenceCode: 'ACC00001', declaredRelation: '   ' },
    ]) {
      await expect(
        mockApi('/join-requests', { method: 'POST', body: JSON.stringify(payload) }, accessToken),
      ).rejects.toMatchObject({ status: 400 });
    }

    const created = await mockApi<CreateJoinRequestResponse>(
      '/join-requests',
      {
        method: 'POST',
        body: JSON.stringify({
          kind: 'BY_CLAN_CODE',
          referenceCode: 'CLAN-NGUYEN-DG',
          declaredRelation: 'Cháu nội',
        }),
      },
      accessToken,
    );
    expect(created.data.status).toBe('PENDING');
    expect(created.data.referenceCode).toBe('CLAN-NGUYEN-DG');
    expect(created.routing.routedToRole).toBe('CLAN_HEAD');

    // Chặn gửi trùng khi còn yêu cầu PENDING -> 409
    await expect(
      mockApi(
        '/join-requests',
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'BY_ACCOUNT_CODE',
            referenceCode: 'ACC00001',
            declaredRelation: 'Con trai',
          }),
        },
        accessToken,
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Hủy yêu cầu khi còn PENDING thành công
    const cancelled = await mockApi<{ success: boolean; message: string }>(
      `/join-requests/${created.data.id}/cancel`,
      { method: 'POST' },
      accessToken,
    );
    expect(cancelled.success).toBe(true);

    // Hủy lại lần nữa -> 400
    await expect(
      mockApi(`/join-requests/${created.data.id}/cancel`, { method: 'POST' }, accessToken),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('cho phép Trưởng họ duyệt hộp yêu cầu, bắt buộc lý do từ chối và liên kết hồ sơ khi chấp thuận', async () => {
    const newMemberLogin = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
    });
    const headLogin = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
    });

    const createRequest = () =>
      mockApi<CreateJoinRequestResponse>(
        '/join-requests',
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'BY_CLAN_CODE',
            referenceCode: 'CLAN-NGUYEN-DG',
            declaredRelation: 'Cháu nội',
          }),
        },
        newMemberLogin.accessToken,
      );

    const rejectedRequest = await createRequest();
    const myRequests = await mockApi<Array<{ id: string; status: string }>>(
      '/join-requests/me',
      {},
      newMemberLogin.accessToken,
    );
    expect(myRequests.some((request) => request.id === rejectedRequest.data.id)).toBe(true);

    const pending = await mockApi<{ items: JoinRequestInboxItem[]; nextCursor: string | null }>(
      '/join-requests?status=PENDING',
      {},
      headLogin.accessToken,
    );
    expect(pending.items.some((request) => request.id === rejectedRequest.data.id)).toBe(true);

    await expect(
      mockApi(
        `/join-requests/${rejectedRequest.data.id}/reject`,
        { method: 'POST', body: JSON.stringify({ reason: '   ' }) },
        headLogin.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      mockApi(
        `/join-requests/${rejectedRequest.data.id}/reject`,
        { method: 'POST', body: JSON.stringify({ reason: 'Không xác minh được quan hệ' }) },
        headLogin.accessToken,
      ),
    ).resolves.toMatchObject({ success: true });

    const approvedRequest = await createRequest();
    // Không chọn hồ sơ và không có dữ liệu hồ sơ mới -> 400 (không tự đoán tên/giới tính)
    await expect(
      mockApi(
        `/join-requests/${approvedRequest.data.id}/approve`,
        { method: 'POST', body: JSON.stringify({}) },
        headLogin.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });
    // Hồ sơ mới thiếu giới tính -> 400
    await expect(
      mockApi(
        `/join-requests/${approvedRequest.data.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ newProfileData: { fullName: 'Nguyễn Văn Mới' } }),
        },
        headLogin.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });
    // Không cho liên kết với hồ sơ DECEASED (Thủy tổ) -> 400
    await expect(
      mockApi(
        `/join-requests/${approvedRequest.data.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ profileId: '33333333-3333-4333-8333-333333333301' }),
        },
        headLogin.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Không tồn tại profileId -> 404
    await expect(
      mockApi(
        `/join-requests/${approvedRequest.data.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({ profileId: '99999999-9999-4999-8999-000000000000' }),
        },
        headLogin.accessToken,
      ),
    ).rejects.toMatchObject({ status: 404 });

    // Liên kết hồ sơ ALIVE chưa có chủ thành công
    const approval = await mockApi<{ success: boolean; profileId: string }>(
      `/join-requests/${approvedRequest.data.id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ profileId: '33333333-3333-4333-8333-333333333308' }),
      },
      headLogin.accessToken,
    );
    expect(approval.success).toBe(true);
    expect(await mockApi<Me>('/auth/me', {}, newMemberLogin.accessToken)).toMatchObject({
      profileId: approval.profileId,
    });
  });

  it.each(['/auth/change-password', '/auth/totp/setup', '/auth/totp/verify-setup'])(
    'chặn tài khoản bị khóa tại %s',
    async (path) => {
      resetMockDb({ lockedAccountId: 'acc-thanh-vien' });
      await expect(
        mockApi(path, { method: 'POST' }, 'mock-token:acc-thanh-vien'),
      ).rejects.toMatchObject({ status: 401 });
    },
  );

  it('chỉ chấp nhận mã khôi phục mới nhất của tài khoản demo', async () => {
    const issue = () =>
      mockApi<{ resetToken: string }>('/auth/forgot-password/verify-totp', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000003', code: '123456' }),
      });
    const first = await issue();
    const second = await issue();
    const reset = (resetToken: string) =>
      mockApi('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ resetToken, newPassword: 'Example@123' }),
      });
    await expect(reset(first.resetToken)).rejects.toMatchObject({ status: 400 });
    await expect(reset(second.resetToken)).resolves.toMatchObject({ success: true });
  });

  it('hỗ trợ đổi mật khẩu, thiết lập/xác minh TOTP và khôi phục mật khẩu (UC-03)', async () => {
    const login = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000003', password: 'Dev@123456' }),
    });

    await expect(
      mockApi(
        '/auth/change-password',
        {
          method: 'POST',
          body: JSON.stringify({ oldPassword: 'SaiMatKhau', newPassword: 'NewPass@123' }),
        },
        login.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    const changed = await mockApi<{ success: boolean }>(
      '/auth/change-password',
      {
        method: 'POST',
        body: JSON.stringify({ oldPassword: 'Dev@123456', newPassword: 'NewPass@123' }),
      },
      login.accessToken,
    );
    expect(changed.success).toBe(true);

    for (const currentPassword of ['', 'Dev@123456']) {
      await expect(
        mockApi(
          '/auth/totp/setup',
          { method: 'POST', body: JSON.stringify({ currentPassword }) },
          login.accessToken,
        ),
      ).rejects.toMatchObject({ status: 400 });
    }

    const setup = await mockApi<{ secret: string; uri: string }>(
      '/auth/totp/setup',
      { method: 'POST', body: JSON.stringify({ currentPassword: 'NewPass@123' }) },
      login.accessToken,
    );
    expect(setup.secret).toBeTruthy();
    expect(setup.uri.startsWith('otpauth://totp/')).toBe(true);
    await expect(
      mockApi(
        '/auth/totp/verify-setup',
        {
          method: 'POST',
          body: JSON.stringify({ code: '000000' }),
        },
        login.accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    const verified = await mockApi<{ success: boolean }>(
      '/auth/totp/verify-setup',
      { method: 'POST', body: JSON.stringify({ code: '123456' }) },
      login.accessToken,
    );
    expect(verified.success).toBe(true);

    const forgot = await mockApi<{ resetToken: string }>('/auth/forgot-password/verify-totp', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000003', code: '654321' }),
    });
    expect(forgot.resetToken).toBeTruthy();

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      await expect(
        mockApi('/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({ resetToken: forgot.resetToken, newPassword: 'Other@12345' }),
        }),
      ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('hết hạn') });
    } finally {
      clock.mockRestore();
    }

    // Token không hợp lệ -> 400
    await expect(
      mockApi('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ resetToken: 'expired-token', newPassword: 'Reset@12345' }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    const reset = await mockApi<{ success: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ resetToken: forgot.resetToken, newPassword: 'Reset@12345' }),
    });
    expect(reset.success).toBe(true);
    await expect(
      mockApi('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ resetToken: forgot.resetToken, newPassword: 'Other@12345' }),
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      mockApi('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000003', password: 'Reset@12345' }),
      }),
    ).resolves.toHaveProperty('accessToken');
  });

  it('hỗ trợ đăng ký 2 bước qua mã xác minh OTP 6 số và chặn SĐT trùng hoặc mã sai', async () => {
    await expect(
      mockApi('/auth/register/request-otp', {
        method: 'POST',
        body: JSON.stringify({
          displayName: 'Trùng Số',
          phone: '0901000001',
          password: 'Password@123',
        }),
      }),
    ).rejects.toMatchObject({ status: 409 });

    const challenge = await mockApi<{
      challengeToken: string;
      channel: string;
      maskedTarget: string;
      devOtp?: string;
    }>('/auth/register/request-otp', {
      method: 'POST',
      body: JSON.stringify({
        displayName: 'Nguyễn Văn OTP',
        phone: '0988777666',
        email: 'vanotp@giapha.vn',
        password: 'Password@123',
      }),
    });

    expect(challenge.channel).toBe('EMAIL');
    expect(challenge.maskedTarget).toContain('***@giapha.vn');
    expect(challenge.devOtp).toMatch(/^\d{6}$/);

    await expect(
      mockApi('/auth/register/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          challengeToken: challenge.challengeToken,
          code: '000000',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    const created = await mockApi<{ accountCode: string; displayName: string; phone: string }>(
      '/auth/register/verify-otp',
      {
        method: 'POST',
        body: JSON.stringify({
          challengeToken: challenge.challengeToken,
          code: challenge.devOtp,
        }),
      },
    );
    expect(created.accountCode).toMatch(/^ACC/);
    expect(created.displayName).toBe('Nguyễn Văn OTP');
    expect(created.phone).toBe('0988777666');

    const login = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0988777666', password: 'Password@123' }),
    });
    expect(login.accessToken).toBeTruthy();
  });

  it('phân trang bình luận bài viết GET /posts/:id/comments trả { items, nextCursor } đồng bộ hợp đồng API (UC-21 / B3-05)', async () => {
    const loginHead = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
    });
    const token = loginHead.accessToken;

    await mockApi(
      '/posts/mock-post-1/comments',
      { method: 'POST', body: JSON.stringify({ content: 'Bình luận thêm trang 2' }) },
      token,
    );

    const page1 = await mockApi<{
      items: Array<{ id: string; content: string }>;
      nextCursor: string | null;
    }>('/posts/mock-post-1/comments?limit=1', {}, token);
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).toBe(page1.items[0]?.id);

    const page2 = await mockApi<{
      items: Array<{ id: string; content: string }>;
      nextCursor: string | null;
    }>(
      `/posts/mock-post-1/comments?limit=1&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      {},
      token,
    );
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.content).toBe('Bình luận thêm trang 2');
    expect(page2.nextCursor).toBeNull();
  });

  it('ánh xạ author.avatarUrl trong summarizeFeedPost và authorAvatarUrl trong GET/POST /posts/:id/comments ở mock mode', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true');
    const mockDataUrl = 'data:image/png;base64,YWJj';
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = mockDataUrl;
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);
    try {
      const loginHead = await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
      });
      const token = loginHead.accessToken;

      const fakeFile = new File(['avatar-bytes'], 'avatar.png', { type: 'image/png' });
      const uploaded = await mediaApi.uploadImage(fakeFile, 'AVATAR');

      const updated = await mockApi<{ data: { avatarUrl: string | null } }>(
        '/auth/me/avatar',
        { method: 'PATCH', body: JSON.stringify({ mediaId: uploaded.id }) },
        token,
      );
      expect(updated.data.avatarUrl).toBe(mockDataUrl);

      const posts = await mockApi<{
        items: Array<{ id: string; author: { id: string; avatarUrl: string | null } }>;
      }>('/posts', {}, token);
      const headPost = posts.items.find((p) => p.id === 'mock-post-1');
      expect(headPost?.author.avatarUrl).toBe(mockDataUrl);

      const createdComment = await mockApi<{
        id: string;
        authorAvatarUrl: string | null;
      }>(
        '/posts/mock-post-1/comments',
        { method: 'POST', body: JSON.stringify({ content: 'Bình luận có avatar' }) },
        token,
      );
      expect(createdComment.authorAvatarUrl).toBe(mockDataUrl);

      const commentsPage = await mockApi<{
        items: Array<{ id: string; authorAvatarUrl: string | null }>;
      }>('/posts/mock-post-1/comments?limit=10', {}, token);
      const found = commentsPage.items.find((c) => c.id === createdComment.id);
      expect(found?.authorAvatarUrl).toBe(mockDataUrl);

      await mockApi(
        '/auth/me/avatar',
        { method: 'PATCH', body: JSON.stringify({ mediaId: null }) },
        token,
      );
      const postsAfterRemove = await mockApi<{
        items: Array<{ id: string; author: { id: string; avatarUrl: string | null } }>;
      }>('/posts', {}, token);
      expect(postsAfterRemove.items.find((p) => p.id === 'mock-post-1')?.author.avatarUrl).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('validatePostMediaFile và mock POST /posts hỗ trợ kết hợp ảnh + tối đa 1 video', async () => {
    vi.stubEnv('VITE_USE_MOCK', 'true');
    class MockFileReader {
      result: string | ArrayBuffer | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,MOCKIMG';
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);
    // happy-dom có <video> và URL.createObjectURL nhưng không phát loadedmetadata/error -> tránh chờ timeout 5s
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = origCreateElement(tag);
      if (tag === 'video') {
        queueMicrotask(() => el.onerror?.(new Event('error')));
      }
      return el;
    }) as typeof document.createElement);
    try {
      const okImg = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
      const okVideo = new File(['vid'], 'clip.mp4', { type: 'video/mp4' });
      const badType = new File(['doc'], 'notes.pdf', { type: 'application/pdf' });
      const hugeVideo = {
        name: 'big.mp4',
        type: 'video/mp4',
        size: MAX_VIDEO_SIZE_BYTES + 1,
      } as File;

      expect(validatePostMediaFile(okImg)).toBeNull();
      expect(validatePostMediaFile(okVideo)).toBeNull();
      expect(validatePostMediaFile(badType)).toBeTruthy();
      expect(validatePostMediaFile(hugeVideo)).toBeTruthy();

      const loginHead = await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
      });
      const token = loginHead.accessToken;

      const uploadedImg = await mediaApi.uploadPostMedia(okImg);
      const uploadedVid1 = await mediaApi.uploadPostMedia(okVideo);
      const uploadedVid2 = await mediaApi.uploadPostMedia(
        new File(['vid2'], 'clip2.webm', { type: 'video/webm' }),
      );

      // Kết hợp ảnh + 1 video thành công
      const created = await mockApi<{
        id: string;
        mediaCount: number;
        media: Array<{ kind: string; caption: string | null; sortOrder: number }>;
      }>(
        '/posts',
        {
          method: 'POST',
          body: JSON.stringify({
            content: 'Bài đăng có cả ảnh và video',
            mediaItems: [
              { mediaId: uploadedImg.id, caption: 'Ảnh gia đình', sortOrder: 0 },
              { mediaId: uploadedVid1.id, caption: 'Video chúc Tết', sortOrder: 1 },
            ],
          }),
        },
        token,
      );
      expect(created.mediaCount).toBe(2);
      expect(created.media.map((m) => m.kind)).toEqual(['IMAGE', 'VIDEO']);
      expect(created.media[0].caption).toBe('Ảnh gia đình');
      expect(created.media[1].caption).toBe('Video chúc Tết');

      // Quá 1 video -> 400
      await expect(
        mockApi(
          '/posts',
          {
            method: 'POST',
            body: JSON.stringify({
              content: 'Bài đăng 2 video',
              mediaItems: [
                { mediaId: uploadedVid1.id },
                { mediaId: uploadedVid2.id },
              ],
            }),
          },
          token,
        ),
      ).rejects.toMatchObject({ status: 400 });
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it('mô phỏng đúng luật placement khi duyệt gia nhập (400 thiếu placement, 403 người thân chi khác, escalate, CONNECT/UNDETERMINED)', async () => {
    const headToken = (
      await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
      })
    ).accessToken;
    const branchHeadToken = (
      await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000002', password: 'Dev@123456' }),
      })
    ).accessToken;
    const newUserToken = (
      await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
      })
    ).accessToken;

    // Xin gia nhập bằng mã tài khoản Trưởng Chi Trưởng -> định tuyến Chi Trưởng
    const jr = await mockApi<CreateJoinRequestResponse>(
      '/join-requests',
      {
        method: 'POST',
        body: JSON.stringify({
          kind: 'BY_ACCOUNT_CODE',
          referenceCode: 'ACC00002',
          relationKind: 'CHILD_OF',
        }),
      },
      newUserToken,
    );
    expect(jr.routing.routedToRole).toBe('BRANCH_HEAD');

    // Duyệt hồ sơ mới thiếu placement -> 400
    await expect(
      mockApi(
        `/join-requests/${jr.data.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({
            newProfileData: { fullName: 'Nguyễn Minh An', gender: 'MALE' },
          }),
        },
        branchHeadToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Trưởng chi chọn người thân thuộc Chi Thứ (33333333-...-3307) -> 403
    await expect(
      mockApi(
        `/join-requests/${jr.data.id}/approve`,
        {
          method: 'POST',
          body: JSON.stringify({
            newProfileData: { fullName: 'Nguyễn Minh An', gender: 'MALE' },
            placement: {
              mode: 'CONNECT',
              relation: 'CHILD_OF',
              relativeProfileId: '33333333-3333-4333-8333-333333333307',
            },
          }),
        },
        branchHeadToken,
      ),
    ).rejects.toMatchObject({ status: 403 });

    // Trưởng chi chuyển cấp lên Trưởng họ -> Trưởng họ duyệt UNDETERMINED thành công -> viewerPlacement = WAITING
    await expect(
      mockApi(
        `/join-requests/${jr.data.id}/escalate`,
        { method: 'POST', body: JSON.stringify({ reason: 'Người thân thuộc chi khác' }) },
        branchHeadToken,
      ),
    ).resolves.toMatchObject({ success: true });

    const approved = await mockApi<{ success: boolean; placed: boolean; profileId: string }>(
      `/join-requests/${jr.data.id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({
          newProfileData: { fullName: 'Nguyễn Minh An', gender: 'MALE' },
          placement: { mode: 'UNDETERMINED' },
        }),
      },
      headToken,
    );
    expect(approved.success).toBe(true);
    expect(approved.placed).toBe(false);

    const treeForNewMember = await mockApi<{ viewerPlacement: string; unconnectedCount: number }>(
      '/tree?depth=2',
      {},
      newUserToken,
    );
    expect(treeForNewMember.viewerPlacement).toBe('WAITING');
    expect(treeForNewMember.unconnectedCount).toBe(1);

    // Thành viên thường gọi /tree/unplaced -> 403
    await expect(mockApi('/tree/unplaced', {}, newUserToken)).rejects.toMatchObject({ status: 403 });

    // Trưởng họ thấy hồ sơ chờ trong /tree/unplaced
    const unplaced = await mockApi<{ items: Array<{ id: string }> }>(
      '/tree/unplaced',
      {},
      headToken,
    );
    expect(unplaced.items.some((i) => i.id === approved.profileId)).toBe(true);
  });

  it('mô phỏng POST /relationships/place: 409 hồ sơ đã có vị trí, 403 ngoài phạm vi, DIRECT vs REQUEST', async () => {
    const headToken = (
      await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000001', password: 'Dev@123456' }),
      })
    ).accessToken;
    const branchHeadToken = (
      await mockApi<{ accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: '0901000002', password: 'Dev@123456' }),
      })
    ).accessToken;

    // 409 khi hồ sơ đã có vị trí trên cây (Nguyễn Gia Bảo ...3308)
    await expect(
      mockApi(
        '/relationships/place',
        {
          method: 'POST',
          body: JSON.stringify({
            profileId: '33333333-3333-4333-8333-333333333308',
            relation: 'CHILD_OF',
            relativeProfileId: '33333333-3333-4333-8333-333333333305',
            reason: 'Thử nối hồ sơ đã có vị trí',
          }),
        },
        headToken,
      ),
    ).rejects.toMatchObject({ status: 409 });

    // Tạo 1 hồ sơ chưa có vị trí ở Chi Trưởng (có Trưởng chi khác Trưởng họ) -> Trưởng họ nối với người thân cùng Chi Trưởng -> REQUEST
    const waitingBranch1 = await mockApi<MemberProfile>(
      '/profiles',
      {
        method: 'POST',
        body: JSON.stringify({
          branchId: '22222222-2222-4222-8222-222222222201',
          fullName: 'Nguyễn Chờ Chi Trưởng',
          gender: 'MALE',
        }),
      },
      headToken,
    );

    const requestRes = await mockApi<{ mode: string; requestId?: string }>(
      '/relationships/place',
      {
        method: 'POST',
        body: JSON.stringify({
          profileId: waitingBranch1.id,
          relation: 'CHILD_OF',
          relativeProfileId: '33333333-3333-4333-8333-333333333305',
          reason: 'Nối vào Chi Trưởng có Trưởng chi duyệt',
        }),
      },
      headToken,
    );
    expect(requestRes.mode).toBe('REQUEST');
    expect(requestRes.requestId).toBeTruthy();

    // Tạo 1 hồ sơ chưa có vị trí ở Chi Thứ (chưa có Trưởng chi) -> Trưởng chi Chi Trưởng gọi -> 403; Trưởng họ gọi -> DIRECT
    const waitingBranch2 = await mockApi<MemberProfile>(
      '/profiles',
      {
        method: 'POST',
        body: JSON.stringify({
          branchId: '22222222-2222-4222-8222-222222222202',
          fullName: 'Nguyễn Chờ Chi Thứ',
          gender: 'MALE',
        }),
      },
      headToken,
    );

    await expect(
      mockApi(
        '/relationships/place',
        {
          method: 'POST',
          body: JSON.stringify({
            profileId: waitingBranch2.id,
            relation: 'CHILD_OF',
            relativeProfileId: '33333333-3333-4333-8333-333333333307',
            reason: 'Trưởng chi khác cố nối',
          }),
        },
        branchHeadToken,
      ),
    ).rejects.toMatchObject({ status: 403 });

    const directRes = await mockApi<{ mode: string }>(
      '/relationships/place',
      {
        method: 'POST',
        body: JSON.stringify({
          profileId: waitingBranch2.id,
          relation: 'CHILD_OF',
          relativeProfileId: '33333333-3333-4333-8333-333333333307',
          reason: 'Chi Thứ chưa có Trưởng chi, Trưởng họ nối trực tiếp',
        }),
      },
      headToken,
    );
    expect(directRes.mode).toBe('DIRECT');
  });

  it('mô phỏng POST /clans hỗ trợ CHILD, DESCENDANT với intermediates và trả 400 khi gửi sai intermediates', async () => {
    resetMockDb({ emptyClan: true });
    const { accessToken } = await mockApi<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: '0901000099', password: 'Dev@123456' }),
    });

    // CHILD nhưng gửi intermediates -> 400
    await expect(
      mockApi(
        '/clans',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Dòng họ Test',
            ancestor: { fullName: 'Cụ Tổ', gender: 'MALE', status: 'DECEASED' },
            creator: {
              fullName: 'Con',
              gender: 'MALE',
              relationToAncestor: 'CHILD',
              intermediates: [{ fullName: 'Thừa', gender: 'MALE', status: 'DECEASED' }],
            },
          }),
        },
        accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // DESCENDANT nhưng thiếu intermediates -> 400
    await expect(
      mockApi(
        '/clans',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Dòng họ Test',
            ancestor: { fullName: 'Cụ Tổ', gender: 'MALE', status: 'DECEASED' },
            creator: {
              fullName: 'Cháu',
              gender: 'MALE',
              relationToAncestor: 'DESCENDANT',
              intermediates: [],
            },
          }),
        },
        accessToken,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // DESCENDANT với 2 đời trung gian -> đủ chuỗi 4 đời, unconnectedCount = 0
    const created = await mockApi<{
      ancestorProfile: MemberProfile;
      creatorProfile: MemberProfile;
      intermediateProfiles: MemberProfile[];
    }>(
      '/clans',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Dòng họ Test',
          ancestor: { fullName: 'Cụ Tổ', gender: 'MALE', status: 'DECEASED' },
          creator: {
            fullName: 'Chắt Đời 4',
            gender: 'MALE',
            relationToAncestor: 'DESCENDANT',
            intermediates: [
              { fullName: 'Ông Đời 2', gender: 'MALE', status: 'DECEASED' },
              { fullName: 'Cha Đời 3', gender: 'MALE', status: 'ALIVE' },
            ],
          },
        }),
      },
      accessToken,
    );
    expect(created.intermediateProfiles).toHaveLength(2);
    expect(created.creatorProfile.generation).toBe(4);

    const tree = await mockApi<{ unconnectedCount: number; viewerPlacement: string }>(
      '/tree?depth=4',
      {},
      accessToken,
    );
    expect(tree.unconnectedCount).toBe(0);
    expect(tree.viewerPlacement).toBe('PLACED');
  });
});
