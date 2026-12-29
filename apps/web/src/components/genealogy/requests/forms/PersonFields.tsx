import type { RefObject } from 'react';
import { getTodayVietnamDateKey } from '../../../../lib/date';
import type { BranchView, CalendarType, Gender, MemberProfile } from '../../../../lib/genealogy-api';
import { useT } from '../../../../lib/i18n';
import { FormField, Input } from '../../../ui';
import type { MiniTreeNode } from '../MiniTree';
import '../requests.css';

export type RequestPreviewState =
  | {
      kind: 'minitree';
      relation: 'PARENT_CHILD' | 'SPOUSE';
      first: MiniTreeNode;
      second: MiniTreeNode;
      marital?: 'married' | 'divorced';
    }
  | {
      kind: 'profile';
      profile: MemberProfile;
    }
  | null;

export interface RequestFormProps {
  allProfiles: MemberProfile[];
  profileById: Map<string, MemberProfile>;
  branches: BranchView[];
  branchNameById: Map<string, string>;
  initialSubjectId?: string | null;
  onPreviewChange: (preview: RequestPreviewState) => void;
  onCancel: () => void;
  onSubmitted: (requestId?: string | null) => void;
}

export interface PersonFieldsValues {
  fullName: string;
  gender: Gender;
  status: 'ALIVE' | 'DECEASED';
  birthDate: string;
  deathDate: string;
  deathCalendar: CalendarType;
  bio: string;
  branchId?: string;
  generation?: string;
}

export interface PersonFieldsErrors {
  fullName?: string;
  birthDate?: string;
  deathDate?: string;
  generation?: string;
  bio?: string;
}

export interface PersonFieldsProps {
  idPrefix: string;
  values: PersonFieldsValues;
  errors?: PersonFieldsErrors;
  branches?: BranchView[];
  showBranchAndGeneration?: boolean;
  onChange: (patch: Partial<PersonFieldsValues>) => void;
  onGenderUserChange?: (gender: Gender) => void;
  fullNameRef?: RefObject<HTMLInputElement | null>;
  birthDateRef?: RefObject<HTMLInputElement | null>;
  deathDateRef?: RefObject<HTMLInputElement | null>;
  generationRef?: RefObject<HTMLInputElement | null>;
  bioRef?: RefObject<HTMLTextAreaElement | null>;
}

export function PersonFields({
  idPrefix,
  values,
  errors = {},
  branches = [],
  showBranchAndGeneration = false,
  onChange,
  onGenderUserChange,
  fullNameRef,
  birthDateRef,
  deathDateRef,
  generationRef,
  bioRef,
}: PersonFieldsProps) {
  const t = useT();
  const todayVn = getTodayVietnamDateKey();

  return (
    <>
      <FormField
        label={t('Họ và tên')}
        htmlFor={`${idPrefix}-fullname`}
        errorId={`${idPrefix}-fullname-error`}
        required
        error={errors.fullName ? t(errors.fullName) : undefined}
      >
        <Input
          ref={fullNameRef}
          id={`${idPrefix}-fullname`}
          maxLength={120}
          value={values.fullName}
          hasError={Boolean(errors.fullName)}
          aria-invalid={Boolean(errors.fullName)}
          aria-describedby={errors.fullName ? `${idPrefix}-fullname-error` : undefined}
          onChange={(e) => onChange({ fullName: e.target.value })}
        />
      </FormField>

      <div className="rq-form-grid-2">
        <FormField label={t('Giới tính')} htmlFor={`${idPrefix}-gender`}>
          <select
            id={`${idPrefix}-gender`}
            className="select-input"
            value={values.gender}
            onChange={(e) => {
              const nextGender = e.target.value as Gender;
              onChange({ gender: nextGender });
              onGenderUserChange?.(nextGender);
            }}
          >
            <option value="MALE">{t('Nam')}</option>
            <option value="FEMALE">{t('Nữ')}</option>
            <option value="OTHER">{t('Khác')}</option>
          </select>
        </FormField>

        <FormField label={t('Tình trạng')} htmlFor={`${idPrefix}-status`}>
          <select
            id={`${idPrefix}-status`}
            className="select-input"
            value={values.status}
            onChange={(e) => {
              const nextStatus = e.target.value as 'ALIVE' | 'DECEASED';
              onChange({
                status: nextStatus,
                ...(nextStatus === 'ALIVE' ? { deathDate: '' } : {}),
              });
            }}
          >
            <option value="ALIVE">{t('Còn sống')}</option>
            <option value="DECEASED">{t('Đã mất')}</option>
          </select>
        </FormField>
      </div>

      {showBranchAndGeneration && (
        <div className="rq-form-grid-2">
          <FormField label={t('Thuộc chi')} htmlFor={`${idPrefix}-branch`}>
            <select
              id={`${idPrefix}-branch`}
              className="select-input"
              value={values.branchId ?? ''}
              onChange={(e) => onChange({ branchId: e.target.value })}
            >
              <option value="">{t('Toàn họ')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            label={t('Đời / Thế hệ')}
            htmlFor={`${idPrefix}-generation`}
            errorId={`${idPrefix}-generation-error`}
            hint={t('Để trống nếu muốn tự suy khi nối quan hệ')}
            error={errors.generation ? t(errors.generation) : undefined}
          >
            <Input
              ref={generationRef}
              id={`${idPrefix}-generation`}
              type="number"
              min={1}
              max={50}
              value={values.generation ?? ''}
              hasError={Boolean(errors.generation)}
              aria-invalid={Boolean(errors.generation)}
              aria-describedby={errors.generation ? `${idPrefix}-generation-error` : undefined}
              onChange={(e) => onChange({ generation: e.target.value })}
            />
          </FormField>
        </div>
      )}

      <div className="rq-form-grid-2">
        <FormField
          label={t('Ngày sinh')}
          htmlFor={`${idPrefix}-birthdate`}
          errorId={`${idPrefix}-birthdate-error`}
          error={errors.birthDate ? t(errors.birthDate) : undefined}
        >
          <Input
            ref={birthDateRef}
            id={`${idPrefix}-birthdate`}
            type="date"
            value={values.birthDate}
            hasError={Boolean(errors.birthDate)}
            aria-invalid={Boolean(errors.birthDate)}
            aria-describedby={errors.birthDate ? `${idPrefix}-birthdate-error` : undefined}
            onChange={(e) => onChange({ birthDate: e.target.value })}
          />
        </FormField>

        {values.status === 'DECEASED' && (
          <FormField
            label={t('Ngày mất')}
            htmlFor={`${idPrefix}-deathdate`}
            errorId={`${idPrefix}-deathdate-error`}
            error={errors.deathDate ? t(errors.deathDate) : undefined}
          >
            <Input
              ref={deathDateRef}
              id={`${idPrefix}-deathdate`}
              type="date"
              max={todayVn}
              value={values.deathDate}
              hasError={Boolean(errors.deathDate)}
              aria-invalid={Boolean(errors.deathDate)}
              aria-describedby={errors.deathDate ? `${idPrefix}-deathdate-error` : undefined}
              onChange={(e) => onChange({ deathDate: e.target.value })}
            />
          </FormField>
        )}
      </div>

      {values.status === 'DECEASED' && (
        <FormField label={t('Loại lịch ngày giỗ')} htmlFor={`${idPrefix}-deathcalendar`}>
          <select
            id={`${idPrefix}-deathcalendar`}
            className="select-input"
            value={values.deathCalendar}
            onChange={(e) => onChange({ deathCalendar: e.target.value as CalendarType })}
          >
            <option value="LUNAR">{t('Âm lịch')}</option>
            <option value="SOLAR">{t('Dương lịch')}</option>
          </select>
        </FormField>
      )}

      <FormField
        label={t('Tiểu sử ngắn')}
        htmlFor={`${idPrefix}-bio`}
        errorId={`${idPrefix}-bio-error`}
        error={errors.bio ? t(errors.bio) : undefined}
      >
        <textarea
          ref={bioRef}
          id={`${idPrefix}-bio`}
          className={`textarea-input${errors.bio ? ' has-error' : ''}`}
          maxLength={1000}
          value={values.bio}
          aria-invalid={Boolean(errors.bio)}
          aria-describedby={errors.bio ? `${idPrefix}-bio-error` : undefined}
          placeholder={t('Ghi chú ngắn về vai vế, quê quán')}
          onChange={(e) => onChange({ bio: e.target.value })}
        />
      </FormField>
    </>
  );
}
