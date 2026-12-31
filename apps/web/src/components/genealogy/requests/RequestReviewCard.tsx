import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Check, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../../lib/i18n';
import { getManagedBranchIds, isClanHead, useMe } from '../../../lib/me';
import {
  updateRequestsApi,
  type ProfileUpdateRequestView,
} from '../../../lib/update-requests-api';
import { Button, Dialog, FormField, useToast } from '../../ui';
import type { RequestListTab } from './RequestList';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from './request-model';
import { invalidateRequestQueries } from './use-request-lookups';
import './requests.css';

export interface RequestReviewCardProps {
  request: ProfileUpdateRequestView;
  tab: RequestListTab;
  onReload: () => void;
}

export function RequestReviewCard({ request, tab, onReload }: RequestReviewCardProps) {
  const { user } = useMe();
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);
  const [rejectDialogOpen, setRejectDialogOpen] = useState(false);
  const [withdrawDialogOpen, setWithdrawDialogOpen] = useState(false);

  const noteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setNote('');
    setNoteError(null);
    setServerError(null);
    setRejectDialogOpen(false);
    setWithdrawDialogOpen(false);
  }, [request.id]);

  const clanHead = isClanHead(user);
  const managedBranchIds = getManagedBranchIds(user);
  const canApprove = clanHead || managedBranchIds.length > 0;
  const isSelfRequest = Boolean(user && request.requesterId === user.id);

  const canEscalate = Boolean(
    request.status === 'PENDING' &&
      !clanHead &&
      canApprove &&
      tab === 'inbox' &&
      !isSelfRequest &&
      request.branchId &&
      managedBranchIds.includes(request.branchId) &&
      !request.routing?.escalated,
  );

  const approveMutation = useMutation({
    mutationFn: (reason: string) => updateRequestsApi.approveRequest(request.id, reason),
    onSuccess: () => {
      toast.show('success', t('Đã duyệt và cập nhật cây gia phả.'));
      setNote('');
      setNoteError(null);
      setServerError(null);
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      const parsed = extractRequestError(err);
      setServerError(parsed);
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (reason: string) => updateRequestsApi.rejectRequest(request.id, reason),
    onSuccess: () => {
      toast.show('info', t('Đã từ chối đề nghị.'));
      setRejectDialogOpen(false);
      setNote('');
      setNoteError(null);
      setServerError(null);
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      setRejectDialogOpen(false);
      setServerError(extractRequestError(err));
    },
  });

  const askMoreMutation = useMutation({
    mutationFn: (content: string) => updateRequestsApi.addMessage(request.id, content, true),
    onSuccess: () => {
      toast.show('info', t('Đã gửi yêu cầu bổ sung thông tin.'));
      setNote('');
      setNoteError(null);
      setServerError(null);
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      setServerError(extractRequestError(err));
    },
  });

  const escalateMutation = useMutation({
    mutationFn: (reason: string) => updateRequestsApi.escalateRequest(request.id, reason),
    onSuccess: () => {
      toast.show('info', t('Đã chuyển đề nghị lên Trưởng họ.'));
      setNote('');
      setNoteError(null);
      setServerError(null);
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      setServerError(extractRequestError(err));
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => updateRequestsApi.cancelRequest(request.id),
    onSuccess: () => {
      toast.show('info', t('Đã rút đề nghị.'));
      setWithdrawDialogOpen(false);
      setServerError(null);
      invalidateRequestQueries(queryClient, request.id);
    },
    onError: (err) => {
      setWithdrawDialogOpen(false);
      setServerError(extractRequestError(err));
    },
  });

  if (request.status !== 'PENDING') {
    return null;
  }

  const showReviewerActions = canApprove && tab === 'inbox';
  const isBusy =
    approveMutation.isPending ||
    rejectMutation.isPending ||
    askMoreMutation.isPending ||
    escalateMutation.isPending;

  function requireNote(errorKey: string): string | null {
    const trimmed = note.trim();
    if (!trimmed) {
      setNoteError(errorKey);
      noteRef.current?.focus();
      return null;
    }
    setNoteError(null);
    return trimmed;
  }

  if (!showReviewerActions && !isSelfRequest) {
    return null;
  }

  return (
    <>
      <hr className="rq-review-divider" />
      <div className="rq-review-block">
        {serverError && (
          <div role="alert" className="alert alert-error stack-sm">
            <span>{formatRequestErrorDisplay(serverError, t)}</span>
            <div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  setServerError(null);
                  onReload();
                }}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>{t('Tải lại đề nghị')}</span>
              </Button>
            </div>
          </div>
        )}

        {showReviewerActions &&
          (isSelfRequest ? (
            <p role="status" className="rq-self-note">
              {t('Đề nghị do bạn gửi phải để người khác duyệt.')}
            </p>
          ) : (
            <>
              <FormField
                label={t('Ghi chú')}
                htmlFor="rq-review-note"
                errorId="rq-review-note-error"
                error={noteError ? t(noteError) : undefined}
              >
                <textarea
                  ref={noteRef}
                  id="rq-review-note"
                  className={`textarea-input${noteError ? ' has-error' : ''}`}
                  maxLength={1000}
                  value={note}
                  disabled={isBusy}
                  aria-invalid={Boolean(noteError)}
                  aria-describedby={noteError ? 'rq-review-note-error' : undefined}
                  placeholder={t('Nhập ghi chú, điều cần hỏi thêm hoặc lý do từ chối')}
                  onChange={(e) => {
                    setNote(e.target.value);
                    if (noteError) setNoteError(null);
                  }}
                />
              </FormField>

              <Button
                type="button"
                variant="primary"
                size="lg"
                fullWidth
                disabled={isBusy}
                isLoading={approveMutation.isPending}
                onClick={() => {
                  setNoteError(null);
                  setServerError(null);
                  approveMutation.mutate(note.trim());
                }}
              >
                <Check size={18} aria-hidden="true" />
                <span>{t('Duyệt và cập nhật cây')}</span>
              </Button>

              <div className="rq-review-secondary-row">
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={isBusy}
                  isLoading={askMoreMutation.isPending}
                  onClick={() => {
                    const content = requireNote('Vui lòng nhập điều cần hỏi thêm.');
                    if (!content) return;
                    setServerError(null);
                    askMoreMutation.mutate(content);
                  }}
                >
                  {t('Hỏi thêm')}
                </Button>

                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  className="rq-btn-danger-outline"
                  disabled={isBusy}
                  isLoading={rejectMutation.isPending}
                  onClick={() => {
                    const reason = requireNote('Vui lòng nhập lý do từ chối.');
                    if (!reason) return;
                    setServerError(null);
                    setRejectDialogOpen(true);
                  }}
                >
                  {t('Từ chối')}
                </Button>
              </div>

              {canEscalate && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="rq-escalate-btn"
                  disabled={isBusy}
                  isLoading={escalateMutation.isPending}
                  onClick={() => {
                    const reason = requireNote('Vui lòng nhập lý do chuyển lên Trưởng họ.');
                    if (!reason) return;
                    setServerError(null);
                    escalateMutation.mutate(reason);
                  }}
                >
                  <ArrowUp size={16} aria-hidden="true" />
                  <span>{t('Chuyển lên Trưởng họ')}</span>
                </Button>
              )}
            </>
          ))}

        {isSelfRequest && (
          <Button
            type="button"
            variant="secondary"
            size="lg"
            fullWidth
            className="rq-btn-danger-outline"
            disabled={cancelMutation.isPending}
            onClick={() => setWithdrawDialogOpen(true)}
          >
            {t('Rút đề nghị')}
          </Button>
        )}
      </div>

      <Dialog
        isOpen={rejectDialogOpen}
        onClose={() => {
          if (!rejectMutation.isPending) setRejectDialogOpen(false);
        }}
        title={t('Từ chối đề nghị này?')}
        mobile="card"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={rejectMutation.isPending}
              onClick={() => setRejectDialogOpen(false)}
            >
              {t('Hủy')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={rejectMutation.isPending}
              onClick={() => rejectMutation.mutate(note.trim())}
            >
              {t('Từ chối')}
            </Button>
          </>
        }
      >
        <p className="rq-after-send-text">{t('Lý do từ chối sẽ được gửi tới người đề nghị.')}</p>
        <p className="rq-dialog-quote">{note.trim()}</p>
      </Dialog>

      <Dialog
        isOpen={withdrawDialogOpen}
        onClose={() => {
          if (!cancelMutation.isPending) setWithdrawDialogOpen(false);
        }}
        title={t('Rút đề nghị này?')}
        mobile="card"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={cancelMutation.isPending}
              onClick={() => setWithdrawDialogOpen(false)}
            >
              {t('Giữ lại')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
            >
              {t('Rút đề nghị')}
            </Button>
          </>
        }
      >
        <p className="rq-after-send-text">
          {t('Đề nghị sẽ chuyển sang trạng thái đã hủy và không còn chờ duyệt.')}
        </p>
      </Dialog>
    </>
  );
}
