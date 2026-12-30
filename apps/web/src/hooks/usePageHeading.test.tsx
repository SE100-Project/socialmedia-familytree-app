import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { Link, MemoryRouter, Route, Routes, useSearchParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePageHeading } from './usePageHeading';

function LateHeading() {
  const [name, setName] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setName('Nguyễn Minh An'), 20);
    return () => window.clearTimeout(timer);
  }, []);
  return name ? <h1>{name}</h1> : <p>Đang tải</p>;
}

function Funds() {
  const [params] = useSearchParams();
  return <h1>{params.get('tab') === 'mine' ? 'Đóng góp của tôi' : 'Quỹ họ'}</h1>;
}

function App() {
  usePageHeading();
  return (
    <>
      <nav>
        <Link to="/funds">Quỹ</Link>
        <Link to="/funds?tab=mine">Của tôi</Link>
        <Link to="/profile/1">Hồ sơ</Link>
        <Link to="/search">Tìm</Link>
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<h1>Bảng tin</h1>} />
          <Route path="/funds" element={<Funds />} />
          <Route path="/profile/:id" element={<LateHeading />} />
          <Route
            path="/search"
            element={
              <>
                <h1>Thành viên</h1>
                <input aria-label="Tên" autoFocus />
              </>
            }
          />
        </Routes>
      </main>
    </>
  );
}

const open = (name: string) => {
  const link = screen.getByRole('link', { name });
  link.focus();
  fireEvent.click(link);
};

beforeEach(() => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('usePageHeading', () => {
  it('mở trang lần đầu thì đặt tiêu đề trình duyệt, không giành tiêu điểm', () => {
    expect(document.title).toBe('Bảng tin | Gia Phả Số');
    expect(document.activeElement).toBe(document.body);
  });

  it('đổi trang thì tiêu điểm về h1 mà không cuộn trang', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    open('Quỹ');
    const heading = screen.getByRole('heading', { name: 'Quỹ họ' });
    expect(document.activeElement).toBe(heading);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(document.title).toBe('Quỹ họ | Gia Phả Số');
  });

  it('chỉ đổi tham số thì giữ tiêu điểm, tiêu đề trình duyệt vẫn đổi theo', async () => {
    open('Quỹ');
    open('Của tôi');
    await waitFor(() => expect(document.title).toBe('Đóng góp của tôi | Gia Phả Số'));
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Của tôi' }));
  });

  it('h1 hiện sau khi tải xong thì tiêu điểm chuyển tới lúc đó', async () => {
    open('Hồ sơ');
    expect(document.title).toBe('Gia Phả Số');
    const heading = await screen.findByRole('heading', { name: 'Nguyễn Minh An' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(document.title).toBe('Nguyễn Minh An | Gia Phả Số');
  });

  it('trang tự đưa tiêu điểm vào ô nhập thì không giành lại', async () => {
    open('Tìm');
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByLabelText('Tên'));
  });

  it('chỉ theo dõi #root, không phản ứng với phần tử gắn ngoài #root', async () => {
    cleanup();
    const root = document.createElement('div');
    root.id = 'root';
    document.body.appendChild(root);
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    try {
      render(
        <MemoryRouter>
          <App />
        </MemoryRouter>,
        { container: root },
      );

      setTimeoutSpy.mockClear();
      const portal = document.createElement('div');
      portal.textContent = 'Hộp thoại ngoài root';
      document.body.appendChild(portal);
      await act(async () => {});
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      portal.remove();
    } finally {
      cleanup();
      root.remove();
    }
  });
});
