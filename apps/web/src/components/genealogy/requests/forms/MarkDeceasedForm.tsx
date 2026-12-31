import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { getTodayVietnamDateKey } from '../../../../lib/date';
import { isDeathBeforeBirth } from '../../../../lib/death-date';
import type { CalendarType } from '../../../../lib/genealogy-api';
import { useT } from '../../../../lib/i18n';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField, Input } from '../../../ui';
import { ProfilePicker } from '../../ProfilePicker';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../request-model';
import { invalidateRequestQueries } from '../use-request-lookups';
import type { RequestFormProps } from './PersonFields';
import '../requests.css';

export function MarkDeceasedForm({
  allProfiles,
  profileById,
  branchNameById,
  initialSubjectId,
  onPreviewChange,
  onCancel,
  onSubmitted,
}: RequestFormProps) {
  const t = useT();
  const queryClient = useQueryClient();
  const todayVn = getTodayVietnamDateKey();

  const aliveProfiles = useMemo(
    () => allProfiles.filter((p) => p.status === 'ALIVE'),
    [allProfiles],
  );

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType>('LUNAR');
  const [burialPlace, setBurialPlace] = useState('');
  const [reason, setReason] = useState('');

  const [subjectError, setSubjectError] = useState<string | undefined>();
  const [dateError, setDateError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const deathDateRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const selectedProfile = subjectId ? profileById.get(subjectId) : undefined;
  const validSelected = selectedProfile?.status === 'ALIVE' ? selectedProfile : undefined;

  useEffect(() => {
    if (validSelected) {
      onPreviewChange({ kind: 'profile', profile: validSelected });
    } else {
      onPreviewChange(null);
    }
  }, [validSelected, onPreviewChange]);

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!validSelected) throw new Error('Vui lòng chọn người đã mất.');
      return updateRequestsApi.createDeathRecordRequest({
        profileId: validSelected.id,
        deathDate,
        deathCalendar,
        burialPlace: burialPlace.trim() || null,
        expectedUpdatedAt: validSelected.updatedAt,
        reason: reason.trim(),
      });
    },
    onSuccess: (res) => {
      invalidateRequestQueries(queryClient, res.data?.id);
      onSubmitted(res.data?.id);
    },
    onError: (err) => setServerError(extractRequestError(err)),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    let nextSubjectError: string | undefined;
    let nextDateError: string | undefined;
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!validSelected) {
      nextSubjectError = 'Vui lòng chọn người đã mất.';
      focusTarget ??= () => document.getElementById('death-profile-subject')?.focus();
    }

    if (!deathDate) {
      nextDateError = 'Vui lòng chọn ngày mất.';
      focusTarget ??= () => deathDateRef.current?.focus();
    } else if (
      validSelected?.birthDate &&
      isDeathBeforeBirth(validSelected.birthDate, deathDate, deathCalendar)
    ) {
      nextDateError = 'Ngày mất không được nhỏ hơn ngày sinh.';
      focusTarget ??= () => deathDateRef.current?.focus();
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setSubjectError(nextSubjectError);
    setDateError(nextDateError);
    setReasonError(nextReasonError);

    if (focusTarget) {
      focusTarget();
      return;
    }

    submitMutation.mutate();
  }

  return (
    <form className="rq-form" onSubmit={handleSubmit} noValidate>
      <ProfilePicker
        id="death-profile-subject"
        label={t('Người đã mất')}
        required
        profiles={aliveProfiles}
        branchNameById={branchNameById}
        value={validSelected ? subjectId : ''}
        error={subjectError ? t(subjectError) : undefined}
        onChange={(val) => {
          setSubjectId(val);
          if (subjectError) setSubjectError(undefined);
        }}
      />

      <div className="rq-form-grid-2">
        <FormField
          label={t('Ngày mất')}
          htmlFor="death-date"
          errorId="death-date-error"
          required
          error={dateError ? t(dateError) : undefined}
        >
          <Input
            ref={deathDateRef}
            id="death-date"
            type="date"
            max={todayVn}
            value={deathDate}
            hasError={Boolean(dateError)}
            aria-invalid={Boolean(dateError)}
            aria-describedby={dateError ? 'death-date-error' : undefined}
            onChange={(e) => {
              setDeathDate(e.target.value);
              if (dateError) setDateError(undefined);
            }}
          />
        </FormField>

        <FormField label={t('Loại lịch')} htmlFor="death-calendar">
          <select
            id="death-calendar"
            className="select-input"
            value={deathCalendar}
            onChange={(e) => setDeathCalendar(e.target.value as CalendarType)}
          >
            <option value="LUNAR">{t('Âm lịch')}</option>
            <option value="SOLAR">{t('Dương lịch')}</option>
          </select>
        </FormField>
      </div>

      <FormField label={t('Nơi an táng')} htmlFor="death-burial">
        <Input
          id="death-burial"
          maxLength={300}
          placeholder={t('Nghĩa trang gia tộc')}
          value={burialPlace}
          onChange={(e) => setBurialPlace(e.target.value)}
        />
      </FormField>

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="death-reason"
        errorId="death-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="death-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'death-reason-error' : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(undefined);
          }}
        />
      </FormField>

      {serverError && (
        <div role="alert" className="alert alert-error">
          {formatRequestErrorDisplay(serverError, t)}
        </div>
      )}

      <div className="rq-form-footer">
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t('Hủy')}
        </Button>
        <Button type="submit" variant="primary" isLoading={submitMutation.isPending}>
          {t('Gửi đề nghị')}
        </Button>
      </div>
    </form>
  );
}
