import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __resetEnglishDictionaryForTest,
  getLanguage,
  initLanguage,
  LANGUAGE_STORAGE_KEY,
  loadEnglishDictionary,
  setLanguage,
  translate,
  useT,
} from './index';

function SampleLabel() {
  const t = useT();
  return (
    <div>
      <span data-testid="feed">{t('Bảng tin')}</span>
      <span data-testid="role">{t('Thành viên dòng họ')}</span>
      <span data-testid="code">{t('Mã tài khoản {code}', { code: 'ACC001' })}</span>
    </div>
  );
}

beforeEach(() => {
  localStorage.clear();
  setLanguage('vi');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  setLanguage('vi');
});

describe('i18n', () => {
  it('component dùng useT tự vẽ lại khi đổi ngôn ngữ và cập nhật <html lang>', () => {
    render(<SampleLabel />);
    expect(screen.getByTestId('feed').textContent).toBe('Bảng tin');
    expect(screen.getByTestId('role').textContent).toBe('Thành viên');
    expect(screen.getByTestId('code').textContent).toBe('Mã tài khoản ACC001');
    expect(document.documentElement.lang).toBe('vi');

    act(() => {
      setLanguage('en');
    });

    expect(screen.getByTestId('feed').textContent).toBe('Feed');
    expect(screen.getByTestId('role').textContent).toBe('Member');
    expect(screen.getByTestId('code').textContent).toBe('Account code ACC001');
    expect(document.documentElement.lang).toBe('en');
  });

  it('trả về nguyên chuỗi tiếng Việt khi thiếu bản dịch tiếng Anh và thay thế tham số', () => {
    expect(translate('en', 'Chuỗi chưa dịch')).toBe('Chuỗi chưa dịch');
    expect(translate('en', 'Đời {generation}', { generation: 4 })).toBe('Gen 4');
    expect(translate('vi', 'Đời {generation}', { generation: 4 })).toBe('Đời 4');
  });

  it('câu tiếng Anh chọn số ít hoặc số nhiều theo con số', () => {
    expect(translate('en', '{count} hồ sơ chờ xếp vị trí', { count: 1 })).toBe(
      '1 profile waiting to be placed',
    );
    expect(translate('en', '{count} hồ sơ chờ xếp vị trí', { count: 3 })).toBe(
      '3 profiles waiting to be placed',
    );
    expect(translate('en', '{count} lượt góp, còn {days} ngày', { count: '1', days: 0 })).toBe(
      '1 contribution, 0 days left',
    );
    expect(translate('vi', '{count} hồ sơ chờ xếp vị trí', { count: 1 })).toBe(
      '1 hồ sơ chờ xếp vị trí',
    );
  });

  it('vẫn đổi được ngôn ngữ trong phiên khi localStorage bị chặn', () => {
    const storageProto = Object.getPrototypeOf(window.localStorage) as Storage;
    vi.spyOn(storageProto, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(storageProto, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    render(<SampleLabel />);
    expect(screen.getByTestId('feed').textContent).toBe('Bảng tin');

    act(() => {
      setLanguage('en');
    });

    expect(getLanguage()).toBe('en');
    expect(screen.getByTestId('feed').textContent).toBe('Feed');
  });

  it('coi giá trị lạ trong localStorage là vi', () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, 'fr');
    expect(getLanguage()).toBe('vi');
    initLanguage();
    expect(document.documentElement.lang).toBe('vi');
  });

  it('tự tải lười từ điển tiếng Anh và vẽ lại component khi chuyển sang en lúc chưa có sẵn từ điển', async () => {
    __resetEnglishDictionaryForTest();
    render(<SampleLabel />);
    expect(screen.getByTestId('feed').textContent).toBe('Bảng tin');

    act(() => {
      setLanguage('en');
    });

    await waitFor(() => {
      expect(screen.getByTestId('feed').textContent).toBe('Feed');
    });
    expect(screen.getByTestId('role').textContent).toBe('Member');

    // Khôi phục từ điển cho các test khác nếu chạy chung worker
    await loadEnglishDictionary();
  });
});
