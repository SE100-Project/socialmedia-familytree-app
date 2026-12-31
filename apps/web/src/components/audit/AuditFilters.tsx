import { SlidersHorizontal } from 'lucide-react';
import { useId, useState } from 'react';
import type { AuditFilterOption } from '../../lib/audit-api';
import type { BranchView } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { Button, FormField, Input } from '../ui';
import '../calendar/calendar.css';
import './audit.css';

export type AuditFilterValues = {
  entityType: string;
  action: string;
  branchId: string;
  from: string;
  to: string;
};

export function AuditFilters({
  values,
  chips,
  entityOptions,
  actionOptions,
  branches,
  recentFrom,
  rangeInvalid,
  onChange,
  onClear,
}: {
  values: AuditFilterValues;
  chips: readonly AuditFilterOption[];
  entityOptions: readonly AuditFilterOption[];
  actionOptions: readonly AuditFilterOption[];
  /** `null` khi người xem không được lọc theo chi. */
  branches: readonly BranchView[] | null;
  recentFrom: string;
  rangeInvalid: boolean;
  onChange: (patch: Partial<AuditFilterValues>) => void;
  onClear: () => void;
}) {
  const t = useT();
  const panelId = useId();
  const recent = values.from === recentFrom && !values.to;
  const hiddenCount = [
    values.entityType && !chips.some((chip) => chip.value === values.entityType),
    values.action,
    values.branchId,
    (values.from || values.to) && !recent,
  ].filter(Boolean).length;
  const [open, setOpen] = useState(hiddenCount > 0);
  const anyFilter = Object.values(values).some(Boolean);

  const select = (
    key: 'entityType' | 'action' | 'branchId',
    label: string,
    options: readonly AuditFilterOption[],
  ) => (
    <FormField label={label} htmlFor={`audit-filter-${key}`}>
      <select
        id={`audit-filter-${key}`}
        className="select-input"
        value={values[key]}
        onChange={(event) => onChange({ [key]: event.target.value })}
      >
        {options.map((option) => (
          <option key={option.value || 'ALL'} value={option.value}>
            {t(option.label)}
          </option>
        ))}
      </select>
    </FormField>
  );

  return (
    <>
      <div className="au-toolbar">
        <div className="au-chips" role="group" aria-label={t('Nhóm việc')}>
          {chips.map((chip) => (
            <button
              key={chip.value || 'ALL'}
              type="button"
              className="cal-pill"
              aria-pressed={values.entityType === chip.value}
              onClick={() => onChange({ entityType: chip.value })}
            >
              {t(chip.label)}
            </button>
          ))}
        </div>
        <div className="au-tools">
          <button
            type="button"
            className="cal-pill"
            aria-pressed={recent}
            onClick={() => onChange({ from: recent ? '' : recentFrom, to: '' })}
          >
            {t('7 ngày gần đây')}
          </button>
          <button
            type="button"
            className="cal-pill"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((shown) => !shown)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            {hiddenCount > 0 ? t('Bộ lọc ({count})', { count: hiddenCount }) : t('Bộ lọc')}
          </button>
        </div>
      </div>

      {open && (
        <section id={panelId} className="rq-card au-panel" aria-label={t('Bộ lọc')}>
          {select('entityType', t('Nhóm việc'), entityOptions)}
          {select('action', t('Việc đã làm'), actionOptions)}
          {branches &&
            select('branchId', t('Chi'), [
              { value: '', label: t('Tất cả các chi') },
              ...branches.map((branch) => ({ value: branch.id, label: branch.name })),
            ])}
          <FormField label={t('Từ ngày')} htmlFor="audit-filter-from">
            <Input
              id="audit-filter-from"
              type="date"
              value={values.from}
              hasError={rangeInvalid}
              aria-invalid={rangeInvalid || undefined}
              aria-describedby={rangeInvalid ? 'audit-range-error' : undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
          </FormField>
          <FormField label={t('Đến ngày')} htmlFor="audit-filter-to">
            <Input
              id="audit-filter-to"
              type="date"
              value={values.to}
              hasError={rangeInvalid}
              aria-invalid={rangeInvalid || undefined}
              aria-describedby={rangeInvalid ? 'audit-range-error' : undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </FormField>
          {(rangeInvalid || anyFilter) && (
            <div className="au-panel-end">
              {rangeInvalid && (
                <p id="audit-range-error" role="alert" className="au-error">
                  {t('Từ ngày phải trước hoặc trùng đến ngày.')}
                </p>
              )}
              {anyFilter && (
                <Button type="button" size="sm" variant="secondary" onClick={onClear}>
                  {t('Xóa bộ lọc')}
                </Button>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}
