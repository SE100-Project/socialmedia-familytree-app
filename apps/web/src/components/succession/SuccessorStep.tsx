import { useT } from '../../lib/i18n';
import { ProfilePicker } from '../genealogy/ProfilePicker';
import { FormField, HelpTip, Input } from '../ui';
import type { Succession } from './use-succession';

export const SUCCESSOR_FIELD_ID = 'successor-profile';

export function SuccessorStep({ succession }: { succession: Succession }) {
  const t = useT();
  const { values, errors, update, checkField, pickFromList, canPick, profilesQuery } = succession;
  const error = errors.successorProfileId ? t(errors.successorProfileId) : undefined;

  return (
    <section className="rq-card sc-stack" aria-labelledby="successor-title">
      <div className="sc-card-title">
        <h2 id="successor-title" className="rq-card-title">
          {t('Người kế nhiệm')}
        </h2>
        <HelpTip label={t('Ai được chọn')}>
          {t('Người còn sống và có tài khoản đang hoạt động trong dòng họ.')}
        </HelpTip>
      </div>
      {pickFromList ? (
        <ProfilePicker
          id={SUCCESSOR_FIELD_ID}
          label={t('Hồ sơ người kế nhiệm')}
          required
          profiles={succession.aliveProfiles}
          branchNameById={succession.branchNameById}
          value={values.successorProfileId}
          excludeId={succession.previousHead?.profileId ?? undefined}
          error={
            error ??
            (profilesQuery.isError
              ? t('Chưa tải được danh sách hồ sơ. Bạn có thể nhập mã hồ sơ.')
              : undefined)
          }
          onChange={(successorProfileId) => update({ successorProfileId })}
        />
      ) : (
        <FormField
          label={t('Mã hồ sơ người kế nhiệm')}
          htmlFor={SUCCESSOR_FIELD_ID}
          errorId={`${SUCCESSOR_FIELD_ID}-error`}
          required
          error={error}
          help={{
            label: t('Lấy mã hồ sơ ở đâu'),
            text: t('Mã có trong phiếu hỗ trợ hoặc biên bản họp họ.'),
          }}
        >
          <Input
            id={SUCCESSOR_FIELD_ID}
            autoComplete="off"
            value={values.successorProfileId}
            hasError={Boolean(error)}
            aria-describedby={error ? `${SUCCESSOR_FIELD_ID}-error` : undefined}
            onChange={(event) => update({ successorProfileId: event.target.value })}
            onBlur={() => checkField('successorProfileId')}
          />
        </FormField>
      )}
      {canPick && (
        <button type="button" className="sc-manual" onClick={succession.toggleManualCode}>
          {pickFromList ? t('Nhập mã hồ sơ') : t('Chọn từ danh sách hồ sơ')}
        </button>
      )}
    </section>
  );
}
