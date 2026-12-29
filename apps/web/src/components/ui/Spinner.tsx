import type { CSSProperties } from 'react';

export type SpinnerSize = 'sm' | 'md' | 'lg';
export type SpinnerTone = 'brand' | 'current';
export type SpinnerProps = { size?: SpinnerSize; fullPage?: boolean; tone?: SpinnerTone };

const sizes: Record<SpinnerSize, number> = { sm: 14, md: 22, lg: 32 };

export function Spinner({ size = 'md', fullPage = false, tone = 'brand' }: SpinnerProps) {
  const toneStyle: CSSProperties =
    tone === 'current'
      ? {
          border: '2px solid color-mix(in srgb, currentColor 28%, transparent)',
          borderTopColor: 'currentColor',
        }
      : {
          border: '3px solid var(--border)',
          borderTopColor: 'var(--brand-primary)',
        };

  const spinner = (
    <span
      aria-label="Đang tải"
      role="status"
      style={{ ...styles.spinner, ...toneStyle, width: sizes[size], height: sizes[size] }}
    />
  );
  return fullPage ? <div style={styles.fullPage}>{spinner}</div> : spinner;
}

const styles: Record<string, CSSProperties> = {
  spinner: {
    display: 'inline-block',
    flexShrink: 0,
    borderRadius: '50%',
    animation: 'spin 0.8s linear infinite',
  },
  fullPage: {
    display: 'grid',
    placeItems: 'center',
    minHeight: 180,
  },
};
