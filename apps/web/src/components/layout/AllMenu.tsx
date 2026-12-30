import { LayoutGrid, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import { normalizeSearchText } from '../../lib/text';
import { usePopover } from '../../lib/use-popover';
import type { NavItem, Navigation } from './navigation';

type AllMenuTone = 'family' | 'contrib' | 'admin';

type AllMenuSection = {
  title: string;
  tone: AllMenuTone;
  items: NavItem[];
};

export function AllMenu({ nav }: { nav: Navigation }) {
  const t = useT();
  const { open, close, toggle, popoverId, wrapRef, triggerRef } = usePopover();
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      searchInputRef.current?.focus();
    }
  }, [open]);

  const sections = useMemo<AllMenuSection[]>(() => {
    const familyItems: NavItem[] = [
      ...nav.tabs.filter((item) => item.to === '/tree' || item.to === '/calendar'),
      ...nav.personal.filter((item) => !item.to.startsWith('/funds')),
    ];
    const contribItems: NavItem[] = [
      ...nav.tabs.filter((item) => item.to === '/funds'),
      ...nav.personal.filter((item) => item.to.startsWith('/funds')),
    ];

    const result: AllMenuSection[] = [];
    if (familyItems.length > 0) {
      result.push({ title: 'Gia đình', tone: 'family', items: familyItems });
    }
    if (contribItems.length > 0) {
      result.push({ title: 'Đóng góp', tone: 'contrib', items: contribItems });
    }
    for (const group of nav.groups) {
      if (group.items.length > 0) {
        result.push({ title: group.title, tone: 'admin', items: group.items });
      }
    }
    return result;
  }, [nav]);

  const normalizedQuery = normalizeSearchText(query);

  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return sections;
    return sections
      .map((section) => ({
        ...section,
        items: section.items.filter((item) =>
          normalizeSearchText(t(item.label)).includes(normalizedQuery),
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [sections, normalizedQuery, t]);

  return (
    <div className="all-menu-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="topbar-icon-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        aria-label={t('Menu')}
        title={t('Menu')}
        onClick={toggle}
      >
        <LayoutGrid size={22} aria-hidden="true" />
      </button>

      {open && (
        <div id={popoverId} role="dialog" aria-label={t('Menu')} className="all-menu-panel">
          <h2 className="all-menu-title">{t('Menu')}</h2>
          <div className="all-menu-grid">
            <div className="all-menu-card">
              <div className="all-menu-search">
                <Search size={18} className="all-menu-search-icon" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  type="search"
                  className="all-menu-search-input"
                  placeholder={t('Tìm trong menu')}
                  aria-label={t('Tìm trong menu')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>

              {filteredSections.length === 0 ? (
                <p className="all-menu-empty">{t('Không tìm thấy')}</p>
              ) : (
                <div className="all-menu-sections">
                  {filteredSections.map((section) => (
                    <section key={section.title} className="all-menu-section">
                      <h3 className="all-menu-section-title">{t(section.title)}</h3>
                      <div className="all-menu-list">
                        {section.items.map((item) => {
                          const Icon = item.icon;
                          return (
                            <Link
                              key={item.to}
                              to={item.to}
                              className="all-menu-item"
                              onClick={() => close()}
                            >
                              <span
                                className={`all-menu-item-icon all-menu-item-icon--${section.tone}`}
                                aria-hidden="true"
                              >
                                <Icon size={20} />
                              </span>
                              <span className="all-menu-item-label">{t(item.label)}</span>
                            </Link>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>

            {nav.create.length > 0 && (
              <div className="all-menu-card all-menu-create-card">
                <h3 className="all-menu-create-title">{t('Tạo')}</h3>
                <div className="all-menu-create-list">
                  {nav.create.map((item) => {
                    const Icon = item.icon;
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        className="all-menu-create-item"
                        onClick={() => close()}
                      >
                        <span className="all-menu-create-icon" aria-hidden="true">
                          <Icon size={20} />
                        </span>
                        <span className="all-menu-create-label">{t(item.label)}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
