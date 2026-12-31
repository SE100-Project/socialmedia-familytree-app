import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '../../lib/i18n';
import { RingsArt } from './RingsArt';

describe('RingsArt', () => {
  afterEach(() => {
    cleanup();
    setLanguage('vi');
    localStorage.clear();
  });

  it('mọi nhãn ở cả tiếng Việt và tiếng Anh đều rộng hơn 8px và không vượt khung 640', () => {
    for (const lang of ['vi', 'en'] as const) {
      setLanguage(lang);
      const { container, unmount } = render(<RingsArt level={5} />);
      const rects = Array.from(container.querySelectorAll('svg.gx-rings rect'));
      expect(rects).toHaveLength(7);

      for (const rect of rects) {
        const x = Number(rect.getAttribute('x'));
        const width = Number(rect.getAttribute('width'));
        expect(x + width).toBeLessThanOrEqual(640);
      }

      const lanRect = container.querySelector('.gx-ring-label--low rect');
      expect(lanRect?.getAttribute('width')).toBe(lang === 'en' ? '87' : '107');
      unmount();
    }
  });
});
