import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../../lib/api';
import { getTodayVietnamDateKey } from '../../lib/date';
import { formatIsoDateVi } from '../../lib/funds-api';
import type { CalendarType } from '../../lib/genealogy-api';
import {
  SUPPORT_QUERY_KEYS,
  supportApi,
  validateProfileCorrectionForm,
  type CorrectableProfile,
  type ProfileCorrectionFormErrors,
  type SupportTicketView,
} from '../../lib/support-api';
import { Button, FormField, Input, useToast } from '../ui';

const CALENDAR_LABELS: Record<string, string> = {
  SOLAR: 'Dương lịch',
  LUNAR: 'Âm lịch',
};

interface ProfileCorrectionFormProps {
  ticketId: string;
  profile: CorrectableProfile;
  onSuccess: (updated: SupportTicketView) => void;
  onConflict: () => void;
  onCancel: () => void;
  onPendingChange?: (pending: boolean) => void;
}

function focusFirst(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
}

export function ProfileCorrectionForm({
  ticketId,
  profile,
  onSuccess,
  onConflict,
  onCancel,
  onPendingChange,
}: ProfileCorrectionFormProps) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [initialProfile] = useState(profile);
  const hasNewerVersion = profile.updatedAt !== initialProfile.updatedAt;

  const [fullName, setFullName] = useState(initialProfile.fullName);
  const [birthDate, setBirthDate] = useState(initialProfile.birthDate?.slice(0, 10) ?? '');
  const [deathDate, setDeathDate] = useState(initialProfile.deathDate?.slice(0, 10) ?? '');
  const [deathCalendar, setDeathCalendar] = useState<CalendarType | ''>(
    initialProfile.deathCalendar ?? '',
  );
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<ProfileCorrectionFormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [isConflict, setIsConflict] = useState(false);

  const previewChanges = useMemo(() => {
    const rows: Array<{ label: string; before: string; after: string }> = [];
    if (fullName.trim() !== initialProfile.fullName) {
      rows.push({
        label: 'Họ tên',
        before: initialProfile.fullName,
        after: fullName.trim() || '—',
      });
    }
    const origBirth = initialProfile.birthDate?.slice(0, 10) ?? '';
    if (birthDate.trim() !== origBirth) {
      rows.push({
        label: 'Ngày sinh',
        before: formatIsoDateVi(origBirth),
        after: formatIsoDateVi(birthDate.trim()),
      });
    }
    const origDeath = initialProfile.deathDate?.slice(0, 10) ?? '';
    if (deathDate.trim() !== origDeath) {
      rows.push({
        label: 'Ngày mất',
        before: formatIsoDateVi(origDeath),
        after: formatIsoDateVi(deathDate.trim()),
      });
    }
    const origCal = initialProfile.deathCalendar ?? '';
    if (deathCalendar !== origCal) {
      rows.push({
        label: 'Loại lịch ngày mất',
        before: CALENDAR_LABELS[origCal] ?? '—',
        after: CALENDAR_LABELS[deathCalendar] ?? '—',
      });
    }
    return rows;
  }, [fullName, birthDate, deathDate, deathCalendar, initialProfile]);

  const mutation = useMutation({
    mutationFn: async () => {
      const check = validateProfileCorrectionForm(
        { fullName, birthDate, deathDate, deathCalendar, note },
        initialProfile,
      );
      if (!check.valid) {
        setErrors(check.errors);
        focusFirst([
          check.errors.fullName && 'corr-fullname',
          check.errors.birthDate && 'corr-birth',
          check.errors.deathDate && 'corr-death',
          check.errors.deathCalendar && 'corr-calendar',
          check.errors.note && 'corr-note',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      return supportApi.correctProfile(ticketId, {
        ...check.changedFields,
        note: note.trim(),
        expectedUpdatedAt: initialProfile.updatedAt,
      });
    },
    onSuccess: (updated) => {
      toast.show('success', 'Đã cập nhật hồ sơ Đã mất theo phiếu hỗ trợ và ghi nhật ký.');
      void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.all });
      void queryClient.invalidateQueries({ queryKey: ['family-tree'] });
      void queryClient.invalidateQueries({ queryKey: ['profiles'] });
      void queryClient.invalidateQueries({ queryKey: ['profile-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] });
      onSuccess(updated);
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      const msg =
        err instanceof ApiError ? err.message : 'Không thể cập nhật hồ sơ. Vui lòng thử lại.';
      setSubmitError(msg);
      if (err instanceof ApiError) {
        setIsConflict(err.status === 409 || err.status === 403 || err.status === 404);
      }
      toast.show('error', msg);
    },
  });

  useEffect(() => {
    onPendingChange?.(mutation.isPending);
    return () => onPendingChange?.(false);
  }, [mutation.isPending, onPendingChange]);

  function handleBlur(field: keyof ProfileCorrectionFormErrors) {
    const check = validateProfileCorrectionForm(
      { fullName, birthDate, deathDate, deathCalendar, note },
      initialProfile,
    );
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    setIsConflict(false);
    if (!mutation.isPending) mutation.mutate();
  }

  const todayKey = getTodayVietnamDateKey();

  return (
    <form
      id="profile-correction-form"
      onSubmit={handleSubmit}
      noValidate
      className="stack-md support-correction-form"
    >
      <div className="funds-readonly-note">
        Chỉ được chỉnh sửa các trường thông tin cơ bản của hồ sơ <strong>Đã mất</strong> (không thay
        đổi quan hệ huyết thống, chi phái, thế hệ hay trạng thái sống).
      </div>

      {hasNewerVersion && (
        <div className="funds-warning-box" role="status">
          <span>
            Hồ sơ vừa có cập nhật mới trong lúc bạn đang chỉnh sửa. Bạn nên tải lại phiếu trước khi
            lưu để tránh ghi đè dữ liệu.
          </span>
          <div className="funds-error-actions">
            <Button type="button" variant="secondary" size="sm" onClick={onConflict}>
              Tải lại phiếu
            </Button>
          </div>
        </div>
      )}

      {(submitError || errors.general) && (
        <div className="alert alert-error" role="alert">
          <span>{submitError || errors.general}</span>
          {isConflict && (
            <div className="funds-error-actions">
              <Button type="button" variant="secondary" size="sm" onClick={onConflict}>
                Tải lại phiếu
              </Button>
            </div>
          )}
        </div>
      )}

      <FormField
        label="Họ và tên"
        htmlFor="corr-fullname"
        errorId="corr-fullname-error"
        required
        error={errors.fullName}
      >
        <Input
          id="corr-fullname"
          maxLength={120}
          value={fullName}
          hasError={Boolean(errors.fullName)}
          onChange={(e) => {
            setFullName(e.target.value);
            if (errors.fullName) setErrors((prev) => ({ ...prev, fullName: undefined }));
          }}
          onBlur={() => handleBlur('fullName')}
        />
      </FormField>

      <div className="funds-form-row">
        <FormField
          label="Ngày sinh"
          htmlFor="corr-birth"
          errorId="corr-birth-error"
          error={errors.birthDate}
        >
          <Input
            id="corr-birth"
            type="date"
            max={todayKey}
            value={birthDate}
            hasError={Boolean(errors.birthDate)}
            onChange={(e) => {
              setBirthDate(e.target.value);
              if (errors.birthDate) setErrors((prev) => ({ ...prev, birthDate: undefined }));
            }}
            onBlur={() => handleBlur('birthDate')}
          />
        </FormField>

        <FormField
          label="Ngày mất"
          htmlFor="corr-death"
          errorId="corr-death-error"
          error={errors.deathDate}
        >
          <Input
            id="corr-death"
            type="date"
            max={todayKey}
            value={deathDate}
            hasError={Boolean(errors.deathDate)}
            onChange={(e) => {
              setDeathDate(e.target.value);
              if (errors.deathDate) setErrors((prev) => ({ ...prev, deathDate: undefined }));
            }}
            onBlur={() => handleBlur('deathDate')}
          />
        </FormField>
      </div>

      <FormField
        label="Loại lịch ngày mất"
        htmlFor="corr-calendar"
        errorId="corr-calendar-error"
        error={errors.deathCalendar}
      >
        <select
          id="corr-calendar"
          className={`ui-input${errors.deathCalendar ? ' has-error' : ''}`}
          value={deathCalendar}
          onChange={(e) => {
            setDeathCalendar(e.target.value as CalendarType | '');
            if (errors.deathCalendar) {
              setErrors((prev) => ({ ...prev, deathCalendar: undefined }));
            }
          }}
          onBlur={() => handleBlur('deathCalendar')}
        >
          <option value="">Chọn loại lịch</option>
          <option value="SOLAR">Dương lịch</option>
          <option value="LUNAR">Âm lịch</option>
        </select>
      </FormField>

      {previewChanges.length > 0 && (
        <div className="support-diff-box" aria-label="Đối chiếu Trước và Sau">
          <p className="support-diff-title">Đối chiếu Trước / Sau</p>
          <table className="support-diff-table">
            <thead>
              <tr>
                <th>Trường</th>
                <th>Trước</th>
                <th>Sau</th>
              </tr>
            </thead>
            <tbody>
              {previewChanges.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td>{row.before}</td>
                  <td className="support-diff-after">{row.after}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <FormField
        label="Căn cứ chỉnh sửa"
        htmlFor="corr-note"
        errorId="corr-note-error"
        required
        error={errors.note}
      >
        <textarea
          id="corr-note"
          className={`ui-input${errors.note ? ' has-error' : ''}`}
          rows={2}
          maxLength={2000}
          value={note}
          aria-invalid={Boolean(errors.note)}
          aria-describedby={errors.note ? 'corr-note-error' : undefined}
          placeholder="VD: Đính chính theo bia mộ và xác nhận của Trưởng chi..."
          onChange={(e) => {
            setNote(e.target.value);
            if (errors.note) setErrors((prev) => ({ ...prev, note: undefined }));
          }}
          onBlur={() => handleBlur('note')}
        />
        <span className="funds-char-count" aria-hidden="true">
          {note.length}/2000
        </span>
      </FormField>

      <div className="funds-modal-footer">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={mutation.isPending}
          onClick={onCancel}
        >
          Quay lại
        </Button>
        <Button variant="primary" size="sm" type="submit" isLoading={mutation.isPending}>
          Lưu chỉnh sửa hồ sơ
        </Button>
      </div>
    </form>
  );
}
