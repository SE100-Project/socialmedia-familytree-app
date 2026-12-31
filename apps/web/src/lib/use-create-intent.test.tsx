import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCreateIntent } from './use-create-intent';

afterEach(() => {
  cleanup();
});

function TestHarness({
  ready,
  allowed,
  onOpen,
  reopenTo,
}: {
  ready: boolean;
  allowed: boolean;
  onOpen: () => void;
  reopenTo?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();

  useCreateIntent({ ready, allowed, onOpen });

  return (
    <div>
      <span data-testid="search">{location.search}</span>
      {reopenTo && (
        <button type="button" onClick={() => navigate(reopenTo)}>
          Reopen
        </button>
      )}
    </div>
  );
}

describe('useCreateIntent', () => {
  it('gọi onOpen đúng một lần, xóa new khỏi URL và giữ lại tham số khác', () => {
    const onOpen = vi.fn();
    render(
      <MemoryRouter initialEntries={['/funds?tab=campaigns&fundId=f1&new=1']}>
        <TestHarness ready allowed onOpen={onOpen} />
      </MemoryRouter>,
    );

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('search').textContent).toBe('?tab=campaigns&fundId=f1');
  });

  it('không gọi onOpen khi allowed=false nhưng vẫn xóa new khỏi URL', () => {
    const onOpen = vi.fn();
    render(
      <MemoryRouter initialEntries={['/branches?new=1&sort=name']}>
        <TestHarness ready allowed={false} onOpen={onOpen} />
      </MemoryRouter>,
    );

    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('search').textContent).toBe('?sort=name');
  });

  it('chờ ready=true rồi mới gọi onOpen và xóa new', () => {
    const onOpen = vi.fn();
    function ReadyWrapper() {
      const [ready, setReady] = useState(false);
      return (
        <>
          <TestHarness ready={ready} allowed onOpen={onOpen} />
          <button type="button" onClick={() => setReady(true)}>
            Mark ready
          </button>
        </>
      );
    }

    render(
      <MemoryRouter initialEntries={['/funds?tab=campaigns&new=1']}>
        <ReadyWrapper />
      </MemoryRouter>,
    );

    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId('search').textContent).toBe('?tab=campaigns&new=1');

    fireEvent.click(screen.getByRole('button', { name: 'Mark ready' }));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('search').textContent).toBe('?tab=campaigns');
  });

  it('mở lại được lần thứ hai khi bấm Tạo trên đúng trang hiện tại', () => {
    const onOpen = vi.fn();
    render(
      <MemoryRouter initialEntries={['/?new=1']}>
        <TestHarness ready allowed onOpen={onOpen} reopenTo="/?new=1" />
      </MemoryRouter>,
    );

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('search').textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));

    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('search').textContent).toBe('');
  });

  it('chạy đúng một lần trong StrictMode', () => {
    const onOpen = vi.fn();
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/profiles?new=1&q=an']}>
          <TestHarness ready allowed onOpen={onOpen} />
        </MemoryRouter>
      </StrictMode>,
    );

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('search').textContent).toBe('?q=an');
  });
});
