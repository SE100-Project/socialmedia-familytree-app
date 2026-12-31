import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isValidPersonName, PERSON_NAME_INVALID_ERROR } from '../../../../lib/authValidation';
import { isDeathBeforeBirth } from '../../../../lib/death-date';
import { useT } from '../../../../lib/i18n';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField } from '../../../ui';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../request-model';
import { invalidateRequestQueries } from '../use-request-lookups';
import {
  PersonFields,
  type PersonFieldsErrors,
  type PersonFieldsValues,
  type RequestFormProps,
} from './PersonFields';
import { PortraitField } from './PortraitField';
import '../requests.css';

export function AddRelativeForm({
  branches,
  onPreviewChange,
  onCancel,
  onSubmitted,
}: RequestFormProps) {
  const t = useT();
  const queryClient = useQueryClient();

  const [person, setPerson] = useState<PersonFieldsValues>({
    fullName: '',
    gender: 'MALE',
    status: 'ALIVE',
    birthDate: '',
    deathDate: '',
    deathCalendar: 'LUNAR',
    bio: '',
    branchId: '',
    generation: '',
  });
  const [portraitMediaId, setPortraitMediaId] = useState<string | null | undefined>(undefined);
  const [uploadingPortrait, setUploadingPortrait] = useState(false);
  const [reason, setReason] = useState('');

  const [personErrors, setPersonErrors] = useState<PersonFieldsErrors>({});
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const fullNameRef = useRef<HTMLInputElement>(null);
  const generationRef = useRef<HTMLInputElement>(null);
  const deathDateRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    onPreviewChange(null);
  }, [onPreviewChange]);

  const submitMutation = useMutation({
    mutationFn: () =>
      updateRequestsApi.createRequest({
        type: 'ADD_RELATIVE',
        proposed: {
          operation: 'CREATE_PROFILE',
          profile: {
            fullName: person.fullName.trim(),
            gender: person.gender,
            ...(person.branchId ? { branchId: person.branchId } : { branchId: null }),
            ...(person.generation?.trim() ? { generation: Number(person.generation) } : {}),
            status: person.status,
            ...(person.birthDate ? { birthDate: person.birthDate } : {}),
            ...(person.status === 'DECEASED' && person.deathDate
              ? { deathDate: person.deathDate, deathCalendar: person.deathCalendar }
              : {}),
            ...(person.bio.trim() ? { bio: person.bio.trim() } : {}),
            ...(portraitMediaId ? { portraitMediaId } : {}),
          },
        },
        reason: reason.trim(),
      }),
    onSuccess: (res) => {
      invalidateRequestQueries(queryClient, res.data?.id);
      onSubmitted(res.data?.id);
    },
    onError: (err) => setServerError(extractRequestError(err)),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    const nextErrors: PersonFieldsErrors = {};
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    const trimmedName = person.fullName.trim();
    if (!trimmedName) {
      nextErrors.fullName = 'Vui lòng nhập họ và tên.';
      focusTarget ??= () => fullNameRef.current?.focus();
    } else if (trimmedName.length > 120) {
      nextErrors.fullName = 'Họ và tên không được vượt quá 120 ký tự.';
      focusTarget ??= () => fullNameRef.current?.focus();
    } else if (!isValidPersonName(trimmedName)) {
      nextErrors.fullName = PERSON_NAME_INVALID_ERROR;
      focusTarget ??= () => fullNameRef.current?.focus();
    }

    if (person.generation?.trim()) {
      const genNum = Number(person.generation);
      if (!Number.isInteger(genNum) || genNum < 1 || genNum > 50) {
        nextErrors.generation = 'Đời phải là số nguyên từ 1 đến 50.';
        focusTarget ??= () => generationRef.current?.focus();
      }
    }

    if (
      person.status === 'DECEASED' &&
      person.birthDate &&
      person.deathDate &&
      isDeathBeforeBirth(person.birthDate, person.deathDate, person.deathCalendar)
    ) {
      nextErrors.deathDate = 'Ngày mất không được nhỏ hơn ngày sinh.';
      focusTarget ??= () => deathDateRef.current?.focus();
    }

    if (person.bio.trim().length > 1000) {
      nextErrors.bio = 'Tiểu sử ngắn không được vượt quá 1000 ký tự.';
      focusTarget ??= () => bioRef.current?.focus();
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setPersonErrors(nextErrors);
    setReasonError(nextReasonError);

    if (focusTarget) {
      focusTarget();
      return;
    }

    submitMutation.mutate();
  }

  return (
    <form className="rq-form" onSubmit={handleSubmit} noValidate>
      <PersonFields
        idPrefix="relative"
        values={person}
        errors={personErrors}
        branches={branches}
        showBranchAndGeneration
        fullNameRef={fullNameRef}
        generationRef={generationRef}
        deathDateRef={deathDateRef}
        bioRef={bioRef}
        onChange={(patch) => {
          setPerson((prev) => ({ ...prev, ...patch }));
          if (patch.fullName !== undefined && personErrors.fullName) {
            setPersonErrors((prev) => ({ ...prev, fullName: undefined }));
          }
          if (patch.generation !== undefined && personErrors.generation) {
            setPersonErrors((prev) => ({ ...prev, generation: undefined }));
          }
          if (patch.deathDate !== undefined && personErrors.deathDate) {
            setPersonErrors((prev) => ({ ...prev, deathDate: undefined }));
          }
          if (patch.bio !== undefined && personErrors.bio) {
            setPersonErrors((prev) => ({ ...prev, bio: undefined }));
          }
        }}
      />

      <PortraitField
        mode="create"
        personName={person.fullName}
        value={portraitMediaId}
        onChange={setPortraitMediaId}
        onUploadingChange={setUploadingPortrait}
      />

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="relative-reason"
        errorId="relative-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="relative-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'relative-reason-error' : undefined}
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
        <Button
          type="submit"
          variant="primary"
          disabled={uploadingPortrait}
          isLoading={submitMutation.isPending}
        >
          {t('Gửi đề nghị')}
        </Button>
      </div>
    </form>
  );
}
