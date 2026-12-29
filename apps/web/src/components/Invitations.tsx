import { Link2, RefreshCw, Send, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invitations, type Invitation } from '../lib/invitations';
import { genealogyApi } from '../lib/genealogy-api';
import { useLanguage, useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { getManagedBranchIds, isClanHead, useMe } from '../lib/me';
import { clearTreeFallbackCache, treeApi } from '../lib/tree-api';
import { PlaceProfileDialog, type PlaceProfileTarget } from './genealogy/PlaceProfileDialog';
import { AccountCodeStrip } from './onboarding/AccountCodeStrip';
import './onboarding/onboarding.css';
import { Avatar, Button, Combobox, FormField, Input, StatusBadge, useToast } from './ui';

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

function formatInviteDateTime(iso: string, lang: 'vi' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(lang === 'en' ? 'en-GB' : 'vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ReceivedInvitations({
  userId,
  onAccepted,
}: {
  userId: string;
  onAccepted: () => Promise<void>;
}) {
  const t = useT();
  const lang = useLanguage();
  const { user } = useMe();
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
        toast.show('success', t('Đã gia nhập dòng họ.'));
        await Promise.all([
          client.invalidateQueries({ queryKey: ['profiles'] }),
          client.invalidateQueries({ queryKey: ['clan', 'stats'] }),
          client.invalidateQueries({ queryKey: ['invitations', userId] }),
        ]);
        await onAccepted();
      } else {
        toast.show('success', t('Đã từ chối lời mời.'));
        await inbox.refetch();
      }
    },
    onError: () => inbox.refetch(),
  });

  const pendingCount = inbox.data?.length ?? 0;
  const accountCode = user?.accountCode ?? user?.phone ?? '—';

  return (
    <section className="ob-invite-wrap" aria-label={t('Lời mời gia nhập')}>
      <header className="ob-header ob-header--row">
        <h1 className="ob-title">{t('Lời mời')}</h1>
        <Button
          size="sm"
          variant="secondary"
          isLoading={inbox.isFetching}
          onClick={() => void inbox.refetch()}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t('Làm mới')}
        </Button>
      </header>

      {inbox.error && (
        <p className="alert alert-error" role="alert">
          {translateServerMessage(t, inbox.error.message)}
        </p>
      )}
      {respond.error && (
        <p className="alert alert-error" role="alert">
          {translateServerMessage(t, respond.error.message)}
        </p>
      )}
      {inbox.isPending && (
        <p role="status" className="ob-card-sub">
          {t('Đang kiểm tra lời mời…')}
        </p>
      )}

      {!inbox.isPending && !inbox.error && pendingCount === 0 && (
        <div className="ob-invite-empty">
          <div className="ob-card">
            <h2 className="ob-invite-empty-title">{t('Chưa có lời mời nào')}</h2>
          </div>
          <AccountCodeStrip accountCode={accountCode} />
        </div>
      )}

      {inbox.data?.map((i) => {
        const clanName = i.targetProfile?.clan.name ?? t('Dòng họ');
        const profileName = i.targetProfile?.fullName ?? null;
        return (
          <article key={i.id} className="ob-card">
            <div>
              <h2 className="ob-card-title">
                {t('{clan} mời bạn tham gia', { clan: clanName })}
              </h2>
              <p className="ob-card-sub">
                {t('Người gửi: {code}', { code: i.sender.accountCode })} ·{' '}
                {formatInviteDateTime(i.createdAt, lang)}
              </p>
            </div>

            <div className="ob-invite-profile">
              <Avatar name={profileName ?? '?'} size="xl" tone="hoe" decorative />
              <div className="ob-invite-profile-copy">
                <strong className="ob-invite-profile-name">
                  {profileName ?? t('Hồ sơ không còn tồn tại')}
                </strong>
                {i.targetProfile?.branch?.name && (
                  <span className="ob-invite-profile-branch">{i.targetProfile.branch.name}</span>
                )}
              </div>
            </div>

            <p className="ob-invite-note">
              {t(
                'Nhận lời sẽ gắn tài khoản {code} với hồ sơ này và hủy yêu cầu gia nhập đang chờ, nếu có.',
                { code: accountCode },
              )}
            </p>

            <div className="ob-invite-actions">
              <Button
                disabled={respond.isPending || !i.targetProfile}
                isLoading={
                  respond.isPending &&
                  respond.variables.id === i.id &&
                  respond.variables.decision === 'accept'
                }
                onClick={() => respond.mutate({ id: i.id, decision: 'accept' })}
              >
                {t('Đúng là tôi, nhận lời')}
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
                {t('Không phải tôi')}
              </Button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
