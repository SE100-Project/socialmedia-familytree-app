import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';

export type TabItem<K extends string> = {
  id: K;
  label: string;
  icon?: ReactNode;
  badge?: number | null;
};

export type TabsProps<K extends string> = {
  /** Tiền tố id để liên kết tab ↔ panel: tab = `${idPrefix}-tab-${id}`, panel = `${idPrefix}-panel-${id}`. */
  idPrefix: string;
  label: string;
  tabs: TabItem<K>[];
  value: K;
  onChange: (id: K) => void;
};

export function tabPanelProps(idPrefix: string, id: string) {
  return {
    id: `${idPrefix}-panel-${id}`,
    role: 'tabpanel' as const,
    'aria-labelledby': `${idPrefix}-tab-${id}`,
  };
}

export function Tabs<K extends string>({ idPrefix, label, tabs, value, onChange }: TabsProps<K>) {
  const t = useT();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const tab = tabs[next];
    onChange(tab.id);
    refs.current[tab.id]?.focus();
  }

  return (
    <div className="ui-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[tab.id] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={active}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={active ? 0 : -1}
            className={`ui-tab${active ? ' active' : ''}`}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.badge === 'number' && tab.badge > 0 && (
              <span className="ui-tab-badge" aria-label={t('{count} mục', { count: tab.badge })}>
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
