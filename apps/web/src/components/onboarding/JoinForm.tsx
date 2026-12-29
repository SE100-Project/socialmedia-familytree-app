import type { FormEvent, RefObject } from 'react';
import { Link } from 'react-router-dom';
import { isMockMode } from '../../lib/api';
import {
  JOIN_RELATION_LABELS,
  type JoinRelationKind,
  type JoinRequestKind,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, FormField, HelpTip, Input } from '../ui';

const MAX_DECLARED_RELATION_LENGTH = 200;
const MAX_RELATIVE_NAME_LENGTH = 120;

const JOIN_RELATION_OPTIONS: ReadonlyArray<JoinRelationKind> = [
  'CHILD_OF',
  'PARENT_OF',
  'SPOUSE_OF',
  'OTHER',
];

export interface JoinFormApplicantInfo {
  displayName: string | null;
  birthDate: string | null;
  genderLabel: string | null;
  phone: string | null;
}

export interface JoinFormProps {
  joinKind: JoinRequestKind;
  referenceCode: string;
  relationKind: JoinRelationKind;
  relativeName: string;
  declaredRelation: string;
  joinRefError?: string;
  joinRelativeNameError?: string;
  joinRelationError?: string;
  joinError: string;
  submitting: boolean;
  applicant: JoinFormApplicantInfo;
  referenceCodeRef: RefObject<HTMLInputElement | null>;
  onChangeJoinKind: (kind: JoinRequestKind) => void;
  onChangeReferenceCode: (val: string) => void;
  onChangeRelationKind: (kind: JoinRelationKind) => void;
  onChangeRelativeName: (val: string) => void;
  onChangeDeclaredRelation: (val: string) => void;
  onBack: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function JoinForm({
  joinKind,
  referenceCode,
  relationKind,
  relativeName,
  declaredRelation,
  joinRefError,
  joinRelativeNameError,
  joinRelationError,
  joinError,
  submitting,
  applicant,
  referenceCodeRef,
  onChangeJoinKind,
  onChangeReferenceCode,
  onChangeRelationKind,
  onChangeRelativeName,
  onChangeDeclaredRelation,
  onBack,
  onSubmit,
}: JoinFormProps) {
  const t = useT();

  const showRelativeNameCounter =
    relativeName.length >= Math.ceil(MAX_RELATIVE_NAME_LENGTH * 0.8);
  const showDeclaredRelationCounter =
    declaredRelation.length >= Math.ceil(MAX_DECLARED_RELATION_LENGTH * 0.8);

  const formattedBirthDate = applicant.birthDate
    ? applicant.birthDate.slice(0, 10).split('-').reverse().join('/')
    : null;

  return (
    <>
      <header className="ob-header">
        <h1 className="ob-title">{t('Xin gia nhập')}</h1>
      </header>

      <div className="ob-grid">
        <form onSubmit={onSubmit} noValidate className="ob-card" aria-labelledby="join-title">
          <div className="ob-card-title-row">
            <h2 id="join-title" className="ob-card-title">
              {t('Bạn có mã nào?')}
            </h2>
            <HelpTip label={t('Ai sẽ duyệt?')}>
              {t(
                'Trưởng chi của người thân bạn nhập. Nếu chi chưa có Trưởng chi thì Trưởng họ duyệt.',
              )}
            </HelpTip>
          </div>

          <div className="ob-form-stack">
            <fieldset className="ob-fieldset" aria-label={t('Bạn có mã nào?')}>
              <div className="ob-radio-grid">
                <label
                  htmlFor="join-kind-BY_CLAN_CODE"
                  className={`ob-radio-card${joinKind === 'BY_CLAN_CODE' ? ' is-selected' : ''}`}
                >
                  <input
                    id="join-kind-BY_CLAN_CODE"
                    type="radio"
                    name="join-kind"
                    value="BY_CLAN_CODE"
                    checked={joinKind === 'BY_CLAN_CODE'}
                    onChange={() => onChangeJoinKind('BY_CLAN_CODE')}
                  />
                  <span className="ob-radio-copy">
                    <span className="ob-radio-title">{t('Mã gia phả')}</span>
                    <span className="ob-radio-sub">{t('Do Trưởng họ cung cấp')}</span>
                  </span>
                </label>

                <label
                  htmlFor="join-kind-BY_ACCOUNT_CODE"
                  className={`ob-radio-card${joinKind === 'BY_ACCOUNT_CODE' ? ' is-selected' : ''}`}
                >
                  <input
                    id="join-kind-BY_ACCOUNT_CODE"
                    type="radio"
                    name="join-kind"
                    value="BY_ACCOUNT_CODE"
                    checked={joinKind === 'BY_ACCOUNT_CODE'}
                    onChange={() => onChangeJoinKind('BY_ACCOUNT_CODE')}
                  />
                  <span className="ob-radio-copy">
                    <span className="ob-radio-title">{t('Mã tài khoản người thân')}</span>
                    <span className="ob-radio-sub">{t('Của người đã ở trong họ')}</span>
                  </span>
                </label>
              </div>
            </fieldset>

            <FormField
              label={joinKind === 'BY_CLAN_CODE' ? t('Mã gia phả') : t('Mã tài khoản người thân')}
              htmlFor="join-ref-code"
              errorId="join-ref-code-error"
              required
              error={joinRefError ? t(joinRefError) : undefined}
            >
              <Input
                ref={referenceCodeRef}
                id="join-ref-code"
                placeholder={joinKind === 'BY_CLAN_CODE' ? 'CLAN-NGUYEN-DG' : 'ACC00001'}
                value={referenceCode}
                autoComplete="off"
                hasError={Boolean(joinRefError)}
                aria-invalid={Boolean(joinRefError)}
                aria-describedby={joinRefError ? 'join-ref-code-error' : undefined}
                onChange={(e) => onChangeReferenceCode(e.target.value)}
              />
            </FormField>

            <FormField label={t('Quan hệ với người thân')} htmlFor="join-relation-kind" required>
              <select
                id="join-relation-kind"
                className="select-input"
                value={relationKind}
                onChange={(e) => onChangeRelationKind(e.target.value as JoinRelationKind)}
              >
                {JOIN_RELATION_OPTIONS.map((value) => (
                  <option key={value} value={value}>
                    {t(JOIN_RELATION_LABELS[value])}
                  </option>
                ))}
              </select>
            </FormField>

            {relationKind !== 'OTHER' && joinKind === 'BY_CLAN_CODE' && (
              <FormField
                label={t('Tên người thân trong dòng họ')}
                htmlFor="join-relative-name"
                errorId="join-relative-name-error"
                required
                error={joinRelativeNameError ? t(joinRelativeNameError) : undefined}
                hint={
                  showRelativeNameCounter
                    ? t('{n}/{max} ký tự', {
                        n: relativeName.length,
                        max: MAX_RELATIVE_NAME_LENGTH,
                      })
                    : undefined
                }
              >
                <Input
                  id="join-relative-name"
                  maxLength={MAX_RELATIVE_NAME_LENGTH}
                  placeholder={t('Ví dụ: Nguyễn Văn An')}
                  value={relativeName}
                  hasError={Boolean(joinRelativeNameError)}
                  aria-invalid={Boolean(joinRelativeNameError)}
                  aria-describedby={joinRelativeNameError ? 'join-relative-name-error' : undefined}
                  onChange={(e) => onChangeRelativeName(e.target.value)}
                />
              </FormField>
            )}

            {relationKind === 'OTHER' && (
              <FormField
                label={
                  joinKind === 'BY_ACCOUNT_CODE'
                    ? t('Bạn là gì của người thân này?')
                    : t('Vai vế / vị trí của bạn trong họ')
                }
                htmlFor="join-declared-relation"
                errorId="join-declared-relation-error"
                required
                error={joinRelationError ? t(joinRelationError) : undefined}
                hint={
                  showDeclaredRelationCounter
                    ? t('{n}/{max} ký tự', {
                        n: declaredRelation.length,
                        max: MAX_DECLARED_RELATION_LENGTH,
                      })
                    : undefined
                }
              >
                <Input
                  id="join-declared-relation"
                  maxLength={MAX_DECLARED_RELATION_LENGTH}
                  placeholder={t('Ví dụ: Cháu nội ông Bình, Chi Trưởng')}
                  value={declaredRelation}
                  hasError={Boolean(joinRelationError)}
                  aria-invalid={Boolean(joinRelationError)}
                  aria-describedby={joinRelationError ? 'join-declared-relation-error' : undefined}
                  onChange={(e) => onChangeDeclaredRelation(e.target.value)}
                />
              </FormField>
            )}

            {isMockMode() && (
              <div className="alert alert-info">
                {t('Mã gợi ý trải nghiệm')}: <code>CLAN-NGUYEN-DG</code> / <code>ACC00001</code>
              </div>
            )}

            {joinError && (
              <div role="alert" className="alert alert-error">
                {translateServerMessage(t, joinError)}
              </div>
            )}

            <div className="ob-form-actions">
              <Button type="button" variant="secondary" onClick={onBack}>
                {t('Quay lại')}
              </Button>
              <Button type="submit" isLoading={submitting}>
                {t('Gửi yêu cầu')}
              </Button>
            </div>
          </div>
        </form>

        <aside className="ob-card" aria-label={t('Gửi kèm yêu cầu')}>
          <div className="ob-card-head ob-card-head--center">
            <h2 className="ob-card-title">{t('Gửi kèm yêu cầu')}</h2>
            <Link to="/account" className="ob-edit-link">
              {t('Sửa')}
            </Link>
          </div>

          <dl className="ob-summary-list">
            <div className="ob-summary-row">
              <dt>{t('Họ và tên')}</dt>
              <dd>
                {applicant.displayName ? (
                  applicant.displayName
                ) : (
                  <span className="ob-missing-danger">{t('Chưa ghi')}</span>
                )}
              </dd>
            </div>
            <div className="ob-summary-row">
              <dt>{t('Ngày sinh')}</dt>
              <dd>
                {formattedBirthDate ? (
                  formattedBirthDate
                ) : (
                  <span className="ob-missing-muted">{t('Chưa ghi')}</span>
                )}
              </dd>
            </div>
            <div className="ob-summary-row">
              <dt>{t('Giới tính')}</dt>
              <dd>
                {applicant.genderLabel ? (
                  t(applicant.genderLabel)
                ) : (
                  <span className="ob-missing-muted">{t('Chưa ghi')}</span>
                )}
              </dd>
            </div>
            <div className="ob-summary-row">
              <dt>{t('Điện thoại')}</dt>
              <dd>
                {applicant.phone ? (
                  applicant.phone
                ) : (
                  <span className="ob-missing-muted">{t('Chưa ghi')}</span>
                )}
              </dd>
            </div>
          </dl>

          {!applicant.displayName && (
            <p className="ob-missing-note">
              {t('Bổ sung họ tên để người duyệt nhận ra bạn.')}{' '}
              <Link to="/account">{t('Tài khoản và bảo mật')}</Link>
            </p>
          )}
        </aside>
      </div>
    </>
  );
}
