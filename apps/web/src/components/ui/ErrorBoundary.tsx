import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

export interface ErrorBoundaryProps {
  children: ReactNode;
  variant?: 'page' | 'section';
  title?: string;
  description?: string;
  resetKey?: string | number;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Giữ lỗi trong phạm vi boundary, không lộ stack trace ra giao diện người dùng.
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const variant = this.props.variant ?? 'section';
    const title =
      this.props.title ??
      (variant === 'page' ? 'Đã xảy ra sự cố hiển thị' : 'Không thể hiển thị mục này');
    const description =
      this.props.description ??
      'Một lỗi bất ngờ đã xảy ra. Bạn có thể thử tải lại mục này hoặc làm mới trình duyệt.';

    const card = (
      <section
        role="alert"
        className="card stack-md"
        style={{
          maxWidth: 520,
          width: '100%',
          margin: variant === 'page' ? '0 auto' : '24px auto',
          textAlign: 'center',
          alignItems: 'center',
          padding: '28px 24px',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 48,
            height: 48,
            borderRadius: '50%',
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AlertTriangle size={24} />
        </div>
        <div className="stack-xs">
          <h1 className="card-title" style={{ marginBottom: 0 }}>
            {title}
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.94rem', margin: 0 }}>
            {description}
          </p>
        </div>
        <div className="row-wrap" style={{ justifyContent: 'center' }}>
          <Button type="button" onClick={this.handleReset}>
            <RefreshCw size={16} aria-hidden="true" />
            Thử lại
          </Button>
          {variant === 'page' && (
            <Button type="button" variant="secondary" onClick={this.handleReload}>
              Tải lại trang
            </Button>
          )}
        </div>
      </section>
    );

    if (variant === 'page') {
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
          {card}
        </main>
      );
    }

    return card;
  }
}
