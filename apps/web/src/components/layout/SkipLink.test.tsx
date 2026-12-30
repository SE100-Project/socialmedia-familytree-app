import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { MAIN_CONTENT_ID, SkipLink } from './SkipLink';

afterEach(() => {
  cleanup();
  setLanguage('vi');
});

function renderShell() {
  render(
    <>
      <SkipLink />
      <button type="button">Menu</button>
      <main id={MAIN_CONTENT_ID} tabIndex={-1}>
        Nội dung
      </main>
    </>,
  );
}

describe('SkipLink', () => {
  it('đưa tiêu điểm tới vùng nội dung và không đổi đường dẫn', () => {
    renderShell();
    const before = window.location.href;
    const link = screen.getByRole('link', { name: 'Tới nội dung chính' });
    expect(link.getAttribute('href')).toBe(`#${MAIN_CONTENT_ID}`);

    fireEvent.click(link);
    expect(document.activeElement).toBe(screen.getByRole('main'));
    expect(window.location.href).toBe(before);
  });

  it('có bản tiếng Anh', () => {
    setLanguage('en');
    renderShell();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeTruthy();
  });
});
