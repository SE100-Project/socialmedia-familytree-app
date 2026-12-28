import { Check, Link2, Mail, RefreshCw, Send, UserPlus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invitations, type Invitation } from '../lib/invitations';
import { genealogyApi } from '../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { clearTreeFallbackCache, treeApi } from '../lib/tree-api';
import { PlaceProfileDialog, type PlaceProfileTarget } from './genealogy/PlaceProfileDialog';
import { Button, Combobox, FormField, Input, StatusBadge, useToast } from './ui';

const INVITE_LABELS: Record<string, string> = {
  PENDING: 'Chờ phản hồi',
  APPROVED: 'Đã chấp nhận',
  REJECTED: 'Đã từ chối',
  CANCELLED: 'Đã hủy',
};

export function SendInvitation({ userId }: { userId: string }) {
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [profile, setProfile] = useState('');
  const [placeTarget, setPlaceTarget] = useState<PlaceProfileTarget | null>(null);
  const clanHead = isClanHead(user);
  const branches = getManagedBranchIds(user);
  const branchId = !clanHead && branches.length === 1 ? branches[0] : undefined;
  const profiles = useQuery({
    queryKey: ['profiles', 'invite', userId, branchId],
    queryFn: () =>
      genealogyApi.listAllProfiles({
        status: 'ALIVE',
        unlinkedOnly: true,
        branchId,
      }),
  });
  const unplacedQuery = useQuery({
    queryKey: ['tree-unplaced', 'invite', userId],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
  });
  const unplacedIdSet = useMemo(
    () => new Set((unplacedQuery.data ?? []).map((p) => p.id)),
    [unplacedQuery.data],
  );
  const choices = useMemo(
    () =>
      (profiles.data ?? []).filter(
        (p) =>
          p.status === 'ALIVE' &&
          !(p.hasAccount ?? Boolean(p.accountId)) &&
          p.clanId === user?.clanId &&
          (clanHead || branches.includes(p.branchId ?? '')),
      ),
    [profiles.data, user?.clanId, clanHead, branches],
  );
  const selectedProfile = choices.find((p) => p.id === profile) ?? null;
  const isSelectedUnplaced = Boolean(
    selectedProfile && unplacedQuery.isSuccess && unplacedIdSet.has(selectedProfile.id),
  );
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
  const sentItems = sent.data?.pages.flatMap((page) => page.items ?? []) ?? [];

  return (
    <section className="card stack-md" aria-labelledby="invite-title">
      <div className="section-head">
        <span className="section-head-icon" aria-hidden="true">
          <UserPlus size={18} />
        </span>
        <div>
          <h2 id="invite-title" className="card-title">
            Mời thành viên vào hồ sơ có sẵn
          </h2>
          <p className="section-head-desc">
            Dùng khi người thân đã có tài khoản và đã có hồ sơ trên cây. Người được mời phải bấm xác
            nhận thì tài khoản mới được liên kết.
          </p>
        </div>
      </div>
      <form
        className="stack-md"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !send.isPending)
            send.mutate({ targetAccountCode: code, targetProfileId: profile });
        }}
      >
        <div className="grid-2">
          <FormField
            label="Mã tài khoản người nhận"
            htmlFor="invite-code"
            hint="Người nhận xem mã trong menu tài khoản, ví dụ ACC00099."
            required
          >
            <Input
              id="invite-code"
              required
              maxLength={64}
              autoComplete="off"
              placeholder="Ví dụ: ACC00099"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              onBlur={() => setCode(code.trim())}
            />
          </FormField>
          <FormField
            label="Hồ sơ sẽ liên kết"
            htmlFor="invite-profile"
            required
            hint="Chỉ gồm hồ sơ người còn sống, chưa có tài khoản."
          >
            <Combobox
              id="invite-profile"
              items={choices}
              value={profile}
              onChange={setProfile}
              getKey={(p) => p.id}
              getLabel={(p) => p.fullName}
              getDescription={(p) =>
                [
                  p.generation != null ? 'Đời ' + p.generation : null,
                  p.birthDate ? 'Sinh ' + p.birthDate.slice(0, 4) : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Chưa rõ đời'
              }
              placeholder={
                profiles.isPending
                  ? 'Đang tải…'
                  : choices.length
                    ? 'Gõ tên để tìm hồ sơ...'
                    : 'Chưa có hồ sơ phù hợp'
              }
              emptyText="Không có hồ sơ khớp"
              disabled={profiles.isPending}
            />
          </FormField>
        </div>
        {isSelectedUnplaced && selectedProfile && (
          <div role="status" className="alert alert-info row-wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <span>
              Hồ sơ <strong>{selectedProfile.fullName}</strong> chưa có vị trí trên cây gia phả.
              Bạn vẫn có thể gửi lời mời, hoặc nối vào cây ngay.
            </span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                setPlaceTarget({
                  id: selectedProfile.id,
                  fullName: selectedProfile.fullName,
                  branchId: selectedProfile.branchId,
                  generation: selectedProfile.generation,
                })
              }
            >
              <Link2 size={14} aria-hidden="true" />
              Nối vào cây
            </Button>
          </div>
        )}
        {profiles.error && (
          <p className="alert alert-error" role="alert">
            {profiles.error.message}
          </p>
        )}
        {send.error && (
          <p className="alert alert-error" role="alert">
            {send.error.message}
          </p>
        )}
        <div className="form-actions">
          <Button type="submit" disabled={!ready} isLoading={send.isPending}>
            <Send size={16} aria-hidden="true" />
            Gửi lời mời
          </Button>
        </div>
      </form>

      <div className="subsection-head">
        <h3 className="subsection-title">Lời mời đã gửi</h3>
        <button
          type="button"
          className="icon-btn"
          aria-label="Làm mới danh sách lời mời"
          title="Làm mới"
          disabled={sent.isFetching}
          onClick={() => void sent.refetch()}
        >
          <RefreshCw
            size={16}
            aria-hidden="true"
            className={sent.isFetching ? 'spin' : undefined}
          />
        </button>
      </div>
      {sent.error && (
        <p className="alert alert-error" role="alert">
          {sent.error.message}
        </p>
      )}
      {cancel.error && (
        <p className="alert alert-error" role="alert">
          {cancel.error.message}
        </p>
      )}
      {sent.data && sentItems.length === 0 && <p className="muted-text">Chưa có lời mời nào.</p>}
      {sentItems.length > 0 && (
        <ul className="list-rows">
          {sentItems.map((i) => (
            <li key={i.id} className="list-row">
              <div className="list-row-main">
                <strong>{i.targetProfile?.fullName ?? 'Hồ sơ không còn tồn tại'}</strong>
                <span className="list-row-meta">
                  Mã TK <code>{i.target?.accountCode ?? '—'}</code> ·{' '}
                  {new Date(i.createdAt).toLocaleDateString('vi-VN')}
                </span>
              </div>
              <StatusBadge status={i.status} label={INVITE_LABELS[i.status]} />
              {canCancel(i) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={cancel.isPending}
                  isLoading={cancel.isPending && cancel.variables === i.id}
                  onClick={() => cancel.mutate(i.id)}
                >
                  Hủy lời mời
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {sent.hasNextPage && (
        <div className="form-actions form-actions--plain form-actions--start">
          <Button
            variant="secondary"
            size="sm"
            isLoading={sent.isFetchingNextPage}
            onClick={() => void sent.fetchNextPage()}
          >
            Xem thêm lời mời
          </Button>
        </div>
      )}

      <PlaceProfileDialog
        isOpen={placeTarget !== null}
        target={placeTarget}
        onClose={() => setPlaceTarget(null)}
        onPlaced={async () => {
          clearTreeFallbackCache();
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['tree-unplaced'] }),
            queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
            queryClient.invalidateQueries({ queryKey: ['profiles'] }),
            queryClient.invalidateQueries({ queryKey: ['profile-detail'] }),
            queryClient.invalidateQueries({ queryKey: ['relationships'] }),
            queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
          ]);
        }}
      />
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
    select: (res) => (res?.items ?? []).filter((i) => i.status === 'PENDING'),
    retry: false,
    gcTime: 0,
  });
  const respond = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'decline' }) =>
      invitations.respond(id, decision),
    onSuccess: async (_, input) => {
      if (input.decision === 'accept') {
        toast.show('success', 'Đã gia nhập dòng họ.');
        await Promise.all([
          client.invalidateQueries({ queryKey: ['profiles'] }),
          client.invalidateQueries({ queryKey: ['clan', 'stats'] }),
        ]);
        await onAccepted();
      } else {
        toast.show('success', 'Đã từ chối lời mời.');
        await inbox.refetch();
      }
    },
    onError: () => inbox.refetch(),
  });

  const pendingCount = inbox.data?.length ?? 0;

  return (
    <section className="card stack-md" aria-label="Lời mời gia nhập">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <div className="row-wrap" style={{ gap: 8 }}>
          <span className="feed-nav-icon" aria-hidden="true">
            <Mail size={17} />
          </span>
          <div>
            <h2 className="card-title" style={{ marginBottom: 0 }}>
              Lời mời gia nhập
            </h2>
            {pendingCount > 0 && (
              <span style={{ fontSize: '0.8rem', color: 'var(--brand-primary)', fontWeight: 600 }}>
                {pendingCount} lời mời đang chờ xác nhận
              </span>
            )}
          </div>
        </div>
        <Button
          size="sm"
          variant="ghost"
          isLoading={inbox.isFetching}
          onClick={() => void inbox.refetch()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          Làm mới
        </Button>
      </div>

      {inbox.error && (
        <p className="alert alert-error" role="alert">
          {inbox.error.message}
        </p>
      )}
      {respond.error && (
        <p className="alert alert-error" role="alert">
          {respond.error.message}
        </p>
      )}
      {inbox.isPending && (
        <p role="status" style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
          Đang kiểm tra lời mời…
        </p>
      )}
      {!inbox.isPending && !inbox.error && pendingCount === 0 && (
        <div className="invite-empty-box">
          <strong>Chưa có lời mời nào đang chờ</strong>
          <p>
            Khi Trưởng họ hoặc Trưởng chi gửi lời mời theo mã tài khoản của bạn, thông báo xác nhận
            sẽ hiển thị ngay tại đây.
          </p>
        </div>
      )}
      {inbox.data?.map((i) => (
        <article key={i.id} className="invite-card stack-sm">
          <div style={{ fontSize: '0.88rem', color: 'var(--text-secondary)' }}>
            Tài khoản <code>{i.sender.accountCode}</code> mời bạn tham gia{' '}
            <strong style={{ color: 'var(--text-primary)' }}>
              {i.targetProfile?.clan.name ?? 'dòng họ'}
            </strong>
          </div>
          <div className="invite-card-profile">
            <span>Hồ sơ dự kiến liên kết</span>
            <strong>
              {i.targetProfile?.fullName ?? 'Hồ sơ không còn tồn tại'}
              {i.targetProfile?.branch?.name ? ` · ${i.targetProfile.branch.name}` : ''}
            </strong>
          </div>
          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            Vui lòng kiểm tra đúng tên hồ sơ của bạn trước khi đồng ý. Yêu cầu gia nhập đang chờ
            (nếu có) sẽ tự động hủy sau khi bạn chấp nhận.
          </p>
          <div className="row-wrap">
            <Button
              size="sm"
              disabled={respond.isPending || !i.targetProfile}
              isLoading={
                respond.isPending &&
                respond.variables.id === i.id &&
                respond.variables.decision === 'accept'
              }
              onClick={() => respond.mutate({ id: i.id, decision: 'accept' })}
            >
              <Check size={15} aria-hidden="true" />
              Chấp nhận
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={respond.isPending}
              isLoading={
                respond.isPending &&
                respond.variables.id === i.id &&
                respond.variables.decision === 'decline'
              }
              onClick={() => respond.mutate({ id: i.id, decision: 'decline' })}
            >
              <X size={15} aria-hidden="true" />
              Từ chối
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
