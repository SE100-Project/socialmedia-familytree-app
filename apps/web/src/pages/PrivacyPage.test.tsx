import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { PrivacyPage } from './PrivacyPage';

afterEach(() => {
  cleanup();
});

describe('PrivacyPage', () => {
  it('hiển thị đầy đủ chính sách quyền riêng tư và liên kết quay lại đăng nhập', () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { name: 'Chính sách quyền riêng tư' })).toBeTruthy();
    expect(screen.getByText(/Đăng nhập bằng Google/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Quay lại đăng nhập' }).getAttribute('href')).toBe(
      '/login',
    );
  });
});
