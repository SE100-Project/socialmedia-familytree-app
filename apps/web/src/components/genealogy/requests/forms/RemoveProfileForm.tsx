import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useT } from '../../../../lib/i18n';
import { isClanHead, useMe } from '../../../../lib/me';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField } from '../../../ui';
import { ProfilePicker } from '../../ProfilePicker';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../request-model';
import { invalidateRequestQueries } from '../use-request-lookups';
import type { RequestFormProps } from './PersonFields';
import '../requests.css';

export function RemoveProfileForm({
  allProfiles,
  profileById,
  branchNameById,
  initialSubjectId,
  onPreviewChange,
  onCancel,
  onSubmitted,
}: RequestFormProps) {
  const { user } = useMe();
  const t = useT();
  const queryClient = useQueryClient();
  const clanHead = isClanHead(user);

  const removableProfiles = useMemo(
    () =>
      allProfiles.filter(
        (p) => p.status !== 'REMOVED' && !(clanHead && p.id === user?.profileId),
      ),
    [allProfiles, clanHead, user?.profileId],
  );

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [reason, setReason] = useState('');
  const [subjectError, setSubjectError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const selectedProfile = subjectId ? profileById.get(subjectId) : undefined;
  const validSelected =
    selectedProfile &&
    selectedProfile.status !== 'REMOVED' &&
    !(clanHead && selectedProfile.id === user?.profileId)
      ? selectedProfile
      : undefined;

  useEffect(() => {
    if (validSelected) {
      onPreviewChange({ kind: 'profile', profile: validSelected });
    } else {
      onPreviewChange(null);
    }
  }, [validSelected, onPreviewChange]);

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!validSelected) throw new Error('Vui lòng chọn hồ sơ cần ẩn.');
      return updateRequestsApi.createRequest({
        type: 'REMOVE_PROFILE',
        subjectId: validSelected.id,
        proposed: { expectedUpdatedAt: validSelected.updatedAt },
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
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!validSelected) {
      nextSubjectError = 'Vui lòng chọn hồ sơ cần ẩn.';
      focusTarget ??= () => document.getElementById('hide-profile-subject')?.focus();
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setSubjectError(nextSubjectError);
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
        id="hide-profile-subject"
        label={t('Hồ sơ cần ẩn')}
        required
        profiles={removableProfiles}
        branchNameById={branchNameById}
        value={validSelected ? subjectId : ''}
        error={subjectError ? t(subjectError) : undefined}
        onChange={(val) => {
          setSubjectId(val);
          if (subjectError) setSubjectError(undefined);
        }}
      />

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="hide-reason"
        errorId="hide-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="hide-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'hide-reason-error' : undefined}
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
