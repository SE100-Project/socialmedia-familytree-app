import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../../../lib/api';
import { isValidPersonName, PERSON_NAME_INVALID_ERROR } from '../../../../lib/authValidation';
import { getTodayVietnamDateKey } from '../../../../lib/date';
import { isDeathBeforeBirth } from '../../../../lib/death-date';
import {
  genealogyApi,
  type CalendarType,
  type Gender,
  type MemberProfile,
} from '../../../../lib/genealogy-api';
import { useT } from '../../../../lib/i18n';
import { updateRequestsApi } from '../../../../lib/update-requests-api';
import { Button, FormField, Input, useToast } from '../../../ui';
import { ProfilePicker } from '../../ProfilePicker';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../request-model';
import { invalidateRequestQueries } from '../use-request-lookups';
import type { RequestFormProps } from './PersonFields';
import { PortraitField } from './PortraitField';
import '../requests.css';

function formatDateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : '';
}

export function EditProfileForm({
  allProfiles,
  profileById,
  branches,
  branchNameById,
  initialSubjectId,
  onPreviewChange,
  onCancel,
  onSubmitted,
}: RequestFormProps) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const todayVn = getTodayVietnamDateKey();

  const editableProfiles = useMemo(
    () => allProfiles.filter((p) => p.status !== 'REMOVED'),
    [allProfiles],
  );

  const [subjectId, setSubjectId] = useState(initialSubjectId ?? '');
  const [loadedProfile, setLoadedProfile] = useState<MemberProfile | null>(null);
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<Gender>('MALE');
  const [branchId, setBranchId] = useState('');
  const [generation, setGeneration] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType>('LUNAR');
  const [bio, setBio] = useState('');
  const [portraitMediaId, setPortraitMediaId] = useState<string | null | undefined>(undefined);
  const [uploadingPortrait, setUploadingPortrait] = useState(false);
  const [reason, setReason] = useState('');

  const [subjectError, setSubjectError] = useState<string | undefined>();
  const [nameError, setNameError] = useState<string | undefined>();
  const [generationError, setGenerationError] = useState<string | undefined>();
  const [deathDateError, setDeathDateError] = useState<string | undefined>();
  const [bioError, setBioError] = useState<string | undefined>();
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);

  const fullNameRef = useRef<HTMLInputElement>(null);
  const generationRef = useRef<HTMLInputElement>(null);
  const deathDateRef = useRef<HTMLInputElement>(null);
  const bioRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  const hydrateFromProfile = useCallback((profile: MemberProfile) => {
    setLoadedProfile(profile);
    setFullName(profile.fullName);
    setGender(profile.gender ?? 'MALE');
    setBranchId(profile.branchId ?? '');
    setGeneration(profile.generation != null ? String(profile.generation) : '');
    setBirthDate(formatDateInput(profile.birthDate));
    setDeathDate(formatDateInput(profile.deathDate));
    setDeathCalendar(profile.deathCalendar ?? 'LUNAR');
    setBio(profile.bio ?? '');
    setPortraitMediaId(undefined);
    setNameError(undefined);
    setGenerationError(undefined);
    setDeathDateError(undefined);
    setBioError(undefined);
    setServerError(null);
    setConflictDetected(false);
  }, []);

  const pickedProfile = subjectId ? (profileById.get(subjectId) ?? null) : null;
  const currentProfile =
    loadedProfile && loadedProfile.id === subjectId && loadedProfile.status !== 'REMOVED'
      ? loadedProfile
      : pickedProfile && pickedProfile.status !== 'REMOVED'
        ? pickedProfile
        : null;

  useEffect(() => {
    if (!subjectId) {
      setLoadedProfile(null);
      return;
    }
    const found = profileById.get(subjectId);
    if (found && found.status !== 'REMOVED' && loadedProfile?.id !== found.id) {
      hydrateFromProfile(found);
    }
  }, [subjectId, profileById, loadedProfile?.id, hydrateFromProfile]);

  useEffect(() => {
    if (currentProfile) {
      onPreviewChange({ kind: 'profile', profile: currentProfile });
    } else {
      onPreviewChange(null);
    }
  }, [currentProfile, onPreviewChange]);

  const isBirthDatePrivate = Boolean(currentProfile?.personalFields?.birthDate?.isPrivate);
  const isBioPrivate = Boolean(currentProfile?.personalFields?.bio?.isPrivate);
  const isPortraitPrivate = Boolean(currentProfile?.personalFields?.portraitMediaId?.isPrivate);

  const submitMutation = useMutation({
    mutationFn: () => {
      if (!currentProfile) {
        throw new Error('Vui lòng chọn hồ sơ cần sửa.');
      }
      const proposed: Record<string, unknown> = {
        expectedUpdatedAt: currentProfile.updatedAt,
      };

      const trimmedName = fullName.trim();
      if (trimmedName !== currentProfile.fullName) proposed.fullName = trimmedName;
      if (gender !== currentProfile.gender) proposed.gender = gender;

      const nextBranch = branchId || null;
      if (nextBranch !== (currentProfile.branchId ?? null)) proposed.branchId = nextBranch;

      const nextGen = generation.trim() ? Number(generation) : null;
      if (nextGen !== (currentProfile.generation ?? null)) proposed.generation = nextGen;

      if (!isBirthDatePrivate) {
        const prevBirth = formatDateInput(currentProfile.birthDate);
        if (birthDate !== prevBirth) proposed.birthDate = birthDate || null;
      }

      if (currentProfile.status === 'DECEASED') {
        const prevDeath = formatDateInput(currentProfile.deathDate);
        if (deathDate !== prevDeath) proposed.deathDate = deathDate || null;
        if (deathCalendar !== (currentProfile.deathCalendar ?? 'LUNAR')) {
          proposed.deathCalendar = deathCalendar;
        }
      }

      if (!isBioPrivate) {
        const nextBio = bio.trim() || null;
        if (nextBio !== (currentProfile.bio ?? null)) proposed.bio = nextBio;
      }

      if (!isPortraitPrivate && portraitMediaId !== undefined) {
        proposed.portraitMediaId = portraitMediaId;
      }

      if (Object.keys(proposed).length <= 1) {
        throw new Error('Vui lòng thay đổi ít nhất một thông tin trước khi gửi đề nghị.');
      }

      return updateRequestsApi.createRequest({
        type: 'EDIT_PROFILE',
        subjectId: currentProfile.id,
        proposed,
        reason: reason.trim(),
      });
    },
    onSuccess: (res) => {
      invalidateRequestQueries(queryClient, res.data?.id);
      onSubmitted(res.data?.id);
    },
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409) {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['profiles'] }),
          queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
        ]);
        setConflictDetected(true);
      } else {
        setConflictDetected(false);
      }
      setServerError(extractRequestError(err));
    },
  });

  async function handleReloadLatest() {
    if (!currentProfile) return;
    setReloadingLatest(true);
    try {
      const fresh = await genealogyApi.getProfile(currentProfile.id);
      if (fresh.status === 'REMOVED') {
        setSubjectId('');
        setLoadedProfile(null);
        toast.show('info', t('Hồ sơ này đã được ẩn thông tin trước đó.'));
        return;
      }
      hydrateFromProfile(fresh);
      toast.show('info', t('Đã tải lại phiên bản hồ sơ mới nhất.'));
    } catch (err) {
      setServerError(extractRequestError(err));
    } finally {
      setReloadingLatest(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    setConflictDetected(false);

    let nextSubjectError: string | undefined;
    let nextNameError: string | undefined;
    let nextGenError: string | undefined;
    let nextDeathError: string | undefined;
    let nextBioError: string | undefined;
    let nextReasonError: string | undefined;
    let focusTarget: (() => void) | null = null;

    if (!subjectId || !currentProfile) {
      nextSubjectError = 'Vui lòng chọn hồ sơ cần sửa.';
      focusTarget ??= () => document.getElementById('edit-profile-subject')?.focus();
    } else {
      const trimmedName = fullName.trim();
      if (!trimmedName) {
        nextNameError = 'Vui lòng nhập họ và tên.';
        focusTarget ??= () => fullNameRef.current?.focus();
      } else if (trimmedName.length > 120) {
        nextNameError = 'Họ và tên không được vượt quá 120 ký tự.';
        focusTarget ??= () => fullNameRef.current?.focus();
      } else if (!isValidPersonName(trimmedName)) {
        nextNameError = PERSON_NAME_INVALID_ERROR;
        focusTarget ??= () => fullNameRef.current?.focus();
      }

      if (generation.trim()) {
        const genNum = Number(generation);
        if (!Number.isInteger(genNum) || genNum < 1 || genNum > 50) {
          nextGenError = 'Đời phải là số nguyên từ 1 đến 50.';
          focusTarget ??= () => generationRef.current?.focus();
        }
      }

      if (
        currentProfile.status === 'DECEASED' &&
        birthDate &&
        deathDate &&
        isDeathBeforeBirth(birthDate, deathDate, deathCalendar)
      ) {
        nextDeathError = 'Ngày mất không được nhỏ hơn ngày sinh.';
        focusTarget ??= () => deathDateRef.current?.focus();
      }

      if (!isBioPrivate && bio.trim().length > 1000) {
        nextBioError = 'Tiểu sử ngắn không được vượt quá 1000 ký tự.';
        focusTarget ??= () => bioRef.current?.focus();
      }
    }

    if (!reason.trim()) {
      nextReasonError = 'Vui lòng nhập lời nhắn cho người duyệt.';
      focusTarget ??= () => reasonRef.current?.focus();
    }

    setSubjectError(nextSubjectError);
    setNameError(nextNameError);
    setGenerationError(nextGenError);
    setDeathDateError(nextDeathError);
    setBioError(nextBioError);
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
        id="edit-profile-subject"
        label={t('Hồ sơ cần sửa')}
        required
        profiles={editableProfiles}
        branchNameById={branchNameById}
        value={subjectId}
        error={subjectError ? t(subjectError) : undefined}
        onChange={(val) => {
          setSubjectId(val);
          if (subjectError) setSubjectError(undefined);
          if (!val) {
            setLoadedProfile(null);
            return;
          }
          const target = profileById.get(val);
          if (target && target.status !== 'REMOVED') hydrateFromProfile(target);
        }}
      />

      {currentProfile && (
        <>
          <FormField
            label={t('Họ và tên')}
            htmlFor="edit-fullname"
            errorId="edit-fullname-error"
            required
            error={nameError ? t(nameError) : undefined}
          >
            <Input
              ref={fullNameRef}
              id="edit-fullname"
              maxLength={120}
              value={fullName}
              hasError={Boolean(nameError)}
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? 'edit-fullname-error' : undefined}
              onChange={(e) => {
                setFullName(e.target.value);
                if (nameError) setNameError(undefined);
              }}
            />
          </FormField>

          <div className="rq-form-grid-2">
            <FormField label={t('Giới tính')} htmlFor="edit-gender">
              <select
                id="edit-gender"
                className="select-input"
                value={gender}
                onChange={(e) => setGender(e.target.value as Gender)}
              >
                <option value="MALE">{t('Nam')}</option>
                <option value="FEMALE">{t('Nữ')}</option>
                <option value="OTHER">{t('Khác')}</option>
              </select>
            </FormField>

            <FormField
              label={t('Đời')}
              htmlFor="edit-generation"
              errorId="edit-generation-error"
              error={generationError ? t(generationError) : undefined}
            >
              <Input
                ref={generationRef}
                id="edit-generation"
                type="number"
                min={1}
                max={50}
                value={generation}
                hasError={Boolean(generationError)}
                aria-invalid={Boolean(generationError)}
                aria-describedby={generationError ? 'edit-generation-error' : undefined}
                onChange={(e) => {
                  setGeneration(e.target.value);
                  if (generationError) setGenerationError(undefined);
                }}
              />
            </FormField>
          </div>

          <div className="rq-form-grid-2">
            <FormField label={t('Thuộc chi')} htmlFor="edit-branch">
              <select
                id="edit-branch"
                className="select-input"
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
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
              label={t('Ngày sinh')}
              htmlFor="edit-birthdate"
              hint={
                isBirthDatePrivate
                  ? t('Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị')
                  : undefined
              }
            >
              <Input
                id="edit-birthdate"
                type="date"
                value={birthDate}
                disabled={isBirthDatePrivate}
                onChange={(e) => setBirthDate(e.target.value)}
              />
            </FormField>
          </div>

          {currentProfile.status === 'DECEASED' && (
            <div className="rq-form-grid-2">
              <FormField
                label={t('Ngày mất')}
                htmlFor="edit-deathdate"
                errorId="edit-deathdate-error"
                error={deathDateError ? t(deathDateError) : undefined}
              >
                <Input
                  ref={deathDateRef}
                  id="edit-deathdate"
                  type="date"
                  max={todayVn}
                  value={deathDate}
                  hasError={Boolean(deathDateError)}
                  aria-invalid={Boolean(deathDateError)}
                  aria-describedby={deathDateError ? 'edit-deathdate-error' : undefined}
                  onChange={(e) => {
                    setDeathDate(e.target.value);
                    if (deathDateError) setDeathDateError(undefined);
                  }}
                />
              </FormField>

              <FormField label={t('Loại lịch ngày giỗ')} htmlFor="edit-deathcalendar">
                <select
                  id="edit-deathcalendar"
                  className="select-input"
                  value={deathCalendar}
                  onChange={(e) => setDeathCalendar(e.target.value as CalendarType)}
                >
                  <option value="LUNAR">{t('Âm lịch')}</option>
                  <option value="SOLAR">{t('Dương lịch')}</option>
                </select>
              </FormField>
            </div>
          )}

          <FormField
            label={t('Tiểu sử ngắn')}
            htmlFor="edit-bio"
            errorId="edit-bio-error"
            hint={
              isBioPrivate
                ? t('Đang ẩn theo cài đặt riêng tư của thành viên — giữ nguyên khi gửi đề nghị')
                : undefined
            }
            error={bioError ? t(bioError) : undefined}
          >
            <textarea
              ref={bioRef}
              id="edit-bio"
              className={`textarea-input${bioError ? ' has-error' : ''}`}
              maxLength={1000}
              disabled={isBioPrivate}
              placeholder={
                isBioPrivate
                  ? t('Đã ẩn theo cài đặt riêng tư của thành viên')
                  : t('Ghi chú ngắn về vai vế, quê quán')
              }
              value={bio}
              aria-invalid={Boolean(bioError)}
              aria-describedby={bioError ? 'edit-bio-error' : undefined}
              onChange={(e) => {
                setBio(e.target.value);
                if (bioError) setBioError(undefined);
              }}
            />
          </FormField>

          <PortraitField
            key={currentProfile.id}
            mode="edit"
            personName={fullName || currentProfile.fullName}
            existingPortraitMediaId={currentProfile.portraitMediaId}
            value={portraitMediaId}
            isPrivate={isPortraitPrivate}
            onChange={setPortraitMediaId}
            onUploadingChange={setUploadingPortrait}
          />
        </>
      )}

      <FormField
        label={t('Lời nhắn cho người duyệt')}
        htmlFor="edit-reason"
        errorId="edit-reason-error"
        required
        error={reasonError ? t(reasonError) : undefined}
      >
        <textarea
          ref={reasonRef}
          id="edit-reason"
          className={`textarea-input${reasonError ? ' has-error' : ''}`}
          maxLength={1000}
          placeholder={t('Ghi căn cứ như giấy khai sinh, gia phả giấy')}
          value={reason}
          aria-invalid={Boolean(reasonError)}
          aria-describedby={reasonError ? 'edit-reason-error' : undefined}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(undefined);
          }}
        />
      </FormField>

      {serverError && (
        <div role="alert" className="alert alert-error stack-sm">
          <span>{formatRequestErrorDisplay(serverError, t)}</span>
          {conflictDetected && (
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                isLoading={reloadingLatest}
                onClick={() => void handleReloadLatest()}
              >
                {t('Tải lại phiên bản mới nhất')}
              </Button>
            </div>
          )}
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
