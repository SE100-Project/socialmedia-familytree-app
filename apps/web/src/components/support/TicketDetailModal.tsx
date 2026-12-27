import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Copy,
  History,
  MessageSquarePlus,
  Play,
  ShieldAlert,
  UserCog,
  XCircle,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_ENTRY_ACTION_LABELS,
  SUPPORT_QUERY_KEYS,
  SUPPORT_STATUS_LABELS,
  supportApi,
  validateTicketNote,
  type SupportTicketStatus,
  type SupportTicketView,
  type TicketAction,
} from '../../lib/support-api';
import { Button, FormField, Modal, useToast } from '../ui';
import { ProfileCorrectionForm } from './ProfileCorrectionForm';

type NoteAction = Extract<TicketAction, 'reject' | 'needs-further' | 'supplement' | 'resolve'>;

const STATUS_BADGE_CLASS: Record<SupportTicketStatus, string> = {
  PENDING: 'badge-accent',
  CONFIRMED: 'badge-info',
  IN_PROGRESS: 'badge-brand',
  NEEDS_FURTHER: 'badge-accent',
  RESOLVED: 'badge-success',
  REJECTED: 'badge-muted',
  CANCELLED: 'badge-muted',
};

const NOTE_ACTION_CONFIG: Record<
  NoteAction,
  { title: string; label: string; placeholder: string; submitLabel: string; danger?: boolean }
> = {
  reject: {
    title: 'Từ chối phiếu hỗ trợ',
    label: 'Lý do từ chối',
    placeholder: 'Nhập rõ lý do từ chối phiếu...',
    submitLabel: 'Xác nhận từ chối',
    danger: true,
  },
  'needs-further': {
    title: 'Yêu cầu bổ sung thông tin',
    label: 'Nội dung cần người gửi bổ sung',
    placeholder: 'VD: Vui lòng cung cấp ảnh bia mộ hoặc xác nhận ngày mất...',
    submitLabel: 'Gửi yêu cầu bổ sung',
  },
  supplement: {
    title: 'Bổ sung thông tin cho phiếu',
    label: 'Nội dung bổ sung',
    placeholder: 'Nhập thông tin, căn cứ bổ sung cho Kỹ thuật viên...',
    submitLabel: 'Gửi bổ sung',
  },
  resolve: {
    title: 'Hoàn tất xử lý phiếu',
    label: 'Kết quả xử lý',
    placeholder: 'Tóm tắt kết quả đã kiểm tra / chỉnh sửa...',
    submitLabel: 'Xác nhận hoàn tất',
  },
};

function formatDateTimeVi(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

interface TicketDetailModalProps {
  ticketId: string | null;
  onClose: () => void;
}

export function TicketDetailModal({ ticketId, onClose }: TicketDetailModalProps) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const [mode, setMode] = useState<'view' | 'note' | 'correct' | 'cancel'>('view');
  const [activeNoteAction, setActiveNoteAction] = useState<NoteAction>('resolve');
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [actionError, setActionError] = useState('');
  const [isConflict, setIsConflict] = useState(false);
  const [correctingPending, setCorrectingPending] = useState(false);

  useEffect(() => {
    setMode('view');
    setNote('');
    setNoteError('');
    setActionError('');
    setIsConflict(false);
    setCorrectingPending(false);
  }, [ticketId]);

  const detailQuery = useQuery({
    queryKey: SUPPORT_QUERY_KEYS.detail(ticketId ?? ''),
    enabled: Boolean(ticketId),
    queryFn: () => supportApi.get(ticketId!),
  });

  const ticket: SupportTicketView | undefined = detailQuery.data;
  const isTicketUnavailable = Boolean(
    detailQuery.isError &&
      detailQuery.error instanceof ApiError &&
      (detailQuery.error.status === 403 || detailQuery.error.status === 404),
  );

  useEffect(() => {
    if (mode === 'correct' && ticket && !ticket.correctableProfile) {
      toast.show('info', 'Hồ sơ này hiện không còn đủ điều kiện chỉnh sửa theo phiếu.');
      setMode('view');
    }
  }, [mode, ticket, toast]);

  async function copyTargetProfileId(profileId: string) {
    try {
      await navigator.clipboard.writeText(profileId);
      toast.show('success', 'Đã sao chép mã hồ sơ.');
    } catch {
      toast.show('info', `Mã hồ sơ: ${profileId}`);
    }
  }

  const refreshTicket = () => {
    void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.all });
    setActionError('');
    setIsConflict(false);
    setMode('view');
  };

  const simpleMutation = useMutation({
    mutationFn: async (action: 'confirm' | 'cancel' | 'accept') => {
      if (!ticketId) throw new Error('NO_ID');
      if (action === 'confirm') return supportApi.confirm(ticketId);
      if (action === 'cancel') return supportApi.cancel(ticketId);
      return supportApi.accept(ticketId);
    },
    onSuccess: (updated, action) => {
      const msg =
        action === 'confirm'
          ? 'Đã xác nhận nhu cầu can thiệp và chuyển tới Kỹ thuật viên.'
          : action === 'cancel'
            ? 'Đã hủy phiếu hỗ trợ.'
            : 'Đã tiếp nhận xử lý phiếu hỗ trợ.';
      toast.show('success', msg);
      queryClient.setQueryData(SUPPORT_QUERY_KEYS.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.lists() });
      setActionError('');
      setIsConflict(false);
      setMode('view');
    },
    onError: (err) => {
      setActionError(err instanceof ApiError ? err.message : 'Không thể thực hiện thao tác.');
      setIsConflict(
        err instanceof ApiError && (err.status === 409 || err.status === 403 || err.status === 404),
      );
    },
  });

  const noteMutation = useMutation({
    mutationFn: async () => {
      if (!ticketId) throw new Error('NO_ID');
      const errMsg = validateTicketNote(note);
      if (errMsg) {
        setNoteError(errMsg);
        window.setTimeout(() => document.getElementById('ticket-note-input')?.focus(), 0);
        throw new Error('VALIDATION_FAILED');
      }
      const trimmed = note.trim();
      if (activeNoteAction === 'reject') return supportApi.reject(ticketId, trimmed);
      if (activeNoteAction === 'needs-further') return supportApi.needsFurther(ticketId, trimmed);
      if (activeNoteAction === 'supplement') return supportApi.supplement(ticketId, trimmed);
      return supportApi.resolve(ticketId, trimmed);
    },
    onSuccess: (updated) => {
      toast.show('success', 'Đã cập nhật trạng thái phiếu hỗ trợ.');
      queryClient.setQueryData(SUPPORT_QUERY_KEYS.detail(updated.id), updated);
      void queryClient.invalidateQueries({ queryKey: SUPPORT_QUERY_KEYS.lists() });
      setNote('');
      setNoteError('');
      setActionError('');
      setIsConflict(false);
      setMode('view');
    },
    onError: (err) => {
      if (err instanceof Error && err.message === 'VALIDATION_FAILED') return;
      setActionError(err instanceof ApiError ? err.message : 'Không thể cập nhật phiếu hỗ trợ.');
      setIsConflict(
        err instanceof ApiError && (err.status === 409 || err.status === 403 || err.status === 404),
      );
    },
  });

  const busy = simpleMutation.isPending || noteMutation.isPending || correctingPending;

  function openNoteMode(action: NoteAction) {
    setActiveNoteAction(action);
    setNote('');
    setNoteError('');
    setActionError('');
    setIsConflict(false);
    setMode('note');
    window.setTimeout(() => document.getElementById('ticket-note-input')?.focus(), 0);
  }

  function handleNoteSubmit(event: FormEvent) {
    event.preventDefault();
    setNoteError('');
    setActionError('');
    if (!noteMutation.isPending) noteMutation.mutate();
  }

  const actions = isTicketUnavailable ? [] : (ticket?.availableActions ?? []);
  const isTakeover = Boolean(ticket && ticket.status === 'IN_PROGRESS' && actions.includes('accept'));
  const isClosed = Boolean(
    ticket &&
      (ticket.status === 'RESOLVED' ||
        ticket.status === 'REJECTED' ||
        ticket.status === 'CANCELLED'),
  );

  const noteCfg = NOTE_ACTION_CONFIG[activeNoteAction];

  return (
    <Modal
      isOpen={Boolean(ticketId)}
      onClose={() => !busy && onClose()}
      title={
        mode === 'note'
          ? noteCfg.title
          : mode === 'correct'
            ? 'Sửa hồ sơ Đã mất theo phiếu'
            : mode === 'cancel'
              ? 'Xác nhận hủy phiếu hỗ trợ'
              : 'Chi tiết phiếu hỗ trợ'
      }
      footer={
        mode === 'correct' ? undefined : mode === 'note' ? (
          <div className="funds-modal-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('view')}>
              Quay lại
            </Button>
            <Button
              variant={noteCfg.danger ? 'danger' : 'primary'}
              type="submit"
              form="ticket-note-form"
              isLoading={noteMutation.isPending}
            >
              {noteCfg.submitLabel}
            </Button>
          </div>
        ) : mode === 'cancel' ? (
          <div className="funds-modal-footer">
            <Button variant="secondary" disabled={busy} onClick={() => setMode('view')}>
              Quay lại
            </Button>
            <Button
              variant="danger"
              isLoading={simpleMutation.isPending && simpleMutation.variables === 'cancel'}
              onClick={() => simpleMutation.mutate('cancel')}
            >
              Xác nhận hủy phiếu
            </Button>
          </div>
        ) : (
          <div className="support-modal-footer">
            {(actions.includes('cancel') || actions.includes('reject')) && (
              <div className="support-modal-footer-danger">
                {actions.includes('cancel') && (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => setMode('cancel')}
                  >
                    <XCircle size={14} aria-hidden="true" />
                    <span>Hủy phiếu</span>
                  </Button>
                )}
                {actions.includes('reject') && (
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => openNoteMode('reject')}
                  >
                    <XCircle size={14} aria-hidden="true" />
                    <span>Từ chối</span>
                  </Button>
                )}
              </div>
            )}
            <div className="support-modal-footer-main">
              {actions.includes('needs-further') && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => openNoteMode('needs-further')}
                >
                  <MessageSquarePlus size={14} aria-hidden="true" />
                  <span>Yêu cầu bổ sung</span>
                </Button>
              )}
              {actions.includes('supplement') && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => openNoteMode('supplement')}
                >
                  <MessageSquarePlus size={14} aria-hidden="true" />
                  <span>Bổ sung thông tin</span>
                </Button>
              )}
              {actions.includes('profile-correction') && ticket?.correctableProfile && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => setMode('correct')}
                >
                  <UserCog size={14} aria-hidden="true" />
                  <span>Sửa hồ sơ Đã mất</span>
                </Button>
              )}
              {actions.includes('confirm') && (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={simpleMutation.isPending && simpleMutation.variables === 'confirm'}
                  disabled={busy}
                  onClick={() => simpleMutation.mutate('confirm')}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Xác nhận nhu cầu</span>
                </Button>
              )}
              {actions.includes('accept') && (
                <Button
                  variant="primary"
                  size="sm"
                  isLoading={simpleMutation.isPending && simpleMutation.variables === 'accept'}
                  disabled={busy}
                  onClick={() => simpleMutation.mutate('accept')}
                >
                  <Play size={14} aria-hidden="true" />
                  <span>{isTakeover ? 'Tiếp quản xử lý' : 'Tiếp nhận xử lý'}</span>
                </Button>
              )}
              {actions.includes('resolve') && (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => openNoteMode('resolve')}
                >
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Hoàn tất xử lý</span>
                </Button>
              )}
              <Button variant="secondary" size="sm" disabled={busy} onClick={onClose}>
                Đóng
              </Button>
            </div>
          </div>
        )
      }
    >
      {detailQuery.isLoading ? (
        <div
          className="fund-skeleton-card"
          aria-busy="true"
          aria-label="Đang tải thông tin phiếu"
        >
          <span className="fund-skeleton-bar fund-skeleton-bar--short" aria-hidden="true" />
          <span className="fund-skeleton-bar fund-skeleton-bar--title" aria-hidden="true" />
          <span className="fund-skeleton-bar fund-skeleton-bar--long" aria-hidden="true" />
        </div>
      ) : !ticket || isTicketUnavailable ? (
        (() => {
          const isForbidden =
            detailQuery.error instanceof ApiError && detailQuery.error.status === 403;
          const isNotFound =
            detailQuery.error instanceof ApiError && detailQuery.error.status === 404;
          return (
            <div className="funds-state-box">
              <p className="funds-state-title">
                {isNotFound
                  ? 'Không tìm thấy phiếu hỗ trợ'
                  : isForbidden
                    ? 'Không có quyền xem phiếu hỗ trợ'
                    : 'Không thể tải thông tin phiếu hỗ trợ'}
              </p>
              <p className="muted-text">
                {detailQuery.error instanceof Error
                  ? detailQuery.error.message
                  : 'Phiếu không tồn tại hoặc nằm ngoài phạm vi bạn được xem.'}
              </p>
              {!isNotFound && !isForbidden && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void detailQuery.refetch()}
                >
                  Thử lại
                </Button>
              )}
            </div>
          );
        })()
      ) : (
        <>
          {detailQuery.isError && (
            <div className="funds-warning-box" role="status" style={{ marginBottom: 12 }}>
              <span>
                Không thể làm mới thông tin phiếu lúc này. Dữ liệu đang hiển thị là bản đã tải trước
                đó.
              </span>
              <div className="funds-error-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void detailQuery.refetch()}
                >
                  Thử lại
                </Button>
              </div>
            </div>
          )}
          {mode === 'correct' && ticket.correctableProfile ? (
        <ProfileCorrectionForm
          ticketId={ticket.id}
          profile={ticket.correctableProfile}
          onPendingChange={setCorrectingPending}
          onSuccess={(updated) => {
            queryClient.setQueryData(SUPPORT_QUERY_KEYS.detail(updated.id), updated);
            setMode('view');
          }}
          onConflict={refreshTicket}
          onCancel={() => setMode('view')}
        />
      ) : mode === 'note' ? (
        <form id="ticket-note-form" onSubmit={handleNoteSubmit} noValidate className="stack-md">
          {actionError && (
            <div className="alert alert-error" role="alert">
              <span>{actionError}</span>
              {isConflict && (
                <div className="funds-error-actions">
                  <Button type="button" variant="secondary" size="sm" onClick={refreshTicket}>
                    Tải lại phiếu
                  </Button>
                </div>
              )}
            </div>
          )}

          <FormField
            label={noteCfg.label}
            htmlFor="ticket-note-input"
            errorId="ticket-note-error"
            required
            error={noteError}
          >
            <textarea
              id="ticket-note-input"
              className={`ui-input${noteError ? ' has-error' : ''}`}
              rows={4}
              maxLength={2000}
              value={note}
              aria-invalid={Boolean(noteError)}
              aria-describedby={noteError ? 'ticket-note-error' : undefined}
              placeholder={noteCfg.placeholder}
              onChange={(e) => {
                setNote(e.target.value);
                if (noteError) setNoteError('');
              }}
            />
            <span className="funds-char-count" aria-hidden="true">
              {note.length}/2000
            </span>
          </FormField>
        </form>
      ) : mode === 'cancel' ? (
        <div className="stack-md">
          {actionError && (
            <div className="alert alert-error" role="alert">
              <span>{actionError}</span>
              {isConflict && (
                <div className="funds-error-actions">
                  <Button variant="secondary" size="sm" onClick={refreshTicket}>
                    Tải lại phiếu
                  </Button>
                </div>
              )}
            </div>
          )}
          <p className="muted-text">
            Bạn có chắc chắn muốn hủy phiếu <strong>{ticket.title}</strong>? Sau khi hủy, phiếu sẽ
            chuyển sang trạng thái đã kết thúc và không thể mở lại.
          </p>
        </div>
      ) : (
        <div className="stack-md">
          {actionError && (
            <div className="alert alert-error" role="alert">
              <span>{actionError}</span>
              {isConflict && (
                <div className="funds-error-actions">
                  <Button variant="secondary" size="sm" onClick={refreshTicket}>
                    Tải lại phiếu
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="tx-detail-summary">
            <div className="fund-card-badges">
              <span className={`badge ${STATUS_BADGE_CLASS[ticket.status]}`}>
                {SUPPORT_STATUS_LABELS[ticket.status]}
              </span>
              <span className="badge badge-muted">{SUPPORT_CATEGORY_LABELS[ticket.category]}</span>
            </div>
            <h3 className="contrib-card-title" style={{ marginTop: 4 }}>
              {ticket.title}
            </h3>
            <p className="tx-detail-desc">{ticket.description}</p>
            <dl className="tx-detail-meta">
              <div>
                <dt>Người gửi</dt>
                <dd>{ticket.requesterName}</dd>
              </div>
              {(ticket.targetProfileName || ticket.targetProfileId) && (
                <div>
                  <dt>Hồ sơ liên quan</dt>
                  <dd className="stack-xs">
                    {ticket.targetProfileName && <span>{ticket.targetProfileName}</span>}
                    {ticket.targetProfileId && (
                      <span className="row-wrap" style={{ gap: 6, alignItems: 'center' }}>
                        <span className="tx-code">{ticket.targetProfileId}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label="Sao chép mã hồ sơ liên quan"
                          onClick={() => void copyTargetProfileId(ticket.targetProfileId!)}
                        >
                          <Copy size={13} aria-hidden="true" />
                          <span>Sao chép</span>
                        </Button>
                      </span>
                    )}
                  </dd>
                </div>
              )}
              <div>
                <dt>Lý do cần hỗ trợ</dt>
                <dd>{ticket.reason}</dd>
              </div>
              <div>
                <dt>Cập nhật lần cuối</dt>
                <dd>{formatDateTimeVi(ticket.updatedAt)}</dd>
              </div>
            </dl>
          </div>

          {isTakeover && (
            <div className="funds-warning-box" role="note">
              <ShieldAlert size={16} aria-hidden="true" />
              <span>
                Người xử lý trước không còn là Kỹ thuật viên hoạt động của dòng họ này. Bạn có thể
                tiếp quản để tiếp tục xử lý phiếu.
              </span>
            </div>
          )}

          {!isClosed && actions.length === 0 && (
            <div className="funds-readonly-note" role="note">
              {ticket.status === 'PENDING'
                ? 'Phiếu đang chờ người có thẩm quyền xác nhận. Người gửi không thể tự xác nhận phiếu của mình.'
                : ticket.status === 'CONFIRMED'
                  ? 'Phiếu đã được xác nhận và đang chờ Kỹ thuật viên khác tiếp nhận xử lý.'
                  : 'Phiếu đang được xử lý bởi người khác trong phạm vi phân quyền.'}
            </div>
          )}

          <section className="stack-sm">
            <h3 className="funds-subsection-title">
              <History size={16} aria-hidden="true" />
              <span>Diễn biến xử lý</span>
            </h3>
            {ticket.entries.length === 0 ? (
              <p className="muted-text">Chưa có diễn biến nào.</p>
            ) : (
              <ol className="tx-history-timeline" aria-label="Diễn biến xử lý phiếu hỗ trợ">
                {ticket.entries.map((entry) => (
                  <li key={entry.id} className="tx-history-step">
                    <div className="tx-history-step-head">
                      <strong>
                        {SUPPORT_ENTRY_ACTION_LABELS[entry.action] ?? 'Cập nhật phiếu'}
                      </strong>
                      <span className="muted-text" style={{ fontSize: '0.78rem' }}>
                        {formatDateTimeVi(entry.createdAt)}
                      </span>
                    </div>
                    {entry.note && <p className="tx-history-desc">{entry.note}</p>}
                    <span className="tx-history-meta">{entry.actorName}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
          )}
        </>
      )}
    </Modal>
  );
}
