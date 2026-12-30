import { TriangleAlert } from 'lucide-react';
import { getTodayVietnamDateKey } from '../../lib/date';
import type { CalendarType } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { FormField, Input } from '../ui';
import type { Succession } from './use-succession';

export const DEATH_FIELD_IDS = {
  deathDate: 'succ-death-date',
  deathCalendar: 'succ-death-calendar',
  burialPlace: 'succ-burial-place',
} as const;

/** Khi không còn Trưởng chi nào để hỏi ý kiến: dựa vào biên bản, và ghi nhận qua đời nếu chưa có. */
export function DeathStep({ succession }: { succession: Succession }) {
  const t = useT();
  const { values, errors, update, checkField, incumbentAlive, confirmDeceased } = succession;
  const errorOf = (field: keyof typeof DEATH_FIELD_IDS) =>
    errors[field] ? t(errors[field]) : undefined;
  const describe = (field: keyof typeof DEATH_FIELD_IDS) =>
    errors[field] ? `${DEATH_FIELD_IDS[field]}-error` : undefined;

  return (
    <section className="rq-card sc-stack" aria-labelledby="fallback-title">
      <h2 id="fallback-title" className="rq-card-title">
        {t('Ý kiến các chi')}
      </h2>
      <div role="note" className="rq-banner rq-banner--warning">
        <TriangleAlert size={20} aria-hidden="true" className="rq-banner-icon" />
        <span className="rq-banner-body">
          {t('Dòng họ không còn Trưởng chi nào, cần biên bản họp họ.')}
        </span>
      </div>

      {incumbentAlive && (
        <label className={`sc-check${confirmDeceased ? ' is-checked' : ''}`}>
          <input
            type="checkbox"
            checked={confirmDeceased}
            onChange={(event) => succession.toggleConfirmDeceased(event.target.checked)}
          />
          <span>{t('Trưởng họ đã qua đời nhưng chưa được ghi nhận')}</span>
        </label>
      )}

      {succession.needsDeathRecord && (
        <>
          <div className="sc-grid-2">
            <FormField
              label={t('Ngày mất')}
              htmlFor={DEATH_FIELD_IDS.deathDate}
              errorId={`${DEATH_FIELD_IDS.deathDate}-error`}
              required
              error={errorOf('deathDate')}
              help={{
                label: t('Vì sao cần ngày mất'),
                text: t(
                  'Hồ sơ Trưởng họ đang là còn sống. Khi chuyển vai trò, hồ sơ được ghi nhận qua đời và tài khoản bị khóa.',
                ),
              }}
            >
              <Input
                id={DEATH_FIELD_IDS.deathDate}
                type="date"
                max={getTodayVietnamDateKey()}
                value={values.deathDate}
                hasError={Boolean(errors.deathDate)}
                aria-describedby={describe('deathDate')}
                onChange={(event) => update({ deathDate: event.target.value })}
                onBlur={() => checkField('deathDate')}
              />
            </FormField>
            <FormField
              label={t('Lịch của ngày mất')}
              htmlFor={DEATH_FIELD_IDS.deathCalendar}
              errorId={`${DEATH_FIELD_IDS.deathCalendar}-error`}
              required
              error={errorOf('deathCalendar')}
            >
              <select
                id={DEATH_FIELD_IDS.deathCalendar}
                className={`select-input${errors.deathCalendar ? ' has-error' : ''}`}
                value={values.deathCalendar}
                aria-invalid={Boolean(errors.deathCalendar) || undefined}
                aria-describedby={describe('deathCalendar')}
                onChange={(event) =>
                  update({ deathCalendar: event.target.value as CalendarType | '' })
                }
                onBlur={() => checkField('deathCalendar')}
              >
                <option value="">{t('Chọn loại lịch')}</option>
                <option value="SOLAR">{t('Dương lịch')}</option>
                <option value="LUNAR">{t('Âm lịch')}</option>
              </select>
            </FormField>
          </div>
          <FormField
            label={t('Nơi an táng (không bắt buộc)')}
            htmlFor={DEATH_FIELD_IDS.burialPlace}
            errorId={`${DEATH_FIELD_IDS.burialPlace}-error`}
            error={errorOf('burialPlace')}
          >
            <Input
              id={DEATH_FIELD_IDS.burialPlace}
              maxLength={200}
              value={values.burialPlace}
              hasError={Boolean(errors.burialPlace)}
              aria-describedby={describe('burialPlace')}
              onChange={(event) => update({ burialPlace: event.target.value })}
              onBlur={() => checkField('burialPlace')}
            />
          </FormField>
        </>
      )}
    </section>
  );
}
