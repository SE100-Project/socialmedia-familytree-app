import { ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/layout/BrandMark';
import { LanguageControl, ThemeControl } from '../components/layout/DisplayControls';
import '../components/layout/app-shell.css';
import { useT } from '../lib/i18n';
import './privacy-page.css';

export function PrivacyPage() {
  const t = useT();

  return (
    <div className="pv-page">
      <main className="pv-card">
        <div className="pv-topbar">
          <Link to="/login" className="pv-brand">
            <BrandMark size={32} tone="on-page" />
            <span>Gia Phả Số</span>
          </Link>
          <Link to="/login" className="pv-back-link">
            <ArrowLeft size={16} aria-hidden="true" />
            <span>{t('Quay lại đăng nhập')}</span>
          </Link>
        </div>

        <header className="pv-header">
          <h1 className="pv-title">
            <ShieldCheck size={24} className="pv-title-icon" aria-hidden="true" />
            <span>{t('Chính sách quyền riêng tư')}</span>
          </h1>
          <p className="pv-updated">{t('Cập nhật lần cuối: 28/12/2026')}</p>
        </header>

        <section className="pv-section">
          <h2 className="pv-section-title">{t('1. Mục đích ứng dụng')}</h2>
          <p className="pv-body">
            {t(
              'Gia Phả Số là nền tảng nội bộ dành riêng cho các thành viên trong một dòng họ để lưu giữ sơ đồ phả hệ, cập nhật sự kiện – ngày giỗ, trao đổi trên bảng tin gia đình và quản lý quỹ dòng họ minh bạch.',
            )}
          </p>
        </section>

        <section className="pv-section">
          <h2 className="pv-section-title">{t('2. Thông tin chúng tôi thu thập')}</h2>
          <ul className="pv-list">
            <li>
              <strong>{t('Thông tin đăng ký tài khoản:')}</strong>{' '}
              {t('số điện thoại, địa chỉ email, họ tên hiển thị, giới tính và ngày sinh (nếu cung cấp).')}
            </li>
            <li>
              <strong>{t('Khi sử dụng Đăng nhập bằng Google:')}</strong>{' '}
              {t(
                'chúng tôi chỉ nhận mã định danh tài khoản Google và địa chỉ email đã xác minh để tạo hoặc đăng nhập vào tài khoản Gia Phả Số của bạn. Ứng dụng không truy cập danh bạ, Drive, Gmail hay bất kỳ dữ liệu riêng tư nào khác.',
              )}
            </li>
            <li>
              <strong>{t('Thông tin hồ sơ phả hệ & nội dung gia tộc:')}</strong>{' '}
              {t(
                'quan hệ gia đình, bài viết, bình luận, hình ảnh và biên lai đóng góp do bạn hoặc người quản lý được phê duyệt cập nhật.',
              )}
            </li>
          </ul>
        </section>

        <section className="pv-section">
          <h2 className="pv-section-title">
            {t('3. Cách chúng tôi sử dụng và bảo vệ dữ liệu')}
          </h2>
          <ul className="pv-list">
            <li>
              {t(
                'Dữ liệu chỉ được dùng để xác thực tài khoản, hiển thị cây gia phả và vận hành các chức năng nội bộ dòng họ.',
              )}
            </li>
            <li>
              {t(
                'Số điện thoại và địa chỉ cá nhân được kiểm soát hiển thị theo cài đặt quyền riêng tư của từng thành viên.',
              )}
            </li>
            <li>
              {t(
                'Mọi thay đổi nhạy cảm về phả hệ và tài chính đều được ghi nhận trong nhật ký hệ thống để đối chiếu minh bạch.',
              )}
            </li>
            <li>
              {t(
                'Chúng tôi không bán, cho thuê hoặc chia sẻ dữ liệu cá nhân cho bên thứ ba vì mục đích quảng cáo.',
              )}
            </li>
          </ul>
        </section>

        <section className="pv-section">
          <h2 className="pv-section-title">{t('4. Quyền của thành viên')}</h2>
          <p className="pv-body">
            {t(
              'Bạn có quyền xem, chỉnh sửa thông tin cá nhân, thay đổi phạm vi hiển thị số điện thoại/địa chỉ bất cứ lúc nào trong trang cá nhân, hoặc gửi yêu cầu hỗ trợ khi phát hiện dữ liệu chưa chính xác.',
            )}
          </p>
        </section>

        <div className="pv-note">
          <Lock size={16} aria-hidden="true" className="pv-note-icon" />
          <span>
            {t(
              'Mọi thắc mắc về bảo mật hoặc quyền riêng tư vui lòng liên hệ ban quản trị dòng họ thông qua mục Hỗ trợ kỹ thuật trong ứng dụng.',
            )}
          </span>
        </div>

        <footer className="pv-foot">
          <ThemeControl />
          <LanguageControl />
        </footer>
      </main>
    </div>
  );
}
