import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Dialog, FormField, useToast } from '../ui';
import { ProfilePicker } from './ProfilePicker';
import {
  computeExpectedGeneration,
  genealogyApi,
  PLACEMENT_RELATION_LABELS,
  type PlaceProfileResult,
  type PlacementRelation,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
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

export function PlaceProfileDialog({ isOpen, target, onClose, onPlaced }: PlaceProfileDialogProps) {
  const { user } = useMe();
  const toast = useToast();
  const t = useT();
  const clanHead = isClanHead(user);
  const managedBranchIds = useMemo(() => getManagedBranchIds(user), [user]);

  const [relation, setRelation] = useState<PlacementRelation>('CHILD_OF');
  const [relativeProfileId, setRelativeProfileId] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<{ relative?: string; reason?: string; form?: string }>({});

  useEffect(() => {
    if (isOpen) {
      setRelation('CHILD_OF');
      setRelativeProfileId('');
      setReason('');
      setErrors({});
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

  const targetName = target?.fullName ?? t('hồ sơ này');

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
        toast.show('success', t('Đã nối trực tiếp {name} vào cây gia phả.', { name: targetName }));
      } else {
        toast.show('info', t('Đã gửi đề nghị nối {name} vào cây gia phả.', { name: targetName }));
      }
      await onPlaced?.(result);
      onClose();
    },
    onError: (err: Error) => {
      setErrors({ form: translateServerMessage(t, err.message) });
    },
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;
    const nextErrors = {
      relative: relativeProfileId ? undefined : t('Chọn một người thân trên cây.'),
      reason: reason.trim() ? undefined : t('Nhập lý do nối hồ sơ.'),
    };
    setErrors(nextErrors);
    if (nextErrors.relative || nextErrors.reason) {
      const fieldId = nextErrors.relative ? 'place-profile-relative' : 'place-profile-reason';
      document.getElementById(fieldId)?.focus();
      return;
    }
    placeMutation.mutate();
  }

  return (
    <Dialog
      isOpen={isOpen && Boolean(target)}
      onClose={() => {
        if (!placeMutation.isPending) onClose();
      }}
      title={t('Nối {name} vào cây', { name: targetName })}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={onClose}
            disabled={placeMutation.isPending}
          >
            {t('Hủy')}
          </Button>
          <Button
            type="submit"
            form="place-profile-dialog-form"
            isLoading={placeMutation.isPending}
          >
            {t('Nối vào cây')}
          </Button>
        </>
      }
    >
      <form id="place-profile-dialog-form" onSubmit={handleSubmit} noValidate className="stack-md">
        <FormField
          label={t('{name} là gì của người thân?', { name: targetName })}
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
                {t(opt.label)}
              </option>
            ))}
          </select>
        </FormField>

        <ProfilePicker
          id="place-profile-relative"
          label={t('Người thân trên cây')}
          required
          profiles={candidateRelatives}
          branchNameById={branchNameById}
          value={relativeProfileId}
          excludeId={target?.id}
          hint={
            !clanHead
              ? t('Chỉ gồm người trong chi bạn quản lý. Người ở chi khác thì nhờ Trưởng họ nối.')
              : undefined
          }
          error={errors.relative}
          onChange={(val) => {
            setRelativeProfileId(val);
            setErrors((current) => ({ ...current, relative: undefined }));
          }}
        />

        {(profilesQuery.isLoading || unplacedQuery.isLoading) && (
          <small className="muted-text" role="status">
            {t('Đang tải danh sách hồ sơ')}
          </small>
        )}
        {profilesQuery.isError && (
          <small role="alert" className="ui-field-error">
            {t('Không tải được danh sách hồ sơ.')}{' '}
            {translateServerMessage(t, (profilesQuery.error as Error).message)}
          </small>
        )}

        {selectedRelative && (
          <p className="muted-text" role="status">
            {t('Đời dự kiến:')}{' '}
            <strong>
              {expectedGeneration !== null
                ? t('Đời {generation}', { generation: expectedGeneration })
                : t('chưa xác định')}
            </strong>
          </p>
        )}

        <FormField
          label={t('Lý do')}
          htmlFor="place-profile-reason"
          errorId="place-profile-reason-error"
          required
          error={errors.reason}
        >
          <textarea
            id="place-profile-reason"
            className="textarea-input"
            rows={3}
            maxLength={1000}
            required
            placeholder={t('Ví dụ: Con trưởng của ông Nguyễn Văn A')}
            value={reason}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? 'place-profile-reason-error' : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              setErrors((current) => ({ ...current, reason: undefined }));
            }}
          />
        </FormField>

        {errors.form && (
          <div role="alert" className="alert alert-error">
            {errors.form}
          </div>
        )}
      </form>
    </Dialog>
  );
}
