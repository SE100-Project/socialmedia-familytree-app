import { ArrowLeft, Compass, Home } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui';
import { getDefaultRouteForUser, useMe } from '../lib/me';

export function NotFoundPage() {
  const { user, loading } = useMe();
  const navigate = useNavigate();

  const homeTarget = !loading && user ? getDefaultRouteForUser(user) : '/login';
  const homeLabel = !loading && user ? 'Về trang chính' : 'Về trang đăng nhập';

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
        background: 'var(--bg-page)',
      }}
    >
      <section
        className="card stack-md"
        style={{
          maxWidth: 480,
          width: '100%',
          textAlign: 'center',
          alignItems: 'center',
          padding: '32px 24px',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 56,
            height: 56,
            borderRadius: '50%',
            background: 'var(--brand-primary-soft)',
            color: 'var(--brand-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Compass size={28} />
        </div>
        <div className="stack-xs">
          <span className="badge badge-brand">404</span>
          <h1 className="page-title" style={{ marginTop: 6 }}>
            Không tìm thấy trang
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.94rem', margin: 0 }}>
            Đường dẫn bạn vừa mở không tồn tại hoặc đã được thay đổi.
          </p>
        </div>
        <div className="row-wrap" style={{ justifyContent: 'center' }}>
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>
            <ArrowLeft size={16} aria-hidden="true" />
            Quay lại
          </Button>
          <Button type="button" onClick={() => navigate(homeTarget, { replace: true })}>
            <Home size={16} aria-hidden="true" />
            {homeLabel}
          </Button>
        </div>
      </section>
    </main>
  );
}
