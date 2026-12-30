import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../lib/i18n';
import type { TreeMember } from '../../lib/tree-api';

export interface TreeSearchProps {
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly TreeMember[];
  selectedId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPickSuggestion: (memberId: string) => void;
  className?: string;
  alwaysInput?: boolean;
}

export function TreeSearch({
  value,
  onChange,
  suggestions,
  selectedId,
  open,
  onOpenChange,
  onPickSuggestion,
  className,
  alwaysInput = false,
}: TreeSearchProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const isExpanded = alwaysInput || open || value.length > 0;
  const hasQuery = value.trim().length > 0;
  const showDropdown = isExpanded && dropdownOpen && hasQuery;

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  useEffect(() => {
    if (!showDropdown || suggestions.length === 0) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex((idx) => (idx >= suggestions.length ? 0 : idx));
  }, [showDropdown, suggestions.length]);

  if (!isExpanded) {
    return (
      <div className={['tr-search', className ?? ''].filter(Boolean).join(' ')}>
        <button
          type="button"
          className="tr-icon-btn"
          aria-label={t('Tìm trên cây')}
          title={t('Tìm trên cây')}
          onClick={() => {
            onOpenChange(true);
            setDropdownOpen(true);
          }}
        >
          <Search size={18} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={['tr-search', className ?? ''].filter(Boolean).join(' ')}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
          setDropdownOpen(false);
          if (!alwaysInput && !value.trim()) {
            onOpenChange(false);
          }
        }
      }}
    >
      <div className="tr-search-box">
        <Search size={16} className="tr-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          className="tr-search-input"
          placeholder={t('Tìm trên cây...')}
          aria-label={t('Tìm trên cây')}
          aria-expanded={showDropdown}
          aria-controls={
            showDropdown && suggestions.length > 0 ? 'tr-search-suggestions' : undefined
          }
          aria-activedescendant={
            showDropdown && activeIndex >= 0 && suggestions[activeIndex]
              ? `tr-search-opt-${activeIndex}`
              : undefined
          }
          value={value}
          onFocus={() => setDropdownOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setActiveIndex(-1);
            setDropdownOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setDropdownOpen(false);
              setActiveIndex(-1);
              if (!value.trim()) {
                onOpenChange(false);
              }
              return;
            }
            if (suggestions.length === 0) return;
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setDropdownOpen(true);
              setActiveIndex((idx) => (idx + 1) % suggestions.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setDropdownOpen(true);
              setActiveIndex((idx) => (idx <= 0 ? suggestions.length - 1 : idx - 1));
            } else if (e.key === 'Enter' && showDropdown && activeIndex >= 0) {
              e.preventDefault();
              const chosen = suggestions[activeIndex];
              if (chosen) {
                setDropdownOpen(false);
                onPickSuggestion(chosen.id);
              }
            }
          }}
        />
        {(value.length > 0 || !alwaysInput) && (
          <button
            type="button"
            className="tr-search-clear"
            aria-label={value.length > 0 ? t('Xóa tìm kiếm') : t('Đóng tìm kiếm')}
            onClick={() => {
              if (value.length > 0) {
                onChange('');
                setActiveIndex(-1);
                inputRef.current?.focus();
              } else {
                setDropdownOpen(false);
                onOpenChange(false);
              }
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {showDropdown && (
        <div className="tr-search-dropdown">
          {suggestions.length > 0 ? (
            <ul
              id="tr-search-suggestions"
              role="listbox"
              aria-label={t('Gợi ý thành viên')}
              className="tr-outline"
            >
              {suggestions.map((member, index) => {
                const metaParts = [
                  member.generation != null
                    ? t('Đời {generation}', { generation: member.generation })
                    : null,
                  member.branchName,
                ].filter(Boolean);

                return (
                  <li
                    key={member.id}
                    id={`tr-search-opt-${index}`}
                    role="option"
                    aria-selected={activeIndex === index || selectedId === member.id}
                    className={`tr-search-option${activeIndex === index ? ' is-active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => {
                      setDropdownOpen(false);
                      onPickSuggestion(member.id);
                    }}
                  >
                    <strong>{member.isAnonymous ? t('Khuyết danh') : member.displayName}</strong>
                    {metaParts.length > 0 && (
                      <span className="tr-search-option-meta">{metaParts.join(', ')}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="tr-search-empty">
              <p role="status">{t('Không thấy trên phần cây đang mở')}</p>
              <Link
                to={`/profiles?q=${encodeURIComponent(value.trim())}`}
                className="tr-search-empty-link"
              >
                {t('Tìm trong Thành viên')}
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
