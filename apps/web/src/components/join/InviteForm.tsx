import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { fetchAllBranches, genealogyApi } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { translateServerMessage } from '../../lib/i18n/server-messages';
import { invitations } from '../../lib/invitations';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import { clearTreeFallbackCache, treeApi } from '../../lib/tree-api';
import { PlaceProfileDialog, type PlaceProfileTarget } from '../genealogy/PlaceProfileDialog';
import { ProfilePicker } from '../genealogy/ProfilePicker';
import { Button, FormField, Input, useToast } from '../ui';
import './join.css';

export function InviteForm({ userId }: { userId: string }) {
  const t = useT();
  const { user } = useMe();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [profileId, setProfileId] = useState('');
  const [placeTarget, setPlaceTarget] = useState<PlaceProfileTarget | null>(null);
  const clanHead = isClanHead(user);
  const managed = useMemo(() => getManagedBranchIds(user), [user]);
  const branchId = !clanHead && managed.length === 1 ? managed[0] : undefined;

  const profiles = useQuery({
    queryKey: ['profiles', 'invite', userId, branchId],
    queryFn: () =>
      genealogyApi.listAllProfiles({ status: 'ALIVE', unlinkedOnly: true, branchId }),
  });
  const unplaced = useQuery({
    queryKey: ['tree-unplaced', 'invite', userId],
    queryFn: () => treeApi.listAllUnplacedProfiles(),
  });
  const branches = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });
  const branchNameById = useMemo(
    () => new Map((branches.data ?? []).map((branch) => [branch.id, branch.name])),
    [branches.data],
  );
  const choices = useMemo(
    () =>
      (profiles.data ?? []).filter(
        (profile) =>
          profile.status === 'ALIVE' &&
          !(profile.hasAccount ?? Boolean(profile.accountId)) &&
          profile.clanId === user?.clanId &&
          (clanHead || managed.includes(profile.branchId ?? '')),
      ),
    [profiles.data, user?.clanId, clanHead, managed],
  );
  const selected = choices.find((profile) => profile.id === profileId) ?? null;
  const isUnplaced = Boolean(
    selected && unplaced.isSuccess && unplaced.data.some((item) => item.id === selected.id),
  );

  const send = useMutation({
    mutationFn: invitations.send,
    onSuccess: ({ data }) => {
      toast.show(
        'success',
        data.targetProfile
          ? t('Đã gửi lời mời tới {name}.', { name: data.targetProfile.fullName })
          : t('Đã gửi lời mời.'),
      );
      setCode('');
      setProfileId('');
      void queryClient.invalidateQueries({ queryKey: ['invitations', 'sent', userId] });
    },
    onError: () => void profiles.refetch(),
  });
  const ready = Boolean(code) && Boolean(selected);

  return (
    <section className="rq-card" aria-labelledby="invite-title">
      <h2 id="invite-title" className="rq-card-title">
        {t('Mời người đã có hồ sơ')}
      </h2>
      <form
        className="jr-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !send.isPending) {
            send.mutate({ targetAccountCode: code, targetProfileId: profileId });
          }
        }}
      >
        <ProfilePicker
          id="invite-profile"
          label={t('Hồ sơ trên cây')}
          required
          profiles={choices}
          branchNameById={branchNameById}
          value={profileId}
          placeholder={profiles.isPending ? t('Đang tải…') : undefined}
          error={
            profiles.isError ? translateServerMessage(t, profiles.error.message) : undefined
          }
          onChange={setProfileId}
        />
        {isUnplaced && selected && (
          <div role="status" className="jr-notice jr-notice--action">
            <span>{t('{name} chưa có vị trí trên cây gia phả.', { name: selected.fullName })}</span>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                setPlaceTarget({
                  id: selected.id,
                  fullName: selected.fullName,
                  branchId: selected.branchId,
                  generation: selected.generation,
                })
              }
            >
              <Link2 size={16} aria-hidden="true" />
              {t('Nối vào cây')}
            </Button>
          </div>
        )}
        <FormField
          label={t('Mã tài khoản của người được mời')}
          htmlFor="invite-code"
          required
          help={{
            label: t('Xem mã tài khoản ở đâu'),
            text: t(
              'Người được mời xem mã ở trang đầu tiên sau khi đăng ký hoặc trong Tài khoản và bảo mật.',
            ),
          }}
        >
          <Input
            id="invite-code"
            required
            maxLength={64}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase().replace(/\s+/g, ''))}
          />
        </FormField>
        {send.error && (
          <p className="alert alert-error" role="alert">
            {translateServerMessage(t, send.error.message)}
          </p>
        )}
        <div className="jr-form-end">
          <Button type="submit" size="lg" disabled={!ready} isLoading={send.isPending}>
            <Send size={18} aria-hidden="true" />
            {t('Gửi lời mời')}
          </Button>
        </div>
      </form>
      <PlaceProfileDialog
        isOpen={placeTarget !== null}
        target={placeTarget}
        onClose={() => setPlaceTarget(null)}
        onPlaced={async () => {
          clearTreeFallbackCache();
          await Promise.all(
            [
              ['family-tree'],
              ['tree-unplaced'],
              ['profiles'],
              ['profile-detail'],
              ['relationships'],
              ['clan', 'stats'],
            ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
          );
        }}
      />
    </section>
  );
}
