import { ArrowLeft, Lock, ShieldCheck, Trees } from 'lucide-react';
import { Link } from 'react-router-dom';

export function PrivacyPage() {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg-page)',
        padding: '32px 16px 56px',
      }}
    >
      <main
        style={{
          maxWidth: 760,
          margin: '0 auto',
          background: 'var(--bg-surface)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          boxShadow: 'var(--shadow-sm)',
          padding: '28px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <Link to="/login" className="app-brand" style={{ textDecoration: 'none' }}>
            <span className="app-brand-crest" aria-hidden="true">
              <Trees size={20} strokeWidth={2.2} />
            </span>
            <span>Gia Phả Số</span>
          </Link>
          <Link
            to="/login"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.9rem', fontWeight: 600 }}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Quay lại đăng nhập</span>
          </Link>
        </div>

        <header style={{ display: 'flex', flexDirection: 'column', gap: 6, borderBottom: '1px solid var(--border)', paddingBottom: 16 }}>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldCheck size={24} color="var(--brand-primary)" aria-hidden="true" />
            <span>Chính sách quyền riêng tư</span>
          </h1>
          <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Cập nhật lần cuối: 28/12/2026 · Nền tảng quản lý gia phả &amp; kết nối nội bộ dòng họ.
          </p>
        </header>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: '1.08rem', fontWeight: 700 }}>1. Mục đích ứng dụng</h2>
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.65 }}>
            Gia Phả Số là nền tảng nội bộ dành riêng cho các thành viên trong một dòng họ để lưu giữ sơ đồ phả hệ, cập nhật sự kiện – ngày giỗ, trao đổi trên bảng tin gia đình và quản lý quỹ dòng họ minh bạch.
          </p>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: '1.08rem', fontWeight: 700 }}>2. Thông tin chúng tôi thu thập</h2>
          <ul style={{ margin: 0, paddingLeft: 20, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <li>
              <strong>Thông tin đăng ký tài khoản:</strong> số điện thoại, địa chỉ email, họ tên hiển thị, giới tính và ngày sinh (nếu cung cấp).
            </li>
            <li>
              <strong>Khi sử dụng Đăng nhập bằng Google:</strong> chúng tôi chỉ nhận mã định danh tài khoản Google và địa chỉ email đã xác minh để tạo hoặc đăng nhập vào tài khoản Gia Phả Số của bạn. Ứng dụng không truy cập danh bạ, Drive, Gmail hay bất kỳ dữ liệu riêng tư nào khác.
            </li>
            <li>
              <strong>Thông tin hồ sơ phả hệ &amp; nội dung gia tộc:</strong> quan hệ gia đình, bài viết, bình luận, hình ảnh và biên lai đóng góp do bạn hoặc người quản lý được phê duyệt cập nhật.
            </li>
          </ul>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: '1.08rem', fontWeight: 700 }}>3. Cách chúng tôi sử dụng và bảo vệ dữ liệu</h2>
          <ul style={{ margin: 0, paddingLeft: 20, color: 'var(--text-secondary)', lineHeight: 1.7 }}>
            <li>Dữ liệu chỉ được dùng để xác thực tài khoản, hiển thị cây gia phả và vận hành các chức năng nội bộ dòng họ.</li>
            <li>Số điện thoại và địa chỉ cá nhân được kiểm soát hiển thị theo cài đặt quyền riêng tư của từng thành viên.</li>
            <li>Mọi thay đổi nhạy cảm về phả hệ và tài chính đều được ghi nhận trong nhật ký hệ thống để đối chiếu minh bạch.</li>
            <li>Chúng tôi không bán, cho thuê hoặc chia sẻ dữ liệu cá nhân cho bên thứ ba vì mục đích quảng cáo.</li>
          </ul>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 style={{ fontSize: '1.08rem', fontWeight: 700 }}>4. Quyền của thành viên</h2>
          <p style={{ color: 'var(--text-secondary)', lineHeight: 1.65 }}>
            Bạn có quyền xem, chỉnh sửa thông tin cá nhân, thay đổi phạm vi hiển thị số điện thoại/địa chỉ bất cứ lúc nào trong trang cá nhân, hoặc gửi yêu cầu hỗ trợ khi phát hiện dữ liệu chưa chính xác.
          </p>
        </section>

        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 'var(--radius-sm)',
            background: 'var(--brand-primary-soft)',
            color: 'var(--brand-primary)',
            fontSize: '0.88rem',
          }}
        >
          <Lock size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 3 }} />
          <span>
            Mọi thắc mắc về bảo mật hoặc quyền riêng tư vui lòng liên hệ ban quản trị dòng họ thông qua mục Hỗ trợ kỹ thuật trong ứng dụng.
          </span>
        </div>
      </main>
    </div>
  );
}
