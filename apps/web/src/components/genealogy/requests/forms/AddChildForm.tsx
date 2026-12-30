import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useT } from '../../../../lib/i18n';
import { useMe } from '../../../../lib/me';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField } from '../../../ui';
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

export function AddChildForm({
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

  const [parentId, setParentId] = useState(initialSubjectId ?? '');
  const [parentInitialized, setParentInitialized] = useState(Boolean(initialSubjectId));
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existingChildId, setExistingChildId] = useState('');

  const [person, setPerson] = useState<PersonFieldsValues>({
    fullName: '',
    gender: 'MALE',
    status: 'ALIVE',
    birthDate: '',
    deathDate: '',
    deathCalendar: 'LUNAR',
    bio: '',
  });
  const [portraitMediaId, setPortraitMediaId] = useState<string | null | undefined>(undefined);
  const [uploadingPortrait, setUploadingPortrait] = useState(false);
  const [reason, setReason] = useState('');

  const [parentError, setParentError] = useState<string | undefined>();
  const [existingChildError, setExistingChildError] = useState<string | undefined>();
  const [personErrors, setPersonErrors] = useState<PersonFieldsErrors>({});
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);

  const fullNameRef = useRef<HTMLInputElement>(null);
  const birthDateRef = useRef<HTMLInputElement>(null);
  const deathDateRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (parentInitialized) return;
    const defaultId = initialSubjectId || user?.profileId || '';
    if (defaultId && profileById.has(defaultId)) {
      const target = profileById.get(defaultId);
      if (target && target.status !== 'REMOVED') {
        setParentId(defaultId);
        setParentInitialized(true);
      }
    }
  }, [initialSubjectId, user?.profileId, profileById, parentInitialized]);

  const parentProfile = parentId ? profileById.get(parentId) : undefined;
  const existingChildProfile = existingChildId ? profileById.get(existingChildId) : undefined;

  useEffect(() => {
    const first = {
      name: parentProfile?.fullName ?? t('Cha hoặc mẹ'),
      subtitle: buildSubtitle(parentProfile?.birthDate, parentProfile?.generation, t),
      isSelf: Boolean(user?.profileId && parentId === user.profileId),
      isDeceased: parentProfile?.status === 'DECEASED',
    };

    const nextGen =
      parentProfile?.generation != null ? parentProfile.generation + 1 : undefined;

    const second =
      mode === 'new'
        ? {
            name: person.fullName.trim() || t('Người mới'),
            subtitle: buildSubtitle(person.birthDate || null, nextGen, t),
            isNew: true,
          }
        : {
            name: existingChildProfile?.fullName ?? t('Người con'),
            subtitle: buildSubtitle(
              existingChildProfile?.birthDate,
              existingChildProfile?.generation,
              t,
            ),
            isSelf: Boolean(user?.profileId && existingChildId === user.profileId),
            isDeceased: existingChildProfile?.status === 'DECEASED',
          };

    onPreviewChange({
      kind: 'minitree',
      relation: 'PARENT_CHILD',
      first,
      second,
    });
  }, [
    parentId,
    parentProfile,
    mode,
    person.fullName,
    person.birthDate,
    existingChildId,
    existingChildProfile,
    user?.profileId,
    onPreviewChange,
    t,
  ]);

  const submitMutation = useMutation({
    mutationFn: () => {
      if (mode === 'existing') {
        return updateRequestsApi.createRequest({
          type: 'ADD_RELATIVE',
          subjectId: parentId,
          proposed: {
            operation: 'CREATE_RELATIONSHIP',
            relationship: {
              type: 'PARENT_CHILD',
              fromId: parentId,
              toId: existingChildId,
            },
          },
          reason: reason.trim(),
        });
      }

      return updateRequestsApi.createRequest({
        type: 'ADD_CHILD',
        subjectId: parentId,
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
    let nextParentError: string | undefined;
    let nextExistingError: string | undefined;
    const nextPersonErrors: PersonFieldsErrors = {};
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!parentId) {
      nextParentError = 'Vui lòng chọn cha hoặc mẹ.';
      focusTarget ??= () => document.getElementById('child-parent')?.focus();
    }

    const parentBirth = parentProfile?.birthDate ? parentProfile.birthDate.slice(0, 10) : '';

    if (mode === 'new') {
      const trimmedName = person.fullName.trim();
      if (!trimmedName) {
        nextPersonErrors.fullName = 'Vui lòng nhập họ và tên.';
        focusTarget ??= () => fullNameRef.current?.focus();
      } else if (trimmedName.length > 120) {
        nextPersonErrors.fullName = 'Họ và tên không được vượt quá 120 ký tự.';
        focusTarget ??= () => fullNameRef.current?.focus();
      }

      if (parentBirth && person.birthDate && person.birthDate < parentBirth) {
        nextPersonErrors.birthDate = 'Ngày sinh sớm hơn ngày sinh của cha mẹ.';
        focusTarget ??= () => birthDateRef.current?.focus();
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
      if (!existingChildId) {
        nextExistingError = 'Vui lòng chọn người con.';
        focusTarget ??= () => document.getElementById('child-existing')?.focus();
      } else if (existingChildId === parentId) {
        nextExistingError = 'Không thể chọn cùng một người ở hai vai.';
        focusTarget ??= () => document.getElementById('child-existing')?.focus();
      } else {
        const childBirth = existingChildProfile?.birthDate
          ? existingChildProfile.birthDate.slice(0, 10)
          : '';
        if (parentBirth && childBirth && childBirth < parentBirth) {
          nextExistingError = 'Ngày sinh sớm hơn ngày sinh của cha mẹ.';
          focusTarget ??= () => document.getElementById('child-existing')?.focus();
        }
      }
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setParentError(nextParentError);
    setExistingChildError(nextExistingError);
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
        id="child-parent"
        label={t('Cha hoặc mẹ')}
        required
        profiles={activeProfiles}
        branchNameById={branchNameById}
        value={parentId}
        excludeId={mode === 'existing' ? existingChildId : undefined}
        error={parentError ? t(parentError) : undefined}
        onChange={(val) => {
          setParentId(val);
          setParentInitialized(true);
          if (parentError) setParentError(undefined);
        }}
      />

      <FormField label={t('Người con')}>
        <div className="rq-mode-group" role="group" aria-label={t('Người con')}>
          <button
            type="button"
            className="rq-mode-btn"
            aria-pressed={mode === 'new'}
            onClick={() => {
              setMode('new');
              setExistingChildError(undefined);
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
            idPrefix="child"
            values={person}
            errors={personErrors}
            fullNameRef={fullNameRef}
            birthDateRef={birthDateRef}
            deathDateRef={deathDateRef}
            bioRef={bioRef}
            onChange={(patch) => {
              setPerson((prev) => ({ ...prev, ...patch }));
              if (patch.fullName !== undefined && personErrors.fullName) {
                setPersonErrors((prev) => ({ ...prev, fullName: undefined }));
              }
              if (patch.birthDate !== undefined && personErrors.birthDate) {
                setPersonErrors((prev) => ({ ...prev, birthDate: undefined }));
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
          id="child-existing"
          label={t('Chọn người con trên cây')}
          required
          profiles={activeProfiles}
          branchNameById={branchNameById}
          value={existingChildId}
          excludeId={parentId}
          error={existingChildError ? t(existingChildError) : undefined}
          onChange={(val) => {
            setExistingChildId(val);
            if (existingChildError) setExistingChildError(undefined);
          }}
        />
      )}

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="child-reason"
        errorId="child-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="child-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'child-reason-error' : undefined}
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
