import prismaPkg from '@prisma/client';

const {
  PrismaClient,
  Gender,
  MemberStatus,
  CalendarType,
  RelationType,
  RoleType,
  AuthType,
  AccountStatus,
  ContentStatus,
  PostEmbedType,
  FundScope,
  TransactionType,
  JoinRequestKind,
  JoinRelationKind,
  ProfileRequestType,
  RequestStatus,
  SupportTicketCategory,
  SupportTicketStatus,
  ConversationType,
  ConversationMemberRole,
  MessageType,
  NotificationChannel,
  VisibilityScope,
} = prismaPkg;
import { hash } from '@node-rs/argon2';
import {
  base32Decode,
  DEV_TOTP_ENCRYPTION_KEY,
  encryptTotpSecret,
} from '../src/common/totp.ts';

if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
  throw new Error(
    'Từ chối chạy prisma/seed.ts trên môi trường production (NODE_ENV=production) vì script sẽ xóa sạch toàn bộ dữ liệu trong CSDL.',
  );
}

function validateSeedTotpSecret(secret: string): void {
  let decoded: Buffer;
  try {
    decoded = base32Decode(secret);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `SEED_TOTP_SECRET không đúng định dạng Base32 (${detail}). Hủy chạy seed trước khi thay đổi dữ liệu trong CSDL.`,
    );
  }
  if (decoded.length === 0) {
    throw new Error(
      'SEED_TOTP_SECRET không hợp lệ (dữ liệu giải mã Base32 rỗng). Hủy chạy seed trước khi thay đổi dữ liệu trong CSDL.',
    );
  }
}

const seedTotpSecret = process.env.SEED_TOTP_SECRET?.trim() || null;
if (seedTotpSecret) {
  validateSeedTotpSecret(seedTotpSecret);
}

const prisma = new PrismaClient();

async function main() {
  console.log('--- Bắt đầu nạp dữ liệu mẫu (Dev Seed) ---');

  // 1. Dọn sạch dữ liệu cũ theo thứ tự quan hệ ngược
  console.log('1. Xóa dữ liệu cũ...');
  // AuditLog và ApprovalDecision là bảng chỉ-thêm (trigger fn_append_only, migration 20261221000000):
  // chỉ seed được bật lối thoát app.allow_append_only_purge trong một transaction để dọn dữ liệu.
  // Xóa trước ContributionRequest / ProfileUpdateRequest / JoinRequest để tránh ON DELETE SET NULL
  // kích hoạt UPDATE trên ApprovalDecision.
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.allow_append_only_purge', 'on', true)`;
    await tx.auditLog.deleteMany({});
    await tx.approvalDecision.deleteMany({});
    await tx.supportTicketEntry.deleteMany({});
    await tx.supportTicket.deleteMany({});
    // FundTransaction cũng là bảng chỉ-thêm (migration 20261225100000); chứng từ phải xóa trước
    await tx.financialVoucher.deleteMany({});
    await tx.fundTransaction.deleteMany({});
  });
  await prisma.contributionRequest.deleteMany({});
  await prisma.campaign.deleteMany({});
  await prisma.fund.deleteMany({});
  await prisma.electionVote.deleteMany({});
  await prisma.electionSession.deleteMany({});
  await prisma.notification.deleteMany({});
  await prisma.event.deleteMany({});
  await prisma.postTag.deleteMany({});
  await prisma.commentReaction.deleteMany({});
  await prisma.reaction.deleteMany({});
  // Xóa bình luận phản hồi trước để tránh ràng buộc FK RESTRICT trên parentCommentId
  await prisma.comment.deleteMany({ where: { parentCommentId: { not: null } } });
  await prisma.comment.deleteMany({});
  await prisma.attachment.deleteMany({});
  await prisma.post.deleteMany({});
  await prisma.requestMessage.deleteMany({});
  await prisma.profileUpdateRequest.deleteMany({});
  await prisma.invitation.deleteMany({});
  await prisma.joinRequest.deleteMany({});
  await prisma.privacySetting.deleteMany({});
  await prisma.relationship.deleteMany({});
  await prisma.accountProfileLink.deleteMany({});
  await prisma.roleAssignment.deleteMany({});
  await prisma.revokedToken.deleteMany({});
  await prisma.loginRateLimit.deleteMany({});
  await prisma.totpCredential.deleteMany({});
  await prisma.passwordResetRequest.deleteMany({});
  await prisma.memberProfile.deleteMany({});
  await prisma.messageReaction.deleteMany({});
  await prisma.messageAttachment.deleteMany({});
  await prisma.message.deleteMany({});
  await prisma.conversationMember.deleteMany({});
  await prisma.conversation.deleteMany({});
  await prisma.userBlock.deleteMany({});
  await prisma.mediaAsset.deleteMany({});
  await prisma.branch.deleteMany({});
  await prisma.clan.deleteMany({});
  await prisma.account.deleteMany({});

  const defaultPasswordHash = await hash('Dev@123456');

  // 2. Tạo Dòng họ mẫu (Option A: 1 Dòng họ)
  console.log('2. Tạo Dòng họ mẫu...');
  const clan = await prisma.clan.create({
    data: {
      clanCode: 'CLAN-NGUYEN-DG',
      name: 'Dòng họ Nguyễn Tộc Đặng Giang',
    },
  });

  // 3. Tạo Chi phái
  console.log('3. Tạo các Chi phái...');
  const branchTruong = await prisma.branch.create({
    data: {
      clanId: clan.id,
      name: 'Chi Trưởng',
    },
  });

  const branchThu = await prisma.branch.create({
    data: {
      clanId: clan.id,
      name: 'Chi Thứ',
    },
  });

  // 4. Tạo các Tài khoản mẫu
  console.log('4. Tạo tài khoản mẫu...');
  const accTruongHo = await prisma.account.create({
    data: {
      accountCode: 'ACC00001',
      displayName: 'Nguyễn Văn An',
      gender: Gender.MALE,
      birthDate: new Date('1965-06-20'),
      phone: '0901000001',
      email: 'truongho@giapha.vn',
      passwordHash: defaultPasswordHash,
      authType: AuthType.LOCAL,
      status: AccountStatus.ACTIVE,
    },
  });

  const accTruongChi = await prisma.account.create({
    data: {
      accountCode: 'ACC00002',
      displayName: 'Nguyễn Văn Bình',
      gender: Gender.MALE,
      birthDate: new Date('1970-02-18'),
      phone: '0901000002',
      email: 'truongchi@giapha.vn',
      passwordHash: defaultPasswordHash,
      authType: AuthType.LOCAL,
      status: AccountStatus.ACTIVE,
    },
  });

  const accThanhVien = await prisma.account.create({
    data: {
      accountCode: 'ACC00003',
      displayName: 'Nguyễn Văn Dũng',
      gender: Gender.MALE,
      birthDate: new Date('1995-11-05'),
      phone: '0901000003',
      email: 'thanhvien@giapha.vn',
      passwordHash: defaultPasswordHash,
      authType: AuthType.LOCAL,
      status: AccountStatus.ACTIVE,
    },
  });

  const accKyThuatVien = await prisma.account.create({
    data: {
      accountCode: 'ACC00004',
      displayName: 'Kỹ thuật viên Hệ thống',
      gender: Gender.OTHER,
      phone: '0901000004',
      email: 'kythuatvien@giapha.vn',
      passwordHash: defaultPasswordHash,
      authType: AuthType.LOCAL,
      status: AccountStatus.ACTIVE,
    },
  });

  const accKhach = await prisma.account.create({
    data: {
      accountCode: 'ACC00005',
      displayName: 'Nguyễn Minh Tuấn',
      gender: Gender.MALE,
      birthDate: new Date('1999-03-14'),
      phone: '0901000005',
      email: 'khach@giapha.vn',
      passwordHash: defaultPasswordHash,
      authType: AuthType.LOCAL,
      status: AccountStatus.ACTIVE,
    },
  });

  // 5. Cấp vai trò (RoleAssignment)
  console.log('5. Phân quyền vai trò...');
  await prisma.roleAssignment.createMany({
    data: [
      {
        accountId: accTruongHo.id,
        clanId: clan.id,
        type: RoleType.CLAN_HEAD,
        branchId: null,
      },
      {
        accountId: accTruongChi.id,
        clanId: clan.id,
        type: RoleType.BRANCH_HEAD,
        branchId: branchTruong.id,
      },
      {
        accountId: accKyThuatVien.id,
        clanId: clan.id,
        type: RoleType.TECH_SUPPORT,
        branchId: null,
      },
    ],
  });

  // 6. Cấu hình TOTP mẫu cho Trưởng họ và Thành viên (chỉ tạo khi đặt SEED_TOTP_SECRET)
  if (!seedTotpSecret) {
    console.log(
      '6. Bỏ qua tạo TOTP mẫu (chưa đặt SEED_TOTP_SECRET; xem .env.example nếu cần thử nghiệm Google Authenticator).',
    );
  } else {
    console.log('6. Tạo cấu hình TOTP mẫu...');
    const configuredTotpKey = process.env.TOTP_ENCRYPTION_KEY?.trim();
    if (!configuredTotpKey) {
      console.warn(
        '   [Cảnh báo] Chưa đặt TOTP_ENCRYPTION_KEY; dùng khóa tạm riêng cho môi trường dev (không dùng JWT_ACCESS_SECRET). Đặt cùng giá trị TOTP_ENCRYPTION_KEY trong apps/api/.env để API giải mã được TOTP mẫu.',
      );
    }
    const totpEncryptionKey = configuredTotpKey || DEV_TOTP_ENCRYPTION_KEY;

    await prisma.totpCredential.createMany({
      data: [
        {
          accountId: accTruongHo.id,
          secretEncrypted: encryptTotpSecret(seedTotpSecret, totpEncryptionKey),
          verified: true,
        },
        {
          accountId: accThanhVien.id,
          secretEncrypted: encryptTotpSecret(seedTotpSecret, totpEncryptionKey),
          verified: true,
        },
      ],
    });
  }

  // 7. Tạo Cây gia phả (Hồ sơ thành viên + Dâu/Rể)
  console.log('7. Tạo cây gia phả đa thế hệ...');

  // --- Đời 1: Thủy tổ ---
  const p1Khang = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      fullName: 'Nguyễn Phúc Khang',
      gender: Gender.MALE,
      generation: 1,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1910-01-01'),
      deathDate: new Date('1985-08-15'),
      deathCalendar: CalendarType.LUNAR,
      bio: 'Thủy tổ khai sáng dòng họ tại Đặng Giang',
    },
  });

  await prisma.clan.update({
    where: { id: clan.id },
    data: { rootProfileId: p1Khang.id },
  });

  const p1Mo = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      fullName: 'Trần Thị Mơ',
      gender: Gender.FEMALE,
      generation: 1,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1912-05-10'),
      deathDate: new Date('1990-11-20'),
      deathCalendar: CalendarType.LUNAR,
      bio: 'Chính thất Cụ Nguyễn Phúc Khang',
    },
  });

  // --- Đời 2 ---
  const p2Thinh = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Nguyễn Phúc Thịnh',
      gender: Gender.MALE,
      generation: 2,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1935-03-12'),
      deathDate: new Date('2010-04-05'),
      deathCalendar: CalendarType.LUNAR,
      bio: 'Cụ Trưởng nhánh Chi Trưởng',
    },
  });

  const p2Hoa = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Lê Thị Hoa',
      gender: Gender.FEMALE,
      generation: 2,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1938-07-22'),
      deathDate: new Date('2015-09-18'),
      bio: 'Dâu trưởng - Vợ cụ Nguyễn Phúc Thịnh',
    },
  });

  const p2Loc = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Nguyễn Phúc Lộc',
      gender: Gender.MALE,
      generation: 2,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1942-10-15'),
      bio: 'Cụ Thứ phụ trách Chi Thứ',
    },
  });

  const p2Mai = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Phạm Thị Mai',
      gender: Gender.FEMALE,
      generation: 2,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1945-12-01'),
      bio: 'Dâu thứ - Vợ cụ Nguyễn Phúc Lộc',
    },
  });

  // --- Đời 3: Trưởng họ & Trưởng chi ---
  const p3An = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      accountId: accTruongHo.id,
      fullName: 'Nguyễn Văn An',
      gender: Gender.MALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      phone: '0901000001',
      email: 'truongho@giapha.vn',
      address: 'Số 12 Nguyễn Trãi, Ngô Quyền, Hải Phòng',
      hometown: 'Đặng Giang, Hải Phòng',
      birthDate: new Date('1965-06-20'),
      bio: 'Đương kim Trưởng họ Nguyễn Tộc',
    },
  });

  const p3Cuc = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Hoàng Thị Cúc',
      gender: Gender.FEMALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1968-08-14'),
      bio: 'Vợ Trưởng họ Nguyễn Văn An',
    },
  });

  const p3Binh = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      accountId: accTruongChi.id,
      fullName: 'Nguyễn Văn Bình',
      gender: Gender.MALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      phone: '0901000002',
      email: 'truongchi@giapha.vn',
      address: 'Số 45 Lạch Tray, Ngô Quyền, Hải Phòng',
      hometown: 'Đặng Giang, Hải Phòng',
      birthDate: new Date('1970-02-18'),
      bio: 'Trưởng chi Chi Trưởng',
    },
  });

  const p3Lan = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Vũ Thị Lan',
      gender: Gender.FEMALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1972-09-30'),
      bio: 'Vợ ông Nguyễn Văn Bình',
    },
  });

  // --- Đời 4: Thành viên trẻ ---
  const p4Dung = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      accountId: accThanhVien.id,
      fullName: 'Nguyễn Văn Dũng',
      gender: Gender.MALE,
      generation: 4,
      status: MemberStatus.ALIVE,
      phone: '0901000003',
      email: 'thanhvien@giapha.vn',
      address: 'Số 88 Lê Lợi, Quận 1, TP.HCM',
      hometown: 'Đặng Giang, Hải Phòng',
      birthDate: new Date('1995-11-05'),
      bio: 'Thành viên đời 4 họ Nguyễn Tộc',
    },
  });

  const p4Hanh = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Nguyễn Thị Hạnh',
      gender: Gender.FEMALE,
      generation: 4,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1998-04-12'),
      bio: 'Con gái Trưởng họ Nguyễn Văn An',
    },
  });

  // Mở rộng thêm 8 hồ sơ (tổng 20 hồ sơ, đủ 4 thế hệ, có thêm hồ sơ đã mất và hồ sơ cầu nối chưa liên kết tài khoản)
  const p2Khai = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Nguyễn Văn Khải',
      gender: Gender.MALE,
      generation: 2,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1946-02-14'),
      deathDate: new Date('2012-11-08'),
      deathCalendar: CalendarType.LUNAR,
      bio: 'Thứ nam đời thứ 2 thuộc Chi Thứ (đã mất)',
    },
  });

  const p2NgocHoa = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Trần Thị Ngọc Hoa',
      gender: Gender.FEMALE,
      generation: 2,
      status: MemberStatus.DECEASED,
      birthDate: new Date('1949-07-22'),
      deathDate: new Date('2018-04-15'),
      deathCalendar: CalendarType.LUNAR,
      bio: 'Vợ cụ Nguyễn Văn Khải',
    },
  });

  const p3Bao = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Nguyễn Quốc Bảo',
      gender: Gender.MALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1974-09-05'),
      bio: 'Thành viên Chi Thứ (chưa liên kết tài khoản)',
    },
  });

  const p3Ha = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Lê Thị Thu Hà',
      gender: Gender.FEMALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1976-12-19'),
      bio: 'Con dâu Chi Thứ',
    },
  });

  const p3Minh = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Nguyễn Ngọc Minh',
      gender: Gender.MALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1975-06-11'),
      bio: 'Em trai Trưởng họ Nguyễn Văn An (hồ sơ cầu nối chưa liên kết)',
    },
  });

  const p3LanAnh = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Phạm Thị Lan Anh',
      gender: Gender.FEMALE,
      generation: 3,
      status: MemberStatus.ALIVE,
      birthDate: new Date('1978-08-27'),
      bio: 'Vợ ông Nguyễn Ngọc Minh',
    },
  });

  const p4Huy = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchThu.id,
      fullName: 'Nguyễn Gia Huy',
      gender: Gender.MALE,
      generation: 4,
      status: MemberStatus.ALIVE,
      birthDate: new Date('2003-01-18'),
      bio: 'Con trai ông Nguyễn Quốc Bảo (Chi Thứ)',
    },
  });

  const p4Vy = await prisma.memberProfile.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      fullName: 'Nguyễn Thảo Vy',
      gender: Gender.FEMALE,
      generation: 4,
      status: MemberStatus.ALIVE,
      birthDate: new Date('2005-10-03'),
      bio: 'Con gái ông Nguyễn Ngọc Minh (Chi Trưởng)',
    },
  });

  // 8. Bảng liên kết tài khoản - hồ sơ (AccountProfileLink)
  console.log('8. Tạo AccountProfileLink theo chuẩn CSDL v1.2...');
  await prisma.accountProfileLink.createMany({
    data: [
      { accountId: accTruongHo.id, clanId: clan.id, profileId: p3An.id },
      { accountId: accTruongChi.id, clanId: clan.id, profileId: p3Binh.id },
      { accountId: accThanhVien.id, clanId: clan.id, profileId: p4Dung.id },
    ],
  });

  // 8b. Cấu hình riêng tư mẫu (cau_hinh_rieng_tu - 7 trường cá nhân, UC-41)
  console.log('8b. Tạo cấu hình riêng tư mẫu (7 trường cá nhân)...');
  await prisma.privacySetting.createMany({
    data: [
      {
        profileId: p3An.id,
        phoneScope: VisibilityScope.CLAN,
        emailScope: VisibilityScope.CLAN,
        addressScope: VisibilityScope.BRANCH,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.CLAN,
        bioScope: VisibilityScope.CLAN,
        avatarScope: VisibilityScope.CLAN,
      },
      {
        profileId: p3Binh.id,
        phoneScope: VisibilityScope.BRANCH,
        emailScope: VisibilityScope.BRANCH,
        addressScope: VisibilityScope.PRIVATE,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.BRANCH,
        bioScope: VisibilityScope.CLAN,
        avatarScope: VisibilityScope.CLAN,
      },
      {
        profileId: p4Dung.id,
        phoneScope: VisibilityScope.BRANCH,
        emailScope: VisibilityScope.PRIVATE,
        addressScope: VisibilityScope.PRIVATE,
        hometownScope: VisibilityScope.CLAN,
        birthDateScope: VisibilityScope.BRANCH,
        bioScope: VisibilityScope.CLAN,
        avatarScope: VisibilityScope.CLAN,
      },
    ],
  });

  // 9. Thiết lập Quan hệ phả hệ (Huyết thống + Hôn nhân Dâu/Rể)
  console.log('9. Tạo quan hệ phả hệ (Huyết thống & Dâu/Rể ngang hàng)...');
  await prisma.relationship.createMany({
    data: [
      // Hôn nhân Đời 1
      { type: RelationType.SPOUSE, fromId: p1Khang.id, toId: p1Mo.id },

      // Cụ Khang/Mơ sinh Cụ Thịnh & Cụ Lộc (Đời 2)
      { type: RelationType.PARENT_CHILD, fromId: p1Khang.id, toId: p2Thinh.id },
      { type: RelationType.PARENT_CHILD, fromId: p1Mo.id, toId: p2Thinh.id },
      { type: RelationType.PARENT_CHILD, fromId: p1Khang.id, toId: p2Loc.id },
      { type: RelationType.PARENT_CHILD, fromId: p1Mo.id, toId: p2Loc.id },

      // Hôn nhân Đời 2
      { type: RelationType.SPOUSE, fromId: p2Thinh.id, toId: p2Hoa.id },
      { type: RelationType.SPOUSE, fromId: p2Loc.id, toId: p2Mai.id },

      // Cụ Thịnh/Hoa sinh ông An & ông Bình (Đời 3)
      { type: RelationType.PARENT_CHILD, fromId: p2Thinh.id, toId: p3An.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Hoa.id, toId: p3An.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Thinh.id, toId: p3Binh.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Hoa.id, toId: p3Binh.id },

      // Hôn nhân Đời 3
      { type: RelationType.SPOUSE, fromId: p3An.id, toId: p3Cuc.id },
      { type: RelationType.SPOUSE, fromId: p3Binh.id, toId: p3Lan.id },

      // Ông An/bà Cúc sinh anh Dũng & chị Hạnh (Đời 4)
      { type: RelationType.PARENT_CHILD, fromId: p3An.id, toId: p4Dung.id },
      { type: RelationType.PARENT_CHILD, fromId: p3Cuc.id, toId: p4Dung.id },
      { type: RelationType.PARENT_CHILD, fromId: p3An.id, toId: p4Hanh.id },
      { type: RelationType.PARENT_CHILD, fromId: p3Cuc.id, toId: p4Hanh.id },
      { type: RelationType.PARENT_CHILD, fromId: p1Khang.id, toId: p2Khai.id },
      { type: RelationType.PARENT_CHILD, fromId: p1Mo.id, toId: p2Khai.id },
      { type: RelationType.SPOUSE, fromId: p2Khai.id, toId: p2NgocHoa.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Khai.id, toId: p3Bao.id },
      { type: RelationType.PARENT_CHILD, fromId: p2NgocHoa.id, toId: p3Bao.id },
      { type: RelationType.SPOUSE, fromId: p3Bao.id, toId: p3Ha.id },
      { type: RelationType.PARENT_CHILD, fromId: p3Bao.id, toId: p4Huy.id },
      { type: RelationType.PARENT_CHILD, fromId: p3Ha.id, toId: p4Huy.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Thinh.id, toId: p3Minh.id },
      { type: RelationType.PARENT_CHILD, fromId: p2Hoa.id, toId: p3Minh.id },
      { type: RelationType.SPOUSE, fromId: p3Minh.id, toId: p3LanAnh.id },
      { type: RelationType.PARENT_CHILD, fromId: p3Minh.id, toId: p4Vy.id },
      { type: RelationType.PARENT_CHILD, fromId: p3LanAnh.id, toId: p4Vy.id },
    ],
  });

  // Helpers ngày tương đối để dữ liệu demo luôn "mới" khi chạy seed
  const now = new Date();
  const addDays = (base: Date, days: number): Date =>
    new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  const toUtcDateOnly = (d: Date): Date =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const formatYmd = (d: Date): string =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate(),
    ).padStart(2, '0')}`;
  const addHours = (base: Date, hours: number): Date =>
    new Date(base.getTime() + hours * 60 * 60 * 1000);

  // 10. Tạo Quỹ, Đợt vận động, Giao dịch thu/chi & Yêu cầu đóng góp
  console.log('10. Tạo Quỹ, đợt vận động, giao dịch và bảng tin mẫu...');
  const fundKhuyenHoc = await prisma.fund.create({
    data: {
      clanId: clan.id,
      code: 'KHUYEN-HOC',
      name: 'Quỹ Khuyến học Nguyễn Tộc',
      purpose: 'Khen thưởng và hỗ trợ con cháu trong học tập',
      scope: FundScope.CLAN,
      openingBalance: 15000000,
    },
  });

  const fundTuSua = await prisma.fund.create({
    data: {
      clanId: clan.id,
      code: 'TU-SUA-NTH',
      name: 'Quỹ Tu sửa Nhà thờ họ',
      purpose: 'Bảo trì, trùng tu mái ngói và khuôn viên Nhà thờ họ Đặng Giang',
      scope: FundScope.CLAN,
      openingBalance: 25000000,
    },
  });

  await prisma.fund.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      code: 'CHI-TRUONG',
      name: 'Quỹ Hoạt động Chi Trưởng',
      purpose: 'Chi tiêu giỗ chạp, thăm hỏi và họp mặt thường niên Chi Trưởng',
      scope: FundScope.BRANCH,
      openingBalance: 8000000,
    },
  });

  const campaignKhuyenHoc = await prisma.campaign.create({
    data: {
      fundId: fundKhuyenHoc.id,
      name: 'Đợt vận động Quỹ Khuyến học năm học mới',
      purpose: 'Huy động kinh phí trao học bổng cho học sinh, sinh viên đạt thành tích tốt',
      audience: 'Toàn thể con cháu nội ngoại dòng họ Nguyễn Tộc',
      targetAmount: 30000000,
      startAt: toUtcDateOnly(addDays(now, -15)),
      endAt: new Date(
        Date.UTC(
          addDays(now, 45).getUTCFullYear(),
          addDays(now, 45).getUTCMonth(),
          addDays(now, 45).getUTCDate(),
          16,
          59,
          59,
          999,
        ),
      ),
    },
  });

  const campaignTuSua = await prisma.campaign.create({
    data: {
      fundId: fundTuSua.id,
      name: 'Đợt đóng góp tu sửa mái ngói Nhà thờ họ',
      purpose: 'Thay ngói hư hỏng và sơn lại hệ thống cột gỗ trước mùa mưa bão',
      audience: 'Các gia đình và con cháu hướng về cội nguồn',
      targetAmount: 50000000,
      startAt: toUtcDateOnly(addDays(now, -10)),
      endAt: new Date(
        Date.UTC(
          addDays(now, 60).getUTCFullYear(),
          addDays(now, 60).getUTCMonth(),
          addDays(now, 60).getUTCDate(),
          16,
          59,
          59,
          999,
        ),
      ),
    },
  });

  const contribApprovedDung = await prisma.contributionRequest.create({
    data: {
      campaignId: campaignKhuyenHoc.id,
      requesterId: accThanhVien.id,
      amount: 1000000,
      transferredAt: toUtcDateOnly(addDays(now, -12)),
      transferContent: 'NGUYEN VAN DUNG UNG HO KHUYEN HOC DOT 1',
      honorConsent: true,
      status: RequestStatus.APPROVED,
      createdAt: addDays(now, -12),
    },
  });

  await prisma.approvalDecision.create({
    data: {
      approverId: accTruongHo.id,
      approved: true,
      reason: 'Đã đối chiếu sao kê ngân hàng khớp số tiền và nội dung chuyển khoản.',
      decidedAt: addDays(now, -11),
      contributionRequestId: contribApprovedDung.id,
    },
  });

  await prisma.fundTransaction.create({
    data: {
      fundId: fundKhuyenHoc.id,
      type: TransactionType.INCOME,
      amount: 1000000,
      occurredAt: toUtcDateOnly(addDays(now, -12)),
      description: 'Đóng góp từ anh Nguyễn Văn Dũng (Đợt vận động Quỹ Khuyến học đợt 1)',
      contributionRequestId: contribApprovedDung.id,
      createdById: accTruongHo.id,
    },
  });

  const contribApprovedBinh = await prisma.contributionRequest.create({
    data: {
      campaignId: campaignTuSua.id,
      requesterId: accTruongChi.id,
      amount: 1500000,
      transferredAt: toUtcDateOnly(addDays(now, -8)),
      transferContent: 'NGUYEN VAN BINH UNG HO TU SUA NHA THO',
      honorConsent: true,
      status: RequestStatus.APPROVED,
      createdAt: addDays(now, -8),
    },
  });

  await prisma.approvalDecision.create({
    data: {
      approverId: accTruongHo.id,
      approved: true,
      reason: 'Đã nhận chuyển khoản vào tài khoản quỹ dòng họ.',
      decidedAt: addDays(now, -7),
      contributionRequestId: contribApprovedBinh.id,
    },
  });

  await prisma.fundTransaction.create({
    data: {
      fundId: fundTuSua.id,
      type: TransactionType.INCOME,
      amount: 1500000,
      occurredAt: toUtcDateOnly(addDays(now, -8)),
      description: 'Đóng góp từ ông Nguyễn Văn Bình (Tu sửa mái ngói Nhà thờ họ)',
      contributionRequestId: contribApprovedBinh.id,
      createdById: accTruongHo.id,
    },
  });

  const contribPending = await prisma.contributionRequest.create({
    data: {
      campaignId: campaignKhuyenHoc.id,
      requesterId: accThanhVien.id,
      amount: 500000,
      transferredAt: toUtcDateOnly(addDays(now, -1)),
      transferContent: 'NGUYEN VAN DUNG UNG HO KHUYEN HOC',
      honorConsent: true,
      status: RequestStatus.PENDING,
      createdAt: addDays(now, -1),
    },
  });

  await prisma.fundTransaction.createMany({
    data: [
      {
        fundId: fundKhuyenHoc.id,
        type: TransactionType.EXPENSE,
        amount: 3000000,
        occurredAt: toUtcDateOnly(addDays(now, -5)),
        description: 'Trao học bổng khuyến học đợt đầu năm học cho 3 cháu đạt học sinh giỏi',
        beneficiaryName: 'Đại diện học sinh tiêu biểu Chi Trưởng & Chi Thứ',
        createdById: accTruongHo.id,
      },
      {
        fundId: fundTuSua.id,
        type: TransactionType.EXPENSE,
        amount: 4500000,
        occurredAt: toUtcDateOnly(addDays(now, -3)),
        description: 'Mua ngói mũi hài và vật tư chống thấm chuẩn bị tu sửa Nhà thờ họ',
        beneficiaryName: 'Cửa hàng Vật liệu xây dựng Minh Phát',
        createdById: accTruongHo.id,
      },
    ],
  });

  // Bảng tin mẫu (5 bài viết đa dạng chuyên mục & phạm vi, bình luận lồng nhau, cảm xúc)
  const postWelcome = await prisma.post.create({
    data: {
      clanId: clan.id,
      authorId: accTruongHo.id,
      category: 'KY_NIEM_GIA_DINH',
      embedType: PostEmbedType.NORMAL,
      content:
        'Chào mừng toàn thể con cháu dòng họ Nguyễn Tộc Đặng Giang đến với Cổng thông tin Gia phả số!',
      status: ContentStatus.PUBLISHED,
      pinned: true,
      official: true,
      createdAt: addDays(now, -14),
    },
  });

  const postKhuyenHoc = await prisma.post.create({
    data: {
      clanId: clan.id,
      authorId: accTruongHo.id,
      category: 'KHUYEN_HOC_THANH_TICH',
      embedType: PostEmbedType.NORMAL,
      content:
        'Chúc mừng cháu Nguyễn Thảo Vy (đời 4, Chi Trưởng) đã đạt giải Nhì học sinh giỏi cấp Thành phố! Hội đồng gia tộc sẽ tổ chức tuyên dương và trao học bổng khuyến học trong buổi họp mặt sắp tới.',
      status: ContentStatus.PUBLISHED,
      pinned: false,
      official: true,
      createdAt: addDays(now, -6),
    },
  });

  const postBaoHy = await prisma.post.create({
    data: {
      clanId: clan.id,
      authorId: accThanhVien.id,
      category: 'BAO_HY',
      embedType: PostEmbedType.NORMAL,
      content:
        'Gia đình anh Dũng xin trân trọng báo tin vui: đầu tháng tới gia đình sẽ tổ chức lễ đính hôn tại TP.HCM. Rất mong nhận được lời chúc phúc từ ông bà, cô chú và anh chị em trong dòng họ ạ!',
      status: ContentStatus.PUBLISHED,
      pinned: false,
      official: false,
      createdAt: addDays(now, -4),
    },
  });

  await prisma.post.create({
    data: {
      clanId: clan.id,
      authorId: accTruongChi.id,
      category: 'GOC_HOAI_NIEM',
      embedType: PostEmbedType.NORMAL,
      content:
        'Hôm nay dọn lại tủ gỗ cũ ở Nhà thờ họ, tìm thấy bức thư tay cụ Nguyễn Phúc Thịnh viết từ năm 1998 dặn dò con cháu luôn đoàn kết, giữ gìn nếp nhà. Xin chia sẻ để thế hệ trẻ cùng đọc và trân trọng.',
      status: ContentStatus.PUBLISHED,
      pinned: false,
      official: false,
      createdAt: addDays(now, -2),
    },
  });

  const postBranch = await prisma.post.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      authorId: accTruongChi.id,
      category: 'KY_NIEM_GIA_DINH',
      embedType: PostEmbedType.NORMAL,
      content:
        'Thông báo nội bộ Chi Trưởng: Chủ nhật tuần tới các gia đình Chi Trưởng tập trung tại nhà ông Bình lúc 8h30 để thống nhất công tác chuẩn bị cho Lễ họp mặt toàn họ.',
      status: ContentStatus.PUBLISHED,
      pinned: false,
      official: false,
      createdAt: addDays(now, -1),
    },
  });

  const commentRoot1 = await prisma.comment.create({
    data: {
      postId: postKhuyenHoc.id,
      authorId: accTruongChi.id,
      depth: 0,
      content: 'Thật đáng tự hào! Chúc mừng cháu Thảo Vy và gia đình chú Minh.',
      status: ContentStatus.PUBLISHED,
      createdAt: addDays(now, -5),
    },
  });

  await prisma.comment.create({
    data: {
      postId: postKhuyenHoc.id,
      authorId: accThanhVien.id,
      parentCommentId: commentRoot1.id,
      depth: 1,
      content: 'Chúc mừng em Vy nhé, tấm gương sáng cho các em nhỏ trong họ noi theo!',
      status: ContentStatus.PUBLISHED,
      createdAt: addHours(addDays(now, -5), 2),
    },
  });

  const commentRoot2 = await prisma.comment.create({
    data: {
      postId: postBaoHy.id,
      authorId: accTruongHo.id,
      depth: 0,
      content: 'Chúc mừng cháu Dũng! Chúc hai cháu trăm năm hạnh phúc, sớm báo tin ngày vui chính thức cho cả họ.',
      status: ContentStatus.PUBLISHED,
      createdAt: addDays(now, -3),
    },
  });

  await prisma.reaction.createMany({
    data: [
      { postId: postWelcome.id, accountId: accTruongChi.id, kind: 'LOVE' },
      { postId: postWelcome.id, accountId: accThanhVien.id, kind: 'LIKE' },
      { postId: postKhuyenHoc.id, accountId: accTruongHo.id, kind: 'CARE' },
      { postId: postKhuyenHoc.id, accountId: accTruongChi.id, kind: 'LOVE' },
      { postId: postKhuyenHoc.id, accountId: accThanhVien.id, kind: 'JOY' },
      { postId: postBaoHy.id, accountId: accTruongHo.id, kind: 'LOVE' },
      { postId: postBaoHy.id, accountId: accTruongChi.id, kind: 'JOY' },
      { postId: postBranch.id, accountId: accTruongHo.id, kind: 'LIKE' },
    ],
  });

  await prisma.commentReaction.createMany({
    data: [
      { commentId: commentRoot1.id, accountId: accTruongHo.id, kind: 'LIKE' },
      { commentId: commentRoot2.id, accountId: accThanhVien.id, kind: 'LIKE' },
    ],
  });

  // 11. Lịch sự kiện & Ngày giỗ
  console.log('11. Tạo lịch ngày giỗ và sự kiện dòng họ...');
  const dateHopChi = toUtcDateOnly(addDays(now, 7));
  const dateHopMat = toUtcDateOnly(addDays(now, 14));

  await prisma.event.createMany({
    data: [
      {
        clanId: clan.id,
        title: 'Giỗ Thủy tổ Nguyễn Phúc Khang',
        description: 'Lễ giỗ chính kỵ Thủy tổ khai sáng dòng họ Nguyễn Tộc Đặng Giang.',
        location: 'Nhà thờ họ Đặng Giang, Hải Phòng',
        calendar: CalendarType.LUNAR,
        originalDate: '1985-08-15',
        recurringYearly: true,
        sourceProfileId: p1Khang.id,
      },
      {
        clanId: clan.id,
        title: 'Giỗ cụ bà Trần Thị Mơ',
        description: 'Lễ giỗ chính thất cụ Nguyễn Phúc Khang.',
        location: 'Nhà thờ họ Đặng Giang, Hải Phòng',
        calendar: CalendarType.LUNAR,
        originalDate: '1990-11-20',
        recurringYearly: true,
        sourceProfileId: p1Mo.id,
      },
      {
        clanId: clan.id,
        branchId: branchTruong.id,
        title: 'Giỗ cụ Nguyễn Phúc Thịnh',
        description: 'Lễ giỗ cụ Trưởng nhánh Chi Trưởng đời thứ 2.',
        location: 'Nhà Trưởng chi, Hải Phòng',
        calendar: CalendarType.LUNAR,
        originalDate: '2010-04-05',
        recurringYearly: true,
        sourceProfileId: p2Thinh.id,
      },
      {
        clanId: clan.id,
        branchId: branchTruong.id,
        title: 'Họp Chi Trưởng đầu tháng',
        description: 'Thống nhất nhân sự và kế hoạch chuẩn bị cho buổi họp mặt toàn họ.',
        location: 'Nhà ông Nguyễn Văn Bình (Số 45 Lạch Tray)',
        calendar: CalendarType.SOLAR,
        originalDate: formatYmd(dateHopChi),
        solarDate: dateHopChi,
        recurringYearly: false,
      },
    ],
  });

  const eventHopMat = await prisma.event.create({
    data: {
      clanId: clan.id,
      title: 'Lễ họp mặt dòng họ Nguyễn Tộc',
      description: 'Họp mặt con cháu toàn họ, tổng kết Quỹ Khuyến học và kế hoạch tu sửa Nhà thờ họ.',
      location: 'Nhà thờ họ Đặng Giang, Hải Phòng',
      calendar: CalendarType.SOLAR,
      originalDate: formatYmd(dateHopMat),
      solarDate: dateHopMat,
      recurringYearly: false,
    },
  });

  // 12. Yêu cầu phê duyệt & Phiếu hỗ trợ kỹ thuật
  console.log('12. Tạo yêu cầu gia nhập, cập nhật hồ sơ và phiếu hỗ trợ...');
  const joinRequest = await prisma.joinRequest.create({
    data: {
      requesterId: accKhach.id,
      kind: JoinRequestKind.BY_CLAN_CODE,
      referenceCode: 'CLAN-NGUYEN-DG',
      declaredRelation: 'Con trai ông Nguyễn Quốc Bảo (Chi Thứ)',
      relationKind: JoinRelationKind.CHILD_OF,
      relativeName: 'Nguyễn Quốc Bảo',
      relativeProfileId: p3Bao.id,
      targetClanId: clan.id,
      targetBranchId: branchThu.id,
      status: RequestStatus.PENDING,
      createdAt: addDays(now, -2),
    },
  });

  const profileUpdateReq = await prisma.profileUpdateRequest.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      requesterId: accThanhVien.id,
      type: ProfileRequestType.EDIT_PROFILE,
      subjectId: p4Hanh.id,
      before: { address: null, phone: null },
      proposed: {
        address: 'Số 24 Phan Bội Châu, Hồng Bàng, Hải Phòng',
        phone: '0905123456',
      },
      reason: 'Cập nhật số điện thoại và địa chỉ liên hệ mới của chị Nguyễn Thị Hạnh.',
      status: RequestStatus.PENDING,
      createdAt: addDays(now, -1),
    },
  });

  await prisma.requestMessage.create({
    data: {
      requestId: profileUpdateReq.id,
      accountId: accThanhVien.id,
      content: 'Nhờ bác Trưởng họ xem giúp thông tin liên hệ mới của chị Hạnh ạ.',
      createdAt: addHours(addDays(now, -1), 1),
    },
  });

  const ticketConfirmed = await prisma.supportTicket.create({
    data: {
      clanId: clan.id,
      branchId: null,
      requesterId: accTruongChi.id,
      category: SupportTicketCategory.PROFILE_DATA,
      title: 'Hiệu đính ghi chú ngày mất cụ Nguyễn Phúc Thịnh',
      description: 'Cần đối chiếu giấy tờ phả hệ gốc và bổ sung ghi chú tiểu sử cho hồ sơ cụ Thịnh.',
      reason: 'Hồ sơ đã mất không thể chỉnh sửa qua luồng đề xuất thông thường.',
      targetProfileId: p2Thinh.id,
      status: SupportTicketStatus.CONFIRMED,
      confirmedById: accTruongHo.id,
      createdAt: addDays(now, -3),
    },
  });

  await prisma.supportTicketEntry.createMany({
    data: [
      {
        ticketId: ticketConfirmed.id,
        actorId: accTruongChi.id,
        action: 'CREATED',
        note: 'Gửi yêu cầu hiệu đính thông tin hồ sơ cụ Nguyễn Phúc Thịnh.',
        createdAt: addDays(now, -3),
      },
      {
        ticketId: ticketConfirmed.id,
        actorId: accTruongHo.id,
        action: 'CONFIRMED',
        note: 'Đã xác nhận nhu cầu, chuyển Kỹ thuật viên tiếp nhận xử lý.',
        createdAt: addDays(now, -2),
      },
    ],
  });

  const ticketPending = await prisma.supportTicket.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      requesterId: accThanhVien.id,
      category: SupportTicketCategory.OTHER,
      title: 'Kiểm tra cấu hình thông báo nhắc ngày giỗ',
      description: 'Nhờ kiểm tra giúp tính năng nhận thông báo nhắc ngày giỗ qua email.',
      reason: 'Đảm bảo con cháu ở xa nhận được nhắc lịch kịp thời.',
      status: SupportTicketStatus.PENDING,
      createdAt: addDays(now, -1),
    },
  });

  await prisma.supportTicketEntry.create({
    data: {
      ticketId: ticketPending.id,
      actorId: accThanhVien.id,
      action: 'CREATED',
      note: 'Tạo phiếu hỗ trợ chờ Trưởng chi xác nhận.',
      createdAt: addDays(now, -1),
    },
  });

  // 13. Nhắn tin nội bộ (phòng toàn họ, phòng Chi Trưởng, phòng 1–1)
  console.log('13. Tạo hội thoại và tin nhắn mẫu...');
  const clanRoom = await prisma.conversation.create({
    data: {
      clanId: clan.id,
      type: ConversationType.CLAN,
      clanRoomKey: clan.id,
      name: `Cả họ ${clan.name}`,
      createdById: accTruongHo.id,
    },
  });

  await prisma.conversationMember.createMany({
    data: [
      { conversationId: clanRoom.id, accountId: accTruongHo.id, role: ConversationMemberRole.OWNER },
      { conversationId: clanRoom.id, accountId: accTruongChi.id, role: ConversationMemberRole.ADMIN },
      { conversationId: clanRoom.id, accountId: accThanhVien.id, role: ConversationMemberRole.MEMBER },
    ],
  });

  const clanMsg1 = await prisma.message.create({
    data: {
      conversationId: clanRoom.id,
      senderId: accTruongHo.id,
      type: MessageType.TEXT,
      content: 'Chào cả họ! Năm nay dòng họ mình sẽ dùng ứng dụng Gia phả số để trao đổi và cập nhật lịch họp mặt.',
      createdAt: addHours(now, -30),
    },
  });

  const clanMsg2 = await prisma.message.create({
    data: {
      conversationId: clanRoom.id,
      senderId: accTruongChi.id,
      type: MessageType.TEXT,
      content: 'Rất tiện lợi ạ, con cháu ở xa cũng theo dõi được thông báo và đóng góp quỹ minh bạch.',
      createdAt: addHours(now, -28),
    },
  });

  const clanMsg3 = await prisma.message.create({
    data: {
      conversationId: clanRoom.id,
      senderId: accThanhVien.id,
      type: MessageType.TEXT,
      content: 'Dạ cháu đã xem lịch họp mặt toàn họ rồi ạ, cuối tháng cháu sẽ thu xếp về Hải Phòng tham dự.',
      createdAt: addHours(now, -26),
    },
  });

  await prisma.messageReaction.createMany({
    data: [
      { messageId: clanMsg1.id, accountId: accTruongChi.id, emoji: '🙏' },
      { messageId: clanMsg1.id, accountId: accThanhVien.id, emoji: '❤️' },
      { messageId: clanMsg2.id, accountId: accTruongHo.id, emoji: '❤️' },
    ],
  });

  await prisma.conversation.update({
    where: { id: clanRoom.id },
    data: { lastMessageId: clanMsg3.id, lastMessageAt: clanMsg3.createdAt },
  });

  const branchRoom = await prisma.conversation.create({
    data: {
      clanId: clan.id,
      branchId: branchTruong.id,
      type: ConversationType.BRANCH,
      name: branchTruong.name,
      createdById: accTruongChi.id,
    },
  });

  await prisma.conversationMember.createMany({
    data: [
      { conversationId: branchRoom.id, accountId: accTruongHo.id, role: ConversationMemberRole.ADMIN },
      { conversationId: branchRoom.id, accountId: accTruongChi.id, role: ConversationMemberRole.OWNER },
      { conversationId: branchRoom.id, accountId: accThanhVien.id, role: ConversationMemberRole.MEMBER },
    ],
  });

  await prisma.message.create({
    data: {
      conversationId: branchRoom.id,
      senderId: accTruongChi.id,
      type: MessageType.TEXT,
      content: 'Sáng chủ nhật tuần tới Chi Trưởng họp chuẩn bị công tác tiếp đón các gia đình về dự lễ nhé mọi người.',
      createdAt: addHours(now, -12),
    },
  });

  const branchMsg2 = await prisma.message.create({
    data: {
      conversationId: branchRoom.id,
      senderId: accTruongHo.id,
      type: MessageType.TEXT,
      content: 'Nhất trí chú Bình, nhớ rà soát lại danh sách học sinh nhận học bổng đợt này luôn.',
      createdAt: addHours(now, -10),
    },
  });

  await prisma.conversation.update({
    where: { id: branchRoom.id },
    data: { lastMessageId: branchMsg2.id, lastMessageAt: branchMsg2.createdAt },
  });

  const [directFirst, directSecond] = [accTruongHo.id, accThanhVien.id].sort();
  const directRoom = await prisma.conversation.create({
    data: {
      clanId: clan.id,
      type: ConversationType.DIRECT,
      directKey: `${clan.id}:${directFirst}:${directSecond}`,
      createdById: accTruongHo.id,
    },
  });

  await prisma.conversationMember.createMany({
    data: [
      { conversationId: directRoom.id, accountId: accTruongHo.id, role: ConversationMemberRole.MEMBER },
      { conversationId: directRoom.id, accountId: accThanhVien.id, role: ConversationMemberRole.MEMBER },
    ],
  });

  await prisma.message.create({
    data: {
      conversationId: directRoom.id,
      senderId: accTruongHo.id,
      type: MessageType.TEXT,
      content: 'Dũng ơi, bác thấy cháu gửi yêu cầu cập nhật địa chỉ cho chị Hạnh rồi nhé.',
      createdAt: addHours(now, -5),
    },
  });

  await prisma.message.create({
    data: {
      conversationId: directRoom.id,
      senderId: accThanhVien.id,
      type: MessageType.TEXT,
      content: 'Dạ vâng ạ, cháu mới gửi kèm cả khoản đóng góp Quỹ Khuyến học luôn, khi nào rảnh bác duyệt giúp cháu nhé!',
      createdAt: addHours(now, -4),
    },
  });

  const directMsg3 = await prisma.message.create({
    data: {
      conversationId: directRoom.id,
      senderId: accTruongHo.id,
      type: MessageType.TEXT,
      content: 'Cảm ơn cháu nhiều, bác sẽ đối chiếu và duyệt trong hôm nay.',
      createdAt: addHours(now, -3),
    },
  });

  await prisma.conversation.update({
    where: { id: directRoom.id },
    data: { lastMessageId: directMsg3.id, lastMessageAt: directMsg3.createdAt },
  });

  // 14. Thông báo trong ứng dụng (IN_APP)
  console.log('14. Tạo thông báo mẫu...');
  await prisma.notification.createMany({
    data: [
      {
        accountId: accTruongHo.id,
        channel: NotificationChannel.IN_APP,
        type: 'JOIN_REQUEST_CREATED',
        content: 'Nguyễn Minh Tuấn vừa gửi yêu cầu gia nhập dòng họ (Chi Thứ).',
        refType: 'JoinRequest',
        refId: joinRequest.id,
        read: false,
        createdAt: addDays(now, -2),
      },
      {
        accountId: accTruongHo.id,
        channel: NotificationChannel.IN_APP,
        type: 'CONTRIBUTION_PENDING',
        content: 'Nguyễn Văn Dũng vừa gửi xác nhận đóng góp 500.000đ cho Quỹ Khuyến học.',
        refType: 'ContributionRequest',
        refId: contribPending.id,
        read: false,
        createdAt: addDays(now, -1),
      },
      {
        accountId: accTruongHo.id,
        channel: NotificationChannel.IN_APP,
        type: 'PROFILE_UPDATE_REQUESTED',
        content: 'Nguyễn Văn Dũng đề xuất cập nhật thông tin liên hệ hồ sơ Nguyễn Thị Hạnh.',
        refType: 'ProfileUpdateRequest',
        refId: profileUpdateReq.id,
        read: false,
        createdAt: addHours(now, -18),
      },
      {
        accountId: accThanhVien.id,
        channel: NotificationChannel.IN_APP,
        type: 'POST_OFFICIAL',
        content: 'Trưởng họ vừa đăng tin chính thức: Tuyên dương thành tích cháu Nguyễn Thảo Vy.',
        refType: 'Post',
        refId: postKhuyenHoc.id,
        read: false,
        createdAt: addDays(now, -6),
      },
      {
        accountId: accThanhVien.id,
        channel: NotificationChannel.IN_APP,
        type: 'EVENT_UPCOMING',
        content: 'Nhắc lịch: Lễ họp mặt dòng họ Nguyễn Tộc sẽ diễn ra sau 14 ngày nữa.',
        refType: 'Event',
        refId: eventHopMat.id,
        read: false,
        createdAt: addHours(now, -6),
      },
    ],
  });

  console.log('=== Nạp dữ liệu mẫu thành công! ===');
}

main()
  .catch((e) => {
    console.error('Lỗi khi seed dữ liệu:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
