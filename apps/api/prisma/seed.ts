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
  FundScope,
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
  await prisma.reaction.deleteMany({});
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

  // 10. Tạo Quỹ và Bài viết mẫu
  console.log('10. Tạo Quỹ khuyến học và bài viết mẫu...');
  await prisma.fund.create({
    data: {
      clanId: clan.id,
      code: 'KHUYEN-HOC',
      name: 'Quỹ Khuyến học Nguyễn Tộc',
      purpose: 'Khen thưởng và hỗ trợ con cháu trong học tập',
      scope: FundScope.CLAN,
      openingBalance: 15000000,
    },
  });

  await prisma.post.create({
    data: {
      clanId: clan.id,
      authorId: accTruongHo.id,
      category: 'KY_NIEM_GIA_DINH',
      content:
        'Chào mừng toàn thể con cháu dòng họ Nguyễn Tộc Đặng Giang đến với Cổng thông tin Gia phả số!',
      status: ContentStatus.PUBLISHED,
      pinned: true,
      official: true,
    },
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
