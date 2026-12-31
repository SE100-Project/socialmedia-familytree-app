import './brand-mark.css';

export interface BrandMarkProps {
  size?: number;
  tone: 'on-chrome' | 'on-page';
  className?: string;
}

export function BrandMark({ size = 40, tone, className }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={['brand-mark', `brand-mark--${tone}`, className ?? ''].filter(Boolean).join(' ')}
    >
      <path
        className="brand-mark-outer"
        d="M26.667 2.85A18.4 18.4 0 1 1 2.769 13.546"
        strokeWidth="3.2"
      />
      <path
        className="brand-mark-inner"
        d="M24.145 30.663A11.44 11.44 0 1 1 31.249 17.916"
        strokeWidth="3.12"
      />
      <circle className="brand-mark-center" cx="20" cy="20" r="5.5" />
    </svg>
  );
}
