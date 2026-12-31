import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import type { RequestStatus } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { formatDateDMY } from '../../lib/i18n/relative-time';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { invitations, type Invitation } from '../../lib/invitations';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { Avatar, Button, Dialog, Spinner, StatusBadge, useToast } from '../ui';

const STATUS_META: Record<
  RequestStatus,
  { label: string; tone: 'accent' | 'success' | 'danger' | 'muted' }
> = {
  PENDING: { label: 'Đang chờ', tone: 'accent' },
  APPROVED: { label: 'Đã nhận', tone: 'success' },
  REJECTED: { label: 'Đã từ chối', tone: 'danger' },
  CANCELLED: { label: 'Đã thu hồi', tone: 'muted' },
};

export function SentInvitations({ userId }: { userId: string }) {
  const t = useT();
  const { user } = useMe();
  const toast = useToast();
  const [target, setTarget] = useState<Invitation | null>(null);
  const clanHead = isClanHead(user);
  const managed = getManagedBranchIds(user);

  const sent = useInfiniteQuery({
    queryKey: ['invitations', 'sent', userId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => invitations.sent(pageParam),
    getNextPageParam: (page) => page.nextCursor,
    gcTime: 0,
    retry: false,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => invitations.respond(id, 'cancel'),
    onSuccess: ({ message }) => {
      toast.show('success', translateServerMessage(t, message));
      setTarget(null);
    },
    onSettled: () => void sent.refetch(),
  });

  function canCancel({ status, targetProfile }: Invitation): boolean {
    if (status !== 'PENDING') return false;
    if (!targetProfile) return clanHead;
    const clanId = targetProfile.clanId ?? targetProfile.clan?.id;
    if (clanId && user?.clanId && clanId !== user.clanId) return false;
    if (clanHead) return true;
    const branchId = targetProfile.branchId ?? targetProfile.branch?.id;
    return Boolean(branchId && managed.includes(branchId));
  }

  const items = sent.data?.pages.flatMap((page) => page.items ?? []) ?? [];
  const nameOf = (invitation: Invitation) =>
    invitation.targetProfile?.fullName ?? t('Hồ sơ không còn tồn tại');

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="invite-sent-title">
      <h2 id="invite-sent-title" className="rq-card-title rq-card-title--aside">
        {t('Lời mời đã gửi')}
      </h2>
      {sent.isPending && <Spinner />}
      {sent.isError && (
        <div role="alert" className="jr-load-error">
          <p className="alert alert-error">{translateServerMessage(t, sent.error.message)}</p>
          <Button type="button" size="sm" variant="secondary" onClick={() => void sent.refetch()}>
            {t('Thử lại')}
          </Button>
        </div>
      )}
      {sent.data && items.length === 0 && <p className="jr-empty">{t('Chưa có lời mời nào')}</p>}
      {items.length > 0 && (
        <ul className="jr-sent">
          {items.map((invitation) => (
            <li key={invitation.id} className="jr-sent-row">
              <Avatar name={nameOf(invitation)} size={40} decorative />
              <span className="jr-sent-copy">
                <span className="jr-sent-name">{nameOf(invitation)}</span>
                <span className="jr-sent-sub">
                  {[
                    invitation.target?.accountCode,
                    t('gửi {date}', { date: formatDateDMY(invitation.createdAt) }),
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
              </span>
              <span className="jr-sent-end">
                <StatusBadge status={invitation.status} {...STATUS_META[invitation.status]} />
                {canCancel(invitation) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={t('Thu hồi lời mời {name}', { name: nameOf(invitation) })}
                    onClick={() => {
                      cancel.reset();
                      setTarget(invitation);
                    }}
                  >
                    {t('Thu hồi')}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {sent.hasNextPage && (
        <div className="rq-load-more">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            isLoading={sent.isFetchingNextPage}
            onClick={() => void sent.fetchNextPage()}
          >
            {t('Xem thêm')}
          </Button>
        </div>
      )}

      {target && (
        <Dialog
          isOpen
          onClose={() => setTarget(null)}
          title={t('Thu hồi lời mời')}
          mobile="card"
          footer={
            <>
              <Button
                type="button"
                variant="secondary"
                disabled={cancel.isPending}
                onClick={() => setTarget(null)}
              >
                {t('Quay lại')}
              </Button>
              <Button
                type="button"
                variant="danger"
                isLoading={cancel.isPending}
                onClick={() => cancel.mutate(target.id)}
              >
                {t('Thu hồi')}
              </Button>
            </>
          }
        >
          <p className="jr-text">
            {t('Thu hồi lời mời gắn với hồ sơ {name}?', { name: nameOf(target) })}
          </p>
          {cancel.isError && (
            <p role="alert" className="alert alert-error">
              {translateServerMessage(t, cancel.error.message)}
            </p>
          )}
        </Dialog>
      )}
    </section>
  );
}
