import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invitations, type Invitation } from '../lib/invitations';
import { genealogyApi } from '../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { Button, FormField, Input, useToast } from './ui';

const labels = {
  PENDING: 'Chờ phản hồi',
  APPROVED: 'Đã chấp nhận',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
};
export function SendInvitation({ userId }: { userId: string }) {
  const { user } = useMe();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [profile, setProfile] = useState('');
  const clanHead = isClanHead(user);
  const branches = getManagedBranchIds(user);
  const branchId = !clanHead && branches.length === 1 ? branches[0] : undefined;
  const profiles = useInfiniteQuery({
    queryKey: ['profiles', 'invite', userId, branchId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      genealogyApi.listProfiles({
        status: 'ALIVE',
        unlinkedOnly: true,
        branchId,
        cursor: pageParam,
      }),
    getNextPageParam: (p) => p.nextCursor,
  });
  const choices =
    profiles.data?.pages
      .flatMap((page) => page.items)
      .filter(
        (p) =>
          p.status === 'ALIVE' &&
          !p.accountId &&
          p.clanId === user?.clanId &&
          (clanHead || branches.includes(p.branchId ?? '')),
      ) ?? [];
  const sent = useInfiniteQuery({
    queryKey: ['invitations', 'sent', userId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => invitations.sent(pageParam),
    getNextPageParam: (p) => p.nextCursor,
    gcTime: 0,
    retry: false,
  });
  const send = useMutation({
    mutationFn: invitations.send,
    onSuccess: async ({ data }) => {
      toast.show(
        'success',
        'Đã gửi lời mời liên kết với hồ sơ ' + (data.targetProfile?.fullName ?? 'đã chọn') + '.',
      );
      setCode('');
      setProfile('');
      await sent.refetch();
    },
    onError: () => profiles.refetch(),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => invitations.respond(id, 'cancel'),
    onSuccess: ({ message }) => toast.show('success', message),
    onSettled: () => sent.refetch(),
  });
  const canCancel = (i: Invitation) => {
    if (i.status !== 'PENDING') return false;
    if (!i.targetProfile) return clanHead;
    const targetClanId = i.targetProfile.clanId ?? i.targetProfile.clan?.id;
    if (targetClanId && user?.clanId && targetClanId !== user.clanId) return false;
    if (clanHead) return true;
    const targetBranchId = i.targetProfile.branchId ?? i.targetProfile.branch?.id ?? null;
    return !!targetBranchId && branches.includes(targetBranchId);
  };
  const ready = !!code.trim() && choices.some((p) => p.id === profile);
  return (
    <section className="card stack-md">
      <h2 className="card-title">Mời gia nhập dòng họ</h2>
      <form
        className="stack-md"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !send.isPending)
            send.mutate({ targetAccountCode: code, targetProfileId: profile });
        }}
      >
        <FormField
          label="Mã tài khoản người nhận"
          htmlFor="invite-code"
          hint="Nhập mã do người nhận chia sẻ, ví dụ ACC00099."
          required
        >
          <Input
            id="invite-code"
            required
            maxLength={64}
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            onBlur={() => setCode(code.trim())}
          />
        </FormField>
        <FormField label="Hồ sơ người còn sống chưa liên kết" htmlFor="invite-profile" required>
          <select
            className="select-input"
            id="invite-profile"
            value={profile}
            required
            onChange={(e) => setProfile(e.target.value)}
          >
            <option value="">
              {profiles.isPending
                ? 'Đang tải…'
                : choices.length
                  ? 'Chọn hồ sơ'
                  : 'Chưa có hồ sơ phù hợp'}
            </option>
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {[
                  p.fullName,
                  p.birthDate?.slice(0, 4),
                  p.generation != null ? 'Đời ' + p.generation : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            ))}
          </select>
        </FormField>
        {profiles.error && <p role="alert">{profiles.error.message}</p>}
        {send.error && <p role="alert">{send.error.message}</p>}
        <div className="row-wrap">
          <Button type="submit" disabled={!ready} isLoading={send.isPending}>
            Gửi lời mời
          </Button>
          <Button type="button" variant="ghost" onClick={() => void profiles.refetch()}>
            Tải lại hồ sơ
          </Button>
          {profiles.hasNextPage && (
            <Button
              type="button"
              variant="secondary"
              isLoading={profiles.isFetchingNextPage}
              onClick={() => void profiles.fetchNextPage()}
            >
              Thêm hồ sơ
            </Button>
          )}
        </div>
      </form>
      <div className="row-wrap">
        <h3>Lời mời đã gửi</h3>
        <Button
          variant="ghost"
          isLoading={sent.isFetching && !sent.isFetchingNextPage}
          onClick={() => void sent.refetch()}
        >
          Làm mới
        </Button>
      </div>
      {sent.error && <p role="alert">{sent.error.message}</p>}
      {cancel.error && <p role="alert">{cancel.error.message}</p>}
      {sent.data?.pages[0].items.length === 0 && <p>Chưa có lời mời nào.</p>}
      {sent.data?.pages
        .flatMap((page) => page.items)
        .map((i) => (
          <div key={i.id} className="row-wrap">
            <span>
              {i.target?.accountCode} · {i.targetProfile?.fullName ?? 'Hồ sơ không còn tồn tại'} ·{' '}
              {labels[i.status]}
            </span>
            {canCancel(i) && (
              <Button
                variant="secondary"
                disabled={cancel.isPending}
                isLoading={cancel.isPending && cancel.variables === i.id}
                onClick={() => cancel.mutate(i.id)}
              >
                Hủy lời mời
              </Button>
            )}
          </div>
        ))}
      {sent.hasNextPage && (
        <Button
          variant="secondary"
          isLoading={sent.isFetchingNextPage}
          onClick={() => void sent.fetchNextPage()}
        >
          Xem thêm lời mời
        </Button>
      )}
    </section>
  );
}

export function ReceivedInvitations({
  userId,
  onAccepted,
}: {
  userId: string;
  onAccepted: () => Promise<void>;
}) {
  const toast = useToast();
  const client = useQueryClient();
  const inbox = useQuery({
    queryKey: ['invitations', userId],
    queryFn: invitations.received,
    select: (res) => res.items.filter((i) => i.status === 'PENDING'),
    retry: false,
    gcTime: 0,
  });
  const respond = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'decline' }) =>
      invitations.respond(id, decision),
    onSuccess: async (_, input) => {
      if (input.decision === 'accept') {
        toast.show('success', 'Đã gia nhập dòng họ.');
        await client.invalidateQueries({ queryKey: ['profiles'] });
        await onAccepted();
      } else {
        toast.show('success', 'Đã từ chối lời mời.');
        await inbox.refetch();
      }
    },
    onError: () => inbox.refetch(),
  });
  return (
    <section className="stack-sm" aria-label="Lời mời gia nhập">
      <div className="row-wrap">
        <h2 className="card-title">Lời mời gia nhập</h2>
        <Button
          size="sm"
          variant="ghost"
          isLoading={inbox.isFetching}
          onClick={() => void inbox.refetch()}
        >
          Làm mới lời mời
        </Button>
      </div>
      {inbox.error && <p role="alert">{inbox.error.message}</p>}
      {respond.error && (
        <p className="alert alert-error" role="alert">
          {respond.error.message}
        </p>
      )}
      {inbox.isPending && <p role="status">Đang tải lời mời…</p>}
      {inbox.data?.length === 0 && <p>Bạn chưa có lời mời nào đang chờ.</p>}
      {inbox.data?.map((i) => (
        <article key={i.id} className="card stack-sm">
          <p>
            Tài khoản {i.sender.accountCode} mời bạn gia nhập{' '}
            <strong>{i.targetProfile?.clan.name ?? 'dòng họ'}</strong> với hồ sơ
          </p>
          <strong>
            {i.targetProfile?.fullName ?? 'không còn tồn tại'}
            {i.targetProfile?.branch?.name ? ` · ${i.targetProfile.branch.name}` : ''}
          </strong>
          <p>Chỉ chấp nhận nếu đây là hồ sơ của bạn. Yêu cầu gia nhập đang chờ sẽ được hủy.</p>
          <div className="row-wrap">
            <Button
              disabled={respond.isPending || !i.targetProfile}
              isLoading={
                respond.isPending &&
                respond.variables.id === i.id &&
                respond.variables.decision === 'accept'
              }
              onClick={() => respond.mutate({ id: i.id, decision: 'accept' })}
            >
              Chấp nhận
            </Button>
            <Button
              variant="secondary"
              disabled={respond.isPending}
              isLoading={
                respond.isPending &&
                respond.variables.id === i.id &&
                respond.variables.decision === 'decline'
              }
              onClick={() => respond.mutate({ id: i.id, decision: 'decline' })}
            >
              Từ chối
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
