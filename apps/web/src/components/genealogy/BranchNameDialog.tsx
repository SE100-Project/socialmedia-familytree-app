import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../lib/api';
import { genealogyApi, type BranchView } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { Button, Dialog, FormField, Input, useToast } from '../ui';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from './requests/request-model';

export interface BranchNameDialogProps {
  isOpen: boolean;
  branch: BranchView | null;
  onClose: () => void;
}

export function BranchNameDialog({ isOpen, branch, onClose }: BranchNameDialogProps) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | undefined>();
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isEdit = Boolean(branch);

  useEffect(() => {
    if (isOpen) {
      setName(branch?.name ?? '');
      setNameError(undefined);
      setServerError(null);
    }
  }, [isOpen, branch]);

  const saveMutation = useMutation({
    mutationFn: (trimmedName: string) =>
      branch
        ? genealogyApi.updateBranch(branch.id, { name: trimmedName })
        : genealogyApi.createBranch(trimmedName),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
      ]);
      toast.show('success', isEdit ? t('Đã đổi tên chi.') : t('Đã tạo chi mới.'));
      onClose();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        setNameError(err.message);
        setServerError(null);
        inputRef.current?.focus();
        return;
      }
      setServerError(extractRequestError(err));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setServerError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Vui lòng nhập tên chi.');
      inputRef.current?.focus();
      return;
    }
    if (trimmed.length > 100) {
      setNameError('Tên chi không được vượt quá 100 ký tự.');
      inputRef.current?.focus();
      return;
    }
    setNameError(undefined);
    saveMutation.mutate(trimmed);
  }

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => {
        if (!saveMutation.isPending) onClose();
      }}
      title={isEdit ? t('Đổi tên chi') : t('Tạo chi mới')}
      size="md"
      initialFocusRef={inputRef}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={saveMutation.isPending}
            onClick={onClose}
          >
            {t('Hủy')}
          </Button>
          <Button
            type="submit"
            form="branch-name-dialog-form"
            variant="primary"
            isLoading={saveMutation.isPending}
          >
            {isEdit ? t('Lưu thay đổi') : t('Tạo chi')}
          </Button>
        </>
      }
    >
      <form id="branch-name-dialog-form" onSubmit={handleSubmit} noValidate className="stack-md">
        <FormField
          label={t('Tên chi')}
          htmlFor="branch-name-input"
          errorId="branch-name-input-error"
          required
          error={nameError ? translateServerMessage(t, nameError) : undefined}
        >
          <Input
            ref={inputRef}
            id="branch-name-input"
            maxLength={100}
            placeholder={t('Ví dụ: Chi Ba')}
            value={name}
            hasError={Boolean(nameError)}
            aria-invalid={Boolean(nameError)}
            aria-describedby={nameError ? 'branch-name-input-error' : undefined}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError) setNameError(undefined);
            }}
          />
        </FormField>

        {serverError && (
          <div role="alert" className="alert alert-error">
            {formatRequestErrorDisplay(serverError, t)}
          </div>
        )}
      </form>
    </Dialog>
  );
}
