import { useId } from 'react';
import { useT } from '../../lib/i18n';
import type { CalendarType } from '../../lib/lunar';
import { solarToLunar } from '../../lib/lunar';
import { Input } from '../ui';
import { formatFullDate, lunarFullText, lunarMonthText } from './calendar-model';
import {
  hasLeapMonth,
  readDate,
  switchCalendar,
  toSolarDate,
  type EventDateValue,
} from './event-form';

const CALENDARS: { value: CalendarType; label: string }[] = [
  { value: 'SOLAR', label: 'Dương lịch' },
  { value: 'LUNAR', label: 'Âm lịch' },
];

export function EventDateField({
  id,
  value,
  error,
  errorId,
  disabled,
  onChange,
}: {
  id: string;
  value: EventDateValue;
  error?: string;
  errorId: string;
  disabled?: boolean;
  onChange: (value: EventDateValue) => void;
}) {
  const t = useT();
  const radioName = useId();
  const canLeap = hasLeapMonth(value);
  const described = error ? errorId : undefined;

  const changeLunar = (patch: Partial<EventDateValue>) => {
    const next = { ...value, ...patch };
    onChange({ ...next, isLeapMonth: next.isLeapMonth && hasLeapMonth(next) });
  };

  return (
    <div className="cal-date-field">
      <div className="segmented" role="radiogroup" aria-label={t('Loại lịch')}>
        {CALENDARS.map(({ value: calendar, label }) => (
          <label key={calendar} className="segmented-option">
            <input
              type="radio"
              name={radioName}
              checked={value.calendar === calendar}
              disabled={disabled}
              onChange={() => onChange(switchCalendar(value, calendar))}
            />
            <span>{t(label)}</span>
          </label>
        ))}
      </div>

      {value.calendar === 'SOLAR' ? (
        <Input
          id={id}
          type="date"
          min="1800-01-01"
          max="2200-12-31"
          value={value.solar}
          hasError={Boolean(error)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={described}
          onChange={(event) => onChange({ ...value, solar: event.target.value })}
        />
      ) : (
        <div className="cal-lunar-inputs">
          <select
            id={id}
            className={`select-input${error ? ' has-error' : ''}`}
            aria-label={t('Ngày âm')}
            aria-invalid={Boolean(error)}
            aria-describedby={described}
            value={value.day}
            disabled={disabled}
            onChange={(event) => changeLunar({ day: event.target.value })}
          >
            <option value="">{t('Ngày')}</option>
            {Array.from({ length: 30 }, (_, index) => String(index + 1)).map((day) => (
              <option key={day} value={day}>
                {day}
              </option>
            ))}
          </select>
          <select
            className={`select-input${error ? ' has-error' : ''}`}
            aria-label={t('Tháng âm')}
            aria-invalid={Boolean(error)}
            aria-describedby={described}
            value={value.month}
            disabled={disabled}
            onChange={(event) => changeLunar({ month: event.target.value })}
          >
            <option value="">{t('Tháng')}</option>
            {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => (
              <option key={month} value={month}>
                {t('Tháng {month}', { month: lunarMonthText(t, month, false) })}
              </option>
            ))}
          </select>
          <Input
            inputMode="numeric"
            maxLength={4}
            aria-label={t('Năm âm')}
            aria-invalid={Boolean(error)}
            aria-describedby={described}
            placeholder={t('Năm')}
            value={value.year}
            hasError={Boolean(error)}
            disabled={disabled}
            onChange={(event) => changeLunar({ year: event.target.value.replace(/\D/g, '') })}
          />
        </div>
      )}
      {value.calendar === 'LUNAR' && canLeap && (
        <label className="cal-check">
          <input
            type="checkbox"
            checked={value.isLeapMonth}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, isLeapMonth: event.target.checked })}
          />
          <span>{t('Tháng nhuận')}</span>
        </label>
      )}
      <OtherCalendarDate value={value} />
    </div>
  );
}

function OtherCalendarDate({ value }: { value: EventDateValue }) {
  const t = useT();
  const date = readDate(value);
  const solar = date && toSolarDate(date);
  if (!solar) return null;
  return (
    <p className="cal-date-other" aria-live="polite">
      {value.calendar === 'SOLAR'
        ? lunarFullText(t, solarToLunar(solar))
        : formatFullDate(t, solar)}
    </p>
  );
}
