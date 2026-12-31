import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { invitations } from '../lib/invitations';
import { useLanguage, useT } from '../lib/i18n';
import { translateServerMessage } from '../lib/i18n/server-messages';
import { useMe } from '../lib/me';
import { displayMemberName } from '../lib/member-name';
import { AccountCodeStrip } from './onboarding/AccountCodeStrip';
import './onboarding/onboarding.css';
import { Avatar, Button, useToast } from './ui';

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
    refetchOnMount: 'always',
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
                {t('Người gửi: {name}', {
                  name: i.senderName
                    ? displayMemberName(t, i.senderName)
                    : i.sender.accountCode,
                })}{' '}
                · {formatInviteDateTime(i.createdAt, lang)}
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
