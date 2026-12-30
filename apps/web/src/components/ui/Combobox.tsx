import { ChevronDown, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { normalizeSearchText } from '../../lib/text';

export type ComboboxProps<T> = {
  id: string;
  items: T[];
  value: string;
  onChange: (key: string) => void;
  getKey: (item: T) => string;
  getLabel: (item: T) => string;
  getDescription?: (item: T) => ReactNode;
  /** Chuỗi bổ sung dùng để lọc (ví dụ tên chi, "đời 5"). */
  getSearchText?: (item: T) => string;
  placeholder?: string;
  emptyText?: string;
  hasError?: boolean;
  disabled?: boolean;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  /** Số mục hiển thị tối đa trong danh sách. */
  maxResults?: number;
};

export function Combobox<T>({
  id,
  items,
  value,
  onChange,
  getKey,
  getLabel,
  getDescription,
  getSearchText,
  placeholder,
  emptyText,
  hasError,
  disabled,
  maxResults = 50,
  ...aria
}: ComboboxProps<T>) {
  const t = useT();
  const resolvedPlaceholder = placeholder ?? t('Gõ để tìm...');
  const resolvedEmptyText = emptyText ?? t('Không có kết quả phù hợp');
  const listId = `${useId()}-list`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const selected = useMemo(
    () => items.find((item) => getKey(item) === value) ?? null,
    [items, value, getKey],
  );

  const filtered = useMemo(() => {
    const q = normalizeSearchText(query);
    const list = q
      ? items.filter((item) =>
          normalizeSearchText(`${getLabel(item)} ${getSearchText?.(item) ?? ''}`).includes(q),
        )
      : items;
    return list.slice(0, maxResults);
  }, [items, query, getLabel, getSearchText, maxResults]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  // Ô nằm sát mép dưới thì danh sách mở ra ngoài màn hình.
  useEffect(() => {
    if (open) listRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  function moveTo(index: number) {
    setActiveIndex(index);
    listRef.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
  }

  function choose(item: T) {
    onChange(getKey(item));
    setQuery('');
    setOpen(false);
  }

  function clear() {
    onChange('');
    setQuery('');
    inputRef.current?.focus();
  }

  const inputValue = open ? query : selected ? getLabel(selected) : '';
  const activeId = open && filtered[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  return (
    <div ref={rootRef} className={`ui-combobox${open ? ' is-open' : ''}`}>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-describedby={aria['aria-describedby']}
        aria-invalid={aria['aria-invalid'] ?? hasError}
        disabled={disabled}
        className={`ui-input ui-combobox-input${hasError ? ' ui-input--error' : ''}`}
        placeholder={selected && open ? getLabel(selected) : resolvedPlaceholder}
        value={inputValue}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) setOpen(true);
            else moveTo(Math.max(0, Math.min(activeIndex + 1, filtered.length - 1)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveTo(Math.max(activeIndex - 1, 0));
          } else if (e.key === 'Enter') {
            if (open && filtered[activeIndex]) {
              e.preventDefault();
              choose(filtered[activeIndex]);
            }
          } else if (e.key === 'Escape') {
            if (open) {
              e.preventDefault();
              setOpen(false);
              setQuery('');
            }
          } else if (e.key === 'Tab') {
            setOpen(false);
            setQuery('');
          }
        }}
      />
      <span className="ui-combobox-actions">
        {selected && !disabled ? (
          <button
            type="button"
            className="ui-combobox-clear"
            aria-label={t('Bỏ chọn')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={clear}
          >
            <X size={15} aria-hidden="true" />
          </button>
        ) : (
          <ChevronDown size={16} aria-hidden="true" className="ui-combobox-chevron" />
        )}
      </span>
      {open && (
        <ul ref={listRef} id={listId} role="listbox" className="ui-combobox-list">
          {filtered.length === 0 ? (
            <li className="ui-combobox-empty" role="presentation">
              {resolvedEmptyText}
            </li>
          ) : (
            filtered.map((item, index) => {
              const key = getKey(item);
              const isSelected = key === value;
              return (
                <li
                  key={key}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  className={`ui-combobox-option${index === activeIndex ? ' is-active' : ''}${
                    isSelected ? ' is-selected' : ''
                  }`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(item)}
                >
                  <span className="ui-combobox-option-label">{getLabel(item)}</span>
                  {getDescription && (
                    <span className="ui-combobox-option-desc">{getDescription(item)}</span>
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
