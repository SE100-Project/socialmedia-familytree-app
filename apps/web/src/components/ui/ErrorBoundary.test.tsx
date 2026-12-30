import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { setLanguage } from '../../lib/i18n';
import { ErrorBoundary } from './ErrorBoundary';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Synthetic render failure');
  }
  return <div>Nội dung an toàn</div>;
}

describe('ErrorBoundary & NotFoundPage', () => {
  afterEach(() => {
    cleanup();
    setLanguage('vi');
    vi.restoreAllMocks();
  });

  it('chặn lỗi render và cho phép khôi phục khi bấm Thử lại', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;

    function Wrapper() {
      return <ThrowingChild shouldThrow={broken} />;
    }

    render(
      <ErrorBoundary variant="section" title="Không thể hiển thị mục này">
        <Wrapper />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Không thể hiển thị mục này')).toBeTruthy();

    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(screen.getByText('Nội dung an toàn')).toBeTruthy();
  });

  it('tự khôi phục ErrorBoundary khi resetKey thay đổi', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeTruthy();

    rerender(
      <ErrorBoundary resetKey="/b">
        <ThrowingChild shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Nội dung an toàn')).toBeTruthy();
  });

  it('hiển thị trang 404 thân thiện cho đường dẫn không tồn tại', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/duong-dan-khong-ton-tai']}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText('Không tìm thấy trang này', undefined, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Về trang đăng nhập' })).toBeTruthy();
  });

  it('dịch tiêu đề gốc đúng một lần khi giao diện là tiếng Anh', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setLanguage('en');

    render(
      <ErrorBoundary variant="section" title="Không thể hiển thị trang này">
        <ThrowingChild shouldThrow={true} />
      </ErrorBoundary>,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: 'Unable to display this page' }),
    ).toBeTruthy();
  });
});
