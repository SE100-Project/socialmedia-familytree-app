import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, FormField, Modal, useToast } from '../ui';
import { ProfilePicker } from './ProfilePicker';
import {
  computeExpectedGeneration,
  genealogyApi,
  PLACEMENT_RELATION_LABELS,
  type PlaceProfileResult,
  type PlacementRelation,
} from '../../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { treeApi } from '../../lib/tree-api';

export interface PlaceProfileTarget {
  id: string;
  fullName: string;
  branchId: string | null;
  generation?: number | null;
}

export interface PlaceProfileDialogProps {
  isOpen: boolean;
  target: PlaceProfileTarget | null;
  onClose: () => void;
  onPlaced?: (result: PlaceProfileResult) => void | Promise<void>;
}

const RELATION_OPTIONS: Array<{ value: PlacementRelation; label: string }> = [
  { value: 'CHILD_OF', label: PLACEMENT_RELATION_LABELS.CHILD_OF },
  { value: 'PARENT_OF', label: PLACEMENT_RELATION_LABELS.PARENT_OF },
  { value: 'SPOUSE_OF', label: PLACEMENT_RELATION_LABELS.SPOUSE_OF },
];

export function PlaceProfileDialog({
  isOpen,
  target,
  onClose,
  onPlaced,
}: PlaceProfileDialogProps) {
  const { user } = useMe();
  const toast = useToast();
  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);

  const [relation, setRelation] = useState<PlacementRelation>('CHILD_OF');
  const [relativeProfileId, setRelativeProfileId] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setRelation('CHILD_OF');
      setRelativeProfileId('');
      setReason('');
      setFormError('');
    }
  }, [isOpen, target?.id]);

  const profilesQuery = useQuery({
    queryKey: ['profiles', 'place-dialog', user?.clanId],
    queryFn: () => genealogyApi.listAllProfiles(),
    enabled: isOpen && Boolean(target),
  });

  // Chỉ nối được vào người đã có vị trí trên cây, nên loại các hồ sơ cũng đang chờ
  const unplacedQuery = useQuery({
    queryKey: ['tree-unplaced', 'place-dialog', user?.id],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
    enabled: isOpen && Boolean(target),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'place-dialog'],
    queryFn: () => genealogyApi.listBranches(100),
    enabled: isOpen && Boolean(target),
  });

  const branchNameById = useMemo(
    () => new Map((branchesQuery.data?.items ?? []).map((b) => [b.id, b.name])),
    [branchesQuery.data],
  );

  const candidateRelatives = useMemo(() => {
    // Chưa biết ai đang chờ thì chưa gợi ý, tránh hiện thoáng qua người chưa có vị trí
    if (unplacedQuery.isPending) return [];
    const all = profilesQuery.data ?? [];
    const unplacedIds = new Set((unplacedQuery.data ?? []).map((p) => p.id));
    return all.filter((p) => {
      if (unplacedIds.has(p.id)) return false;
      if (p.status === 'REMOVED') return false;
      if (target && p.id === target.id) return false;
      if (user?.clanId && p.clanId !== user.clanId) return false;
      if (!clanHead) {
        return Boolean(p.branchId && managedBranchIds.includes(p.branchId));
      }
      return true;
    });
  }, [
    profilesQuery.data,
    unplacedQuery.data,
    unplacedQuery.isPending,
    target,
    user?.clanId,
    clanHead,
    managedBranchIds,
  ]);

  const selectedRelative = useMemo(
    () => candidateRelatives.find((p) => p.id === relativeProfileId) ?? null,
    [candidateRelatives, relativeProfileId],
  );

  const expectedGeneration = useMemo(
    () =>
      selectedRelative ? computeExpectedGeneration(relation, selectedRelative.generation) : null,
    [relation, selectedRelative],
  );

  const placeMutation = useMutation({
    mutationFn: () => {
      if (!target) throw new Error('Chưa chọn hồ sơ cần nối vào cây.');
      return genealogyApi.placeProfile({
        profileId: target.id,
        relation,
        relativeProfileId,
        reason: reason.trim(),
      });
    },
    onSuccess: async (result) => {
      if (result.mode === 'DIRECT') {
        toast.show('success', `Đã nối trực tiếp ${target?.fullName ?? 'hồ sơ'} vào cây gia phả.`);
      } else {
        toast.show(
          'info',
          `Đã gửi đề nghị nối ${target?.fullName ?? 'hồ sơ'} vào cây gia phả để chờ phê duyệt.`,
        );
      }
      await onPlaced?.(result);
      onClose();
    },
    onError: (err: Error) => {
      setFormError(err.message);
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    if (!target) {
      setFormError('Không xác định được hồ sơ cần nối.');
      return;
    }
    if (!relativeProfileId) {
      setFormError('Vui lòng chọn hồ sơ người thân để nối quan hệ.');
      document.getElementById('place-profile-relative')?.focus();
      return;
    }
    if (!reason.trim()) {
      setFormError('Vui lòng nhập lý do nối hồ sơ vào cây gia phả.');
      document.getElementById('place-profile-reason')?.focus();
      return;
    }
    placeMutation.mutate();
  }

  return (
    <Modal
      isOpen={isOpen && Boolean(target)}
      onClose={onClose}
      title={target ? `Nối vào cây: ${target.fullName}` : 'Nối hồ sơ vào cây'}
      footer={
        <div className="form-actions form-actions--plain">
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={placeMutation.isPending}
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form="place-profile-dialog-form"
            isLoading={placeMutation.isPending}
          >
            Xác nhận nối
          </Button>
        </div>
      }
    >
      <form
        id="place-profile-dialog-form"
        onSubmit={handleSubmit}
        noValidate
        className="stack-md"
      >
        <FormField
          label={`Quan hệ của ${target?.fullName ?? 'hồ sơ này'} với người thân`}
          htmlFor="place-profile-relation"
          required
        >
          <select
            id="place-profile-relation"
            className="select-input"
            value={relation}
            onChange={(e) => setRelation(e.target.value as PlacementRelation)}
          >
            {RELATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </FormField>

        <ProfilePicker
          id="place-profile-relative"
          label="Người thân trên cây"
          required
          profiles={candidateRelatives}
          branchNameById={branchNameById}
          value={relativeProfileId}
          excludeId={target?.id}
          hint={
            !clanHead
              ? 'Chỉ hiển thị hồ sơ trong chi bạn quản lý. Nếu người thân ở chi khác, hãy liên hệ Trưởng họ.'
              : undefined
          }
          onChange={(val) => {
            setRelativeProfileId(val);
            if (formError) setFormError('');
          }}
        />

        {(profilesQuery.isLoading || unplacedQuery.isLoading) && (
          <small className="muted-text" role="status">
            Đang tải danh sách hồ sơ trong dòng họ…
          </small>
        )}
        {profilesQuery.isError && (
          <small role="alert" className="ui-field-error">
            Không tải được danh sách hồ sơ: {(profilesQuery.error as Error).message}
          </small>
        )}

        {selectedRelative && (
          <p className="muted-text" role="status">
            Đời dự kiến:{' '}
            <strong>
              {expectedGeneration !== null ? `Đời ${expectedGeneration}` : 'chưa xác định'}
            </strong>
          </p>
        )}

        <FormField
          label="Lý do nối hồ sơ"
          htmlFor="place-profile-reason"
          required
          hint="Bắt buộc để lưu nhật ký phả hệ hoặc gửi kèm đề nghị phê duyệt."
        >
          <textarea
            id="place-profile-reason"
            className="textarea-input"
            rows={3}
            maxLength={1000}
            required
            placeholder="Ví dụ: Xác minh là con trưởng của ông Nguyễn Văn A"
            value={reason}
            aria-invalid={Boolean(formError && !reason.trim())}
            onChange={(e) => {
              setReason(e.target.value);
              if (formError) setFormError('');
            }}
          />
        </FormField>

        {formError && (
          <div role="alert" className="alert alert-error">
            {formError}
          </div>
        )}
      </form>
    </Modal>
  );
}
