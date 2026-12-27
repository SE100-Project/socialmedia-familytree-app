import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import { genealogyApi } from '../../lib/genealogy-api';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_QUERY_KEYS,
  supportApi,
  validateCreateTicketForm,
  type CreateTicketFormErrors,
  type SupportTicketCategory,
  type SupportTicketView,
} from '../../lib/support-api';
import { ProfilePicker } from '../genealogy/ProfilePicker';
import { Button, FormField, Input, Modal, useToast } from '../ui';

interface CreateTicketModalProps {
  isOpen: boolean;
  onClose: () => void;
  hasProfile: boolean;
  onCreated?: (ticket: SupportTicketView) => void;
}

const CATEGORIES: SupportTicketCategory[] = [
  'PROFILE_DATA',
  'ACCOUNT_LINK',
  'SYSTEM_ERROR',
  'OTHER',
];

function focusFirst(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => document.getElementById(firstId)?.focus(), 0);
}

export function CreateTicketModal({
  isOpen,
  onClose,
  hasProfile,
  onCreated,
}: CreateTicketModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [category, setCategory] = useState<SupportTicketCategory>('PROFILE_DATA');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reason, setReason] = useState('');
  const [targetProfileId, setTargetProfileId] = useState('');
  const [manualUuidMode, setManualUuidMode] = useState(false);
  const [errors, setErrors] = useState<CreateTicketFormErrors>({});
  const [submitError, setSubmitError] = useState('');

  const wasOpenRef = useRef(false);
  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!justOpened) return;
    setCategory('PROFILE_DATA');
    setTitle('');
    setDescription('');
    setReason('');
    setTargetProfileId('');
    setManualUuidMode(false);
    setErrors({});
    setSubmitError('');
  }, [isOpen]);

  const profilesQuery = useQuery({
    queryKey: ['profiles', 'support-ticket-picker'],
    queryFn: () => genealogyApi.listAllProfiles(),
    enabled: isOpen && hasProfile && !manualUuidMode,
    staleTime: 60_000,
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'support-ticket-picker'],
    queryFn: () => genealogyApi.listBranches(100),
    enabled: isOpen && hasProfile && !manualUuidMode,
    staleTime: 60_000,
  });

  const profiles = useMemo(() => profilesQuery.data ?? [], [profilesQuery.data]);
  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  useEffect(() => {
    if (!isOpen || manualUuidMode || !hasProfile || !profilesQuery.isSuccess) return;
    const trimmed = targetProfileId.trim();
    if (!trimmed) return;
    if (!profiles.some((p) => p.id === trimmed)) {
      setTargetProfileId('');
    }
  }, [isOpen, manualUuidMode, hasProfile, profilesQuery.isSuccess, profiles, targetProfileId]);

  const mutation = useMutation({
    mutationFn: async () => {
      const validation = validateCreateTicketForm({
        category,
        title,
        description,
        reason,
        targetProfileId,
      });
      if (!validation.valid) {
        setErrors(validation.errors);
        focusFirst([
          validation.errors.targetProfileId && 'ticket-profile',
          validation.errors.title && 'ticket-title',
          validation.errors.description && 'ticket-description',
          validation.errors.reason && 'ticket-reason',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      return supportApi.create({
        category,
        title: title.trim(),
        description: description.trim(),
        reason: reason.trim(),
        targetProfileId: targetProfileId.trim() || null,
      });
    },
    onSuccess: (created) => {
      toast.show(
        'success',
        created.status === 'CONFIRMED'
          ? 'Phiếu đã được tự động xác nhận và chuyển sang hàng đợi Kỹ thuật viên.'
          : 'Đã gửi phiếu hỗ trợ. Vui lòng chờ Trưởng chi hoặc Trưởng họ xác nhận.',
      );
      void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.all });
      onCreated?.(created);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : 'Không thể gửi phiếu hỗ trợ. Vui lòng thử lại.',
      );
    },
  });

  function handleBlur(field: keyof CreateTicketFormErrors) {
    const check = validateCreateTicketForm({
      category,
      title,
      description,
      reason,
      targetProfileId,
    });
    setErrors((prev) => ({ ...prev, [field]: check.errors[field] }));
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    if (!mutation.isPending) mutation.mutate();
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title="Gửi phiếu hỗ trợ dữ liệu"
      footer={
        <div className="funds-modal-footer">
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="create-support-ticket-form"
            isLoading={mutation.isPending}
          >
            Gửi phiếu hỗ trợ
          </Button>
        </div>
      }
    >
      <form
        id="create-support-ticket-form"
        onSubmit={handleSubmit}
        noValidate
        className="stack-md"
      >
        {submitError && (
          <div className="alert alert-error" role="alert">
            {submitError}
          </div>
        )}

        <FormField label="Loại yêu cầu" htmlFor="ticket-category" required>
          <select
            id="ticket-category"
            className="ui-input"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value as SupportTicketCategory);
              if (errors.targetProfileId) {
                setErrors((prev) => ({ ...prev, targetProfileId: undefined }));
              }
            }}
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {SUPPORT_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
        </FormField>

        <div className="stack-sm">
          {!manualUuidMode && hasProfile ? (
            <ProfilePicker
              id="ticket-profile"
              label={
                category === 'PROFILE_DATA'
                  ? 'Hồ sơ cần hỗ trợ'
                  : 'Hồ sơ liên quan (tùy chọn)'
              }
              required={category === 'PROFILE_DATA'}
              profiles={profiles}
              branchNameById={branchNameById}
              value={targetProfileId}
              error={errors.targetProfileId}
              hint={
                profilesQuery.isError
                  ? 'Không tải được danh sách hồ sơ. Bạn có thể chuyển sang nhập mã hồ sơ.'
                  : 'Chọn đúng hồ sơ cần Kỹ thuật viên kiểm tra hoặc sửa dữ liệu.'
              }
              onChange={(val) => {
                setTargetProfileId(val);
                if (errors.targetProfileId) {
                  setErrors((prev) => ({ ...prev, targetProfileId: undefined }));
                }
              }}
            />
          ) : (
            <FormField
              label={
                category === 'PROFILE_DATA'
                  ? 'Mã hồ sơ cần hỗ trợ'
                  : 'Mã hồ sơ liên quan (tùy chọn)'
              }
              htmlFor="ticket-profile"
              errorId="ticket-profile-error"
              required={category === 'PROFILE_DATA'}
              error={errors.targetProfileId}
              hint="Nhập đúng mã định danh của hồ sơ trong dòng họ."
            >
              <Input
                id="ticket-profile"
                value={targetProfileId}
                hasError={Boolean(errors.targetProfileId)}
                aria-describedby={errors.targetProfileId ? 'ticket-profile-error' : undefined}
                placeholder="VD: 550e8400-e29b-41d4-a716-446655440000"
                onChange={(e) => {
                  setTargetProfileId(e.target.value);
                  if (errors.targetProfileId) {
                    setErrors((prev) => ({ ...prev, targetProfileId: undefined }));
                  }
                }}
                onBlur={() => handleBlur('targetProfileId')}
              />
            </FormField>
          )}
          {hasProfile && (
            <button
              type="button"
              className="tx-history-link"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => {
                setManualUuidMode((prev) => {
                  const next = !prev;
                  if (!next && profilesQuery.isSuccess) {
                    const trimmed = targetProfileId.trim();
                    if (trimmed && !profiles.some((p) => p.id === trimmed)) {
                      setTargetProfileId('');
                    }
                  }
                  return next;
                });
              }}
            >
              {manualUuidMode ? 'Chọn từ danh sách hồ sơ' : 'Nhập mã hồ sơ thủ công'}
            </button>
          )}
        </div>

        <FormField
          label="Tiêu đề"
          htmlFor="ticket-title"
          errorId="ticket-title-error"
          required
          error={errors.title}
        >
          <Input
            id="ticket-title"
            maxLength={200}
            value={title}
            hasError={Boolean(errors.title)}
            aria-describedby={errors.title ? 'ticket-title-error' : undefined}
            placeholder="VD: Đính chính ngày mất của cụ Nguyễn Văn A"
            onChange={(e) => {
              setTitle(e.target.value);
              if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
            }}
            onBlur={() => handleBlur('title')}
          />
          <span className="funds-char-count" aria-hidden="true">
            {title.length}/200
          </span>
        </FormField>

        <FormField
          label="Mô tả lỗi và dữ liệu cần sửa"
          htmlFor="ticket-description"
          errorId="ticket-description-error"
          required
          error={errors.description}
        >
          <textarea
            id="ticket-description"
            className={`ui-input${errors.description ? ' has-error' : ''}`}
            rows={3}
            maxLength={3000}
            value={description}
            aria-invalid={Boolean(errors.description)}
            aria-describedby={errors.description ? 'ticket-description-error' : undefined}
            placeholder="Ghi rõ thông tin hiện tại bị sai và thông tin chính xác cần cập nhật..."
            onChange={(e) => {
              setDescription(e.target.value);
              if (errors.description) setErrors((prev) => ({ ...prev, description: undefined }));
            }}
            onBlur={() => handleBlur('description')}
          />
          <span className="funds-char-count" aria-hidden="true">
            {description.length}/3000
          </span>
        </FormField>

        <FormField
          label="Lý do cần Kỹ thuật viên can thiệp"
          htmlFor="ticket-reason"
          errorId="ticket-reason-error"
          required
          error={errors.reason}
        >
          <textarea
            id="ticket-reason"
            className={`ui-input${errors.reason ? ' has-error' : ''}`}
            rows={2}
            maxLength={1000}
            value={reason}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? 'ticket-reason-error' : undefined}
            placeholder="VD: Hồ sơ đã mất nên không thể đề nghị sửa bằng luồng thông thường..."
            onChange={(e) => {
              setReason(e.target.value);
              if (errors.reason) setErrors((prev) => ({ ...prev, reason: undefined }));
            }}
            onBlur={() => handleBlur('reason')}
          />
          <span className="funds-char-count" aria-hidden="true">
            {reason.length}/1000
          </span>
        </FormField>
      </form>
    </Modal>
  );
}
