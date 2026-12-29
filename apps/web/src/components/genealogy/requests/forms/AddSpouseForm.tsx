import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useT } from '../../../../lib/i18n';
import { useMe } from '../../../../lib/me';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField, Input } from '../../../ui';
import { ProfilePicker } from '../../ProfilePicker';
import {
  extractRequestError,
  extractYear,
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

function buildSubtitle(
  birthDate: string | null | undefined,
  generation: number | null | undefined,
  t: (text: string, params?: Record<string, string | number>) => string,
): string | null {
  const year = extractYear(birthDate);
  const gen = generation != null ? t('Đời {generation}', { generation }) : null;
  const parts = [year, gen].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

export function AddSpouseForm({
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

  const activeProfiles = useMemo(
    () => allProfiles.filter((p) => p.status !== 'REMOVED'),
    [allProfiles],
  );

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [subjectInitialized, setSubjectInitialized] = useState(Boolean(initialSubjectId));
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existingSpouseId, setExistingSpouseId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [genderTouched, setGenderTouched] = useState(false);

  const [person, setPerson] = useState<PersonFieldsValues>({
    fullName: '',
    gender: 'FEMALE',
    status: 'ALIVE',
    birthDate: '',
    deathDate: '',
    deathCalendar: 'LUNAR',
    bio: '',
  });
  const [portraitMediaId, setPortraitMediaId] = useState<string | null | undefined>(undefined);
  const [uploadingPortrait, setUploadingPortrait] = useState(false);
  const [reason, setReason] = useState('');

  const [subjectError, setSubjectError] = useState<string | undefined>();
  const [existingError, setExistingError] = useState<string | undefined>();
  const [personErrors, setPersonErrors] = useState<PersonFieldsErrors>({});
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const fullNameRef = useRef<HTMLInputElement>(null);
  const deathDateRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (subjectInitialized) return;
    const defaultId = initialSubjectId || user?.profileId || '';
    if (defaultId && profileById.has(defaultId)) {
      const target = profileById.get(defaultId);
      if (target && target.status !== 'REMOVED') {
        setSubjectId(defaultId);
        setSubjectInitialized(true);
      }
    }
  }, [initialSubjectId, user?.profileId, profileById, subjectInitialized]);

  const subjectProfile = subjectId ? profileById.get(subjectId) : undefined;
  const existingSpouseProfile = existingSpouseId ? profileById.get(existingSpouseId) : undefined;

  // Giới tính mặc định khác người đã chọn (Nam -> Nữ, Nữ -> Nam) cho tới khi người dùng tự đổi
  useEffect(() => {
    if (genderTouched || !subjectProfile?.gender) return;
    if (subjectProfile.gender === 'MALE') {
      setPerson((prev) => (prev.gender === 'FEMALE' ? prev : { ...prev, gender: 'FEMALE' }));
    } else if (subjectProfile.gender === 'FEMALE') {
      setPerson((prev) => (prev.gender === 'MALE' ? prev : { ...prev, gender: 'MALE' }));
    }
  }, [subjectProfile?.gender, genderTouched]);

  useEffect(() => {
    const first = {
      name: subjectProfile?.fullName ?? t('Vợ hoặc chồng'),
      subtitle: buildSubtitle(subjectProfile?.birthDate, subjectProfile?.generation, t),
      isSelf: Boolean(user?.profileId && subjectId === user.profileId),
      isDeceased: subjectProfile?.status === 'DECEASED',
    };

    const second =
      mode === 'new'
        ? {
            name: person.fullName.trim() || t('Người mới'),
            subtitle: buildSubtitle(person.birthDate || null, subjectProfile?.generation, t),
            isNew: true,
          }
        : {
            name: existingSpouseProfile?.fullName ?? t('Vợ hoặc chồng'),
            subtitle: buildSubtitle(
              existingSpouseProfile?.birthDate,
              existingSpouseProfile?.generation,
              t,
            ),
            isSelf: Boolean(user?.profileId && existingSpouseId === user.profileId),
            isDeceased: existingSpouseProfile?.status === 'DECEASED',
          };

    onPreviewChange({
      kind: 'minitree',
      relation: 'SPOUSE',
      first,
      second,
    });
  }, [
    subjectId,
    subjectProfile,
    mode,
    person.fullName,
    person.birthDate,
    existingSpouseId,
    existingSpouseProfile,
    user?.profileId,
    onPreviewChange,
    t,
  ]);

  const submitMutation = useMutation({
    mutationFn: () => {
      if (mode === 'existing') {
        return updateRequestsApi.createRequest({
          type: 'ADD_RELATIVE',
          subjectId,
          proposed: {
            operation: 'CREATE_RELATIONSHIP',
            relationship: {
              type: 'SPOUSE',
              fromId: subjectId,
              toId: existingSpouseId,
              ...(startDate ? { startDate } : {}),
            },
          },
          reason: reason.trim(),
        });
      }

      return updateRequestsApi.createRequest({
        type: 'ADD_SPOUSE',
        subjectId,
        proposed: {
          profile: {
            fullName: person.fullName.trim(),
            gender: person.gender,
            status: person.status,
            ...(person.birthDate ? { birthDate: person.birthDate } : {}),
            ...(person.status === 'DECEASED' && person.deathDate
              ? { deathDate: person.deathDate, deathCalendar: person.deathCalendar }
              : {}),
            ...(person.bio.trim() ? { bio: person.bio.trim() } : {}),
            ...(portraitMediaId ? { portraitMediaId } : {}),
          },
          ...(startDate ? { startDate } : {}),
        },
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
    let nextExistingError: string | undefined;
    const nextPersonErrors: PersonFieldsErrors = {};
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!subjectId) {
      nextSubjectError = 'Vui lòng chọn thành viên.';
      focusTarget ??= () => document.getElementById('spouse-subject')?.focus();
    }

    if (mode === 'new') {
      const trimmedName = person.fullName.trim();
      if (!trimmedName) {
        nextPersonErrors.fullName = 'Vui lòng nhập họ và tên.';
        focusTarget ??= () => fullNameRef.current?.focus();
      } else if (trimmedName.length > 120) {
        nextPersonErrors.fullName = 'Họ và tên không được vượt quá 120 ký tự.';
        focusTarget ??= () => fullNameRef.current?.focus();
      }

      if (
        person.status === 'DECEASED' &&
        person.birthDate &&
        person.deathDate &&
        person.deathDate < person.birthDate
      ) {
        nextPersonErrors.deathDate = 'Ngày mất không được nhỏ hơn ngày sinh.';
        focusTarget ??= () => deathDateRef.current?.focus();
      }

      if (person.bio.trim().length > 1000) {
        nextPersonErrors.bio = 'Tiểu sử ngắn không được vượt quá 1000 ký tự.';
        focusTarget ??= () => bioRef.current?.focus();
      }
    } else {
      if (!existingSpouseId) {
        nextExistingError = 'Vui lòng chọn vợ hoặc chồng.';
        focusTarget ??= () => document.getElementById('spouse-existing')?.focus();
      } else if (existingSpouseId === subjectId) {
        nextExistingError = 'Không thể chọn cùng một người ở hai vai.';
        focusTarget ??= () => document.getElementById('spouse-existing')?.focus();
      }
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setSubjectError(nextSubjectError);
    setExistingError(nextExistingError);
    setPersonErrors(nextPersonErrors);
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
        id="spouse-subject"
        label={t('Vợ hoặc chồng của ai')}
        required
        profiles={activeProfiles}
        branchNameById={branchNameById}
        value={subjectId}
        excludeId={mode === 'existing' ? existingSpouseId : undefined}
        error={subjectError ? t(subjectError) : undefined}
        onChange={(val) => {
          setSubjectId(val);
          setSubjectInitialized(true);
          if (subjectError) setSubjectError(undefined);
        }}
      />

      <FormField label={t('Người kia')}>
        <div className="rq-mode-group" role="group" aria-label={t('Người kia')}>
          <button
            type="button"
            className="rq-mode-btn"
            aria-pressed={mode === 'new'}
            onClick={() => {
              setMode('new');
              setExistingError(undefined);
            }}
          >
            {t('Chưa có trên cây')}
          </button>
          <button
            type="button"
            className="rq-mode-btn"
            aria-pressed={mode === 'existing'}
            onClick={() => {
              setMode('existing');
              setPersonErrors({});
            }}
          >
            {t('Đã có trên cây')}
          </button>
        </div>
      </FormField>

      {mode === 'new' ? (
        <>
          <PersonFields
            idPrefix="spouse"
            values={person}
            errors={personErrors}
            fullNameRef={fullNameRef}
            deathDateRef={deathDateRef}
            bioRef={bioRef}
            onGenderUserChange={() => setGenderTouched(true)}
            onChange={(patch) => {
              setPerson((prev) => ({ ...prev, ...patch }));
              if (patch.fullName !== undefined && personErrors.fullName) {
                setPersonErrors((prev) => ({ ...prev, fullName: undefined }));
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
        </>
      ) : (
        <ProfilePicker
          id="spouse-existing"
          label={t('Chọn vợ hoặc chồng trên cây')}
          required
          profiles={activeProfiles}
          branchNameById={branchNameById}
          value={existingSpouseId}
          excludeId={subjectId}
          error={existingError ? t(existingError) : undefined}
          onChange={(val) => {
            setExistingSpouseId(val);
            if (existingError) setExistingError(undefined);
          }}
        />
      )}

      <FormField label={t('Ngày cưới')} htmlFor="spouse-start-date">
        <Input
          id="spouse-start-date"
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />
      </FormField>

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="spouse-reason"
        errorId="spouse-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="spouse-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'spouse-reason-error' : undefined}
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
