import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { invalidateFundLedger } from '../../lib/fund-ledger-api';
import {
  FUND_QUERY_KEYS,
  fundsApi,
  validateFundForm,
  type FundFormErrors,
  type FundFormValues,
  type FundScope,
  type FundView,
} from '../../lib/funds-api';
import type { BranchView } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, Input, useToast } from '../ui';
import { formatFundError } from './fund-format';
import './funds.css';

function focusFirstInvalidField(ids: Array<string | false | undefined | null>) {
  const firstId = ids.find((id): id is string => Boolean(id));
  if (!firstId) return;
  window.setTimeout(() => {
    document.getElementById(firstId)?.focus();
  }, 0);
}

export interface FundFormDialogProps {
  isOpen: boolean;
  editingFund: FundView | null;
  clanHead: boolean;
  managedBranchIds: string[];
  manageableBranches: BranchView[];
  onClose: () => void;
  onSaved?: (saved: FundView) => void;
}

export function FundFormDialog({
  isOpen,
  editingFund,
  clanHead,
  managedBranchIds,
  manageableBranches,
  onClose,
  onSaved,
}: FundFormDialogProps) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [values, setValues] = useState<FundFormValues>({
    code: '',
    name: '',
    purpose: '',
    scope: clanHead ? 'CLAN' : 'BRANCH',
    branchId: !clanHead && managedBranchIds.length > 0 ? managedBranchIds[0] : '',
  });
  const [errors, setErrors] = useState<FundFormErrors>({});
  const [submitError, setSubmitError] = useState('');
  const [submitConflict, setSubmitConflict] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingFund) {
      setValues({
        code: editingFund.code,
        name: editingFund.name,
        purpose: editingFund.purpose ?? '',
        scope: editingFund.scope,
        branchId: editingFund.branchId ?? '',
      });
    } else {
      setValues({
        code: '',
        name: '',
        purpose: '',
        scope: clanHead ? 'CLAN' : 'BRANCH',
        branchId: !clanHead && managedBranchIds.length > 0 ? managedBranchIds[0] : '',
      });
    }
    setErrors({});
    setSubmitError('');
    setSubmitConflict(false);
  }, [isOpen, editingFund, clanHead, managedBranchIds]);

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.options() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.summaries() });
    void queryClient.invalidateQueries({ queryKey: FUND_QUERY_KEYS.campaignsRoot() });
    void invalidateFundLedger(queryClient);
  }

  const mutation = useMutation({
    mutationFn: async () => {
      const check = validateFundForm(values, { isEdit: Boolean(editingFund) });
      if (!check.valid) {
        setErrors(check.errors);
        focusFirstInvalidField([
          Boolean(check.errors.code) && 'fund-code',
          Boolean(check.errors.name) && 'fund-name',
          Boolean(check.errors.purpose) && 'fund-purpose',
          Boolean(check.errors.branchId) && 'fund-branch',
        ]);
        throw new Error('VALIDATION_FAILED');
      }
      if (editingFund) {
        return fundsApi.updateFund(editingFund.id, {
          code: check.normalizedCode,
          name: values.name.trim(),
          purpose: values.purpose.trim(),
          expectedVersion: editingFund.version,
        });
      }
      return fundsApi.createFund({
        code: check.normalizedCode,
        name: values.name.trim(),
        purpose: values.purpose.trim(),
        scope: clanHead ? values.scope : 'BRANCH',
        ...(values.scope === 'BRANCH' || !clanHead
          ? { branchId: values.branchId }
          : { branchId: null }),
      });
    },
    onSuccess: (saved) => {
      toast.show(
        'success',
        editingFund
          ? t('Đã cập nhật quỹ "{name}".', { name: saved.name })
          : t('Đã tạo quỹ mới "{name}".', { name: saved.name }),
      );
      setSubmitConflict(false);
      invalidateAll();
      onSaved?.(saved);
      onClose();
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      const isEditConflict = Boolean(editingFund) && err instanceof ApiError && err.status === 409;
      setSubmitConflict(isEditConflict);
      setSubmitError(formatFundError(err));
    },
  });

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrors({});
    setSubmitError('');
    setSubmitConflict(false);
    if (!mutation.isPending) mutation.mutate();
  }

  const displaySubmitError = submitError
    ? submitConflict
      ? t('{message} Vui lòng tải lại danh sách để kiểm tra dữ liệu mới nhất.', {
          message: translateServerMessage(t, submitError),
        })
      : translateServerMessage(t, submitError)
    : '';

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => !mutation.isPending && onClose()}
      title={editingFund ? t('Sửa quỹ') : t('Tạo quỹ mới')}
      size="md"
      footer={
        <div className="fd-dlg-footer">
          <Button
            type="button"
            variant="secondary"
            disabled={mutation.isPending}
            onClick={onClose}
          >
            {t('Hủy')}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="fund-form"
            isLoading={mutation.isPending}
          >
            {editingFund ? t('Lưu thay đổi') : t('Tạo quỹ')}
          </Button>
        </div>
      }
    >
      <form id="fund-form" onSubmit={handleSubmit} noValidate className="fd-dlg-form">
        {displaySubmitError && (
          <div className="alert alert-error" role="alert">
            <span>{displaySubmitError}</span>
            {submitConflict && (
              <div className="fd-dlg-conflict">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    invalidateAll();
                    setSubmitConflict(false);
                    onClose();
                  }}
                >
                  {t('Tải lại danh sách')}
                </Button>
              </div>
            )}
          </div>
        )}

        <FormField
          label={t('Mã quỹ')}
          htmlFor="fund-code"
          errorId="fund-code-error"
          required
          hint={t('2–40 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới (vd: KHUYEN-HOC).')}
          error={errors.code ? t(errors.code) : undefined}
        >
          <Input
            id="fund-code"
            value={values.code}
            hasError={Boolean(errors.code)}
            aria-describedby={errors.code ? 'fund-code-error' : undefined}
            placeholder={t('VD: KHUYEN-HOC')}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, code: e.target.value.toUpperCase() }));
              if (errors.code) setErrors((prev) => ({ ...prev, code: undefined }));
            }}
            onBlur={() => {
              const check = validateFundForm(values, { isEdit: Boolean(editingFund) });
              setErrors((prev) => ({ ...prev, code: check.errors.code }));
            }}
          />
        </FormField>

        <FormField
          label={t('Tên quỹ')}
          htmlFor="fund-name"
          errorId="fund-name-error"
          required
          error={errors.name ? t(errors.name) : undefined}
        >
          <Input
            id="fund-name"
            value={values.name}
            hasError={Boolean(errors.name)}
            aria-describedby={errors.name ? 'fund-name-error' : undefined}
            placeholder={t('VD: Quỹ Khuyến học')}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, name: e.target.value }));
              if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
            }}
          />
        </FormField>

        <FormField
          label={t('Mục đích quỹ')}
          htmlFor="fund-purpose"
          errorId="fund-purpose-error"
          required
          error={errors.purpose ? t(errors.purpose) : undefined}
        >
          <textarea
            id="fund-purpose"
            className={`ui-input${errors.purpose ? ' has-error' : ''}`}
            rows={3}
            value={values.purpose}
            aria-invalid={Boolean(errors.purpose)}
            aria-describedby={errors.purpose ? 'fund-purpose-error' : undefined}
            placeholder={t('Mô tả mục đích sử dụng quỹ để mọi thành viên nắm rõ...')}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, purpose: e.target.value }));
              if (errors.purpose) setErrors((prev) => ({ ...prev, purpose: undefined }));
            }}
          />
        </FormField>

        {editingFund ? (
          <div className="fd-dlg-note">
            <span>{t('Phạm vi áp dụng:')}</span>{' '}
            <strong>
              {editingFund.scope === 'CLAN'
                ? t('Toàn họ')
                : (editingFund.branchName ?? t('Theo chi'))}
            </strong>
          </div>
        ) : (
          <>
            <FormField label={t('Phạm vi quỹ')} htmlFor="fund-scope" required>
              <select
                id="fund-scope"
                className="select-input"
                value={clanHead ? values.scope : 'BRANCH'}
                disabled={!clanHead}
                onChange={(e) => {
                  const nextScope = e.target.value as FundScope;
                  setValues((prev) => ({
                    ...prev,
                    scope: nextScope,
                    branchId:
                      nextScope === 'BRANCH'
                        ? prev.branchId || manageableBranches[0]?.id || ''
                        : '',
                  }));
                  if (errors.branchId) {
                    setErrors((prev) => ({ ...prev, branchId: undefined }));
                  }
                }}
              >
                {clanHead && <option value="CLAN">{t('Toàn họ')}</option>}
                <option value="BRANCH">{t('Theo chi')}</option>
              </select>
            </FormField>

            {(values.scope === 'BRANCH' || !clanHead) && (
              <FormField
                label={t('Chi phái')}
                htmlFor="fund-branch"
                errorId="fund-branch-error"
                required
                error={errors.branchId ? t(errors.branchId) : undefined}
              >
                <select
                  id="fund-branch"
                  className={`select-input${errors.branchId ? ' has-error' : ''}`}
                  value={values.branchId}
                  aria-invalid={Boolean(errors.branchId)}
                  aria-describedby={errors.branchId ? 'fund-branch-error' : undefined}
                  onChange={(e) => {
                    setValues((prev) => ({ ...prev, branchId: e.target.value }));
                    if (errors.branchId) {
                      setErrors((prev) => ({ ...prev, branchId: undefined }));
                    }
                  }}
                >
                  <option value="">{t('Chọn chi phái')}</option>
                  {manageableBranches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
          </>
        )}
      </form>
    </Dialog>
  );
}
