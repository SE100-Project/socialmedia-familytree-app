export type TreeSymbolKind =
  | 'alive'
  | 'deceased'
  | 'single'
  | 'married'
  | 'widowed'
  | 'divorced';

export type MaritalSymbolKind = 'married' | 'widowed' | 'divorced';

export const TREE_SYMBOL_LABELS: Record<TreeSymbolKind, string> = {
  alive: 'Còn sống',
  deceased: 'Đã mất',
  single: 'Chưa kết hôn',
  married: 'Đang kết hôn',
  widowed: 'Vợ hoặc chồng đã mất',
  divorced: 'Đã ly hôn',
};

export interface TreeSymbolLegendItem {
  kind: TreeSymbolKind;
  labelKey: string;
  group: 'life' | 'marital';
}

export const TREE_SYMBOL_LIST: readonly TreeSymbolLegendItem[] = [
  { kind: 'alive', labelKey: TREE_SYMBOL_LABELS.alive, group: 'life' },
  { kind: 'deceased', labelKey: TREE_SYMBOL_LABELS.deceased, group: 'life' },
  { kind: 'single', labelKey: TREE_SYMBOL_LABELS.single, group: 'marital' },
  { kind: 'married', labelKey: TREE_SYMBOL_LABELS.married, group: 'marital' },
  { kind: 'widowed', labelKey: TREE_SYMBOL_LABELS.widowed, group: 'marital' },
  { kind: 'divorced', labelKey: TREE_SYMBOL_LABELS.divorced, group: 'marital' },
];

const CANDLE_PATH =
  'M8 17.2H16C16.1111 17.2 16.2056 17.1611 16.2833 17.0833C16.3611 17.0056 16.4 16.9111 16.4 16.8V16.4H7.6V16.8C7.6 16.9111 7.63889 17.0056 7.71667 17.0833C7.79444 17.1611 7.88889 17.2 8 17.2ZM12 9.2C11.5 9.2 11.0722 9.02778 10.7167 8.68333C10.3722 8.32778 10.2 7.9 10.2 7.4C10.2 6.91111 10.35 6.48333 10.65 6.11667C10.95 5.75 11.2722 5.42222 11.6167 5.13333C11.6722 5.07778 11.7333 5.03889 11.8 5.01667C11.8667 4.99444 11.9333 4.98333 12 4.98333C12.0667 4.98333 12.1333 4.99444 12.2 5.01667C12.2667 5.03889 12.3278 5.07778 12.3833 5.13333C12.7278 5.42222 13.05 5.75 13.35 6.11667C13.65 6.48333 13.8 6.91111 13.8 7.4C13.8 7.9 13.6222 8.32778 13.2667 8.68333C12.9222 9.02778 12.5 9.2 12 9.2ZM11.2 15.2H12.8V11.2H11.2V15.2ZM12 8C12.1667 8 12.3056 7.94444 12.4167 7.83333C12.5389 7.71111 12.6 7.56667 12.6 7.4C12.6 7.2 12.5333 7.02222 12.4 6.86667C12.2778 6.7 12.1444 6.54444 12 6.4C11.8556 6.54444 11.7167 6.7 11.5833 6.86667C11.4611 7.02222 11.4 7.2 11.4 7.4C11.4 7.56667 11.4556 7.71111 11.5667 7.83333C11.6889 7.94444 11.8333 8 12 8ZM17.4 15.2C17.5667 15.2 17.7056 15.1444 17.8167 15.0333C17.9389 14.9111 18 14.7667 18 14.6C18 14.4333 17.9389 14.2944 17.8167 14.1833C17.7056 14.0611 17.5667 14 17.4 14C17.2333 14 17.0889 14.0611 16.9667 14.1833C16.8556 14.2944 16.8 14.4333 16.8 14.6C16.8 14.7667 16.8556 14.9111 16.9667 15.0333C17.0889 15.1444 17.2333 15.2 17.4 15.2ZM15.8 18.4H8.2C7.7 18.4 7.27222 18.2278 6.91667 17.8833C6.57222 17.5278 6.4 17.1 6.4 16.6V15.8C6.4 15.6333 6.45556 15.4944 6.56667 15.3833C6.68889 15.2611 6.83333 15.2 7 15.2H10V11.2C10 10.8667 10.1167 10.5833 10.35 10.35C10.5833 10.1167 10.8667 10 11.2 10H12.8C13.1333 10 13.4167 10.1167 13.65 10.35C13.8833 10.5833 14 10.8667 14 11.2V15.2H15.7C15.6667 15.1111 15.6389 15.0167 15.6167 14.9167C15.6056 14.8167 15.6 14.7111 15.6 14.6C15.6 14.1 15.7722 13.6778 16.1167 13.3333C16.4722 12.9778 16.9 12.8 17.4 12.8C17.9 12.8 18.3222 12.9778 18.6667 13.3333C19.0222 13.6778 19.2 14.1 19.2 14.6C19.2 15.0667 19.0444 15.4667 18.7333 15.8C18.4333 16.1333 18.0556 16.3278 17.6 16.3833V16.6C17.6 17.1 17.4222 17.5278 17.0667 17.8833C16.7222 18.2278 16.3 18.4 15.8 18.4Z';

const SYMBOL_BG: Record<TreeSymbolKind, string> = {
  alive: 'var(--success-soft)',
  deceased: 'var(--neutral)',
  single: 'var(--neutral-soft)',
  married: 'var(--gold)',
  widowed: 'var(--neutral-soft)',
  divorced: 'var(--danger-soft)',
};

export interface TreeSymbolProps {
  kind: TreeSymbolKind;
  size?: number;
  title?: string;
  className?: string;
  x?: number;
  y?: number;
}

export function TreeSymbol({ kind, size = 24, title, className, x, y }: TreeSymbolProps) {
  return (
    <svg
      width={size}
      height={size}
      x={x}
      y={y}
      viewBox="0 0 24 24"
      fill="none"
      className={['tr-symbol', className ?? ''].filter(Boolean).join(' ')}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      <circle
        cx="12"
        cy="12"
        r="11"
        fill={SYMBOL_BG[kind]}
        stroke="var(--bg-surface)"
        strokeWidth="2"
      />
      {kind === 'alive' && <circle cx="12" cy="12" r="5" fill="var(--success-fill)" />}
      {kind === 'deceased' && <path d={CANDLE_PATH} fill="var(--text-on-fill)" />}
      {kind === 'single' && (
        <circle cx="12" cy="12" r="4" stroke="var(--text-secondary)" strokeWidth="2" />
      )}
      {kind === 'married' && (
        <>
          <circle cx="9" cy="12" r="4" stroke="var(--text-on-gold)" strokeWidth="2" />
          <circle cx="15" cy="12" r="4" stroke="var(--text-on-gold)" strokeWidth="2" />
        </>
      )}
      {kind === 'widowed' && (
        <>
          <circle cx="9" cy="12" r="4" stroke="var(--text-secondary)" strokeWidth="2" />
          <circle cx="15" cy="12" r="4" stroke="var(--brand-accent)" strokeWidth="2" />
        </>
      )}
      {kind === 'divorced' && (
        <>
          <circle cx="7" cy="12" r="4" stroke="var(--danger)" strokeWidth="2" />
          <circle cx="17" cy="12" r="4" stroke="var(--danger)" strokeWidth="2" />
          <rect x="11.25" y="4" width="1.5" height="16" rx="0.75" fill="var(--danger)" />
        </>
      )}
    </svg>
  );
}
