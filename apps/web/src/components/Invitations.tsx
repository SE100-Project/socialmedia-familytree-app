import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { invitations, type Choice } from '../lib/invitations';
import { Button, FormField, useToast } from './ui';

function Picker({
  id,
  label,
  items,
  value,
  onChange,
}: {
  id: string;
  label: string;
  items: Choice[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <FormField label={label} htmlFor={id} required>
      <select
        className="select-input"
        style={{ maxWidth: '100%' }}
        required
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Chọn {label.toLowerCase()}</option>
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.label}
          </option>
        ))}
      </select>
    </FormField>
  );
}

export function SendInvitation({ userId }: { userId: string }) {
  const [targetId, setTarget] = useState('');
  const [targetProfileId, setProfile] = useState('');
  const toast = useToast();
  const choices = useQuery({
    queryKey: ['invite-candidates', userId],
    queryFn: invitations.candidates,
    retry: false,
    gcTime: 0,
  });
  const send = useMutation({
    mutationFn: invitations.send,
    onSuccess: (invite) => {
      toast.show('success', 'Đã gửi lời mời liên kết với hồ sơ ' + invite.profileName + '.');
      setTarget('');
      setProfile('');
    },
    onSettled: () => choices.refetch(),
  });
  const { accounts = [], profiles = [] } = choices.data ?? {};
  const ready =
    accounts.some((a) => a.id === targetId) && profiles.some((p) => p.id === targetProfileId);
  return (
    <section className="card stack-md">
      <div className="row-wrap">
        <h2 className="card-title">Mời gia nhập dòng họ</h2>
        <Button
          variant="ghost"
          size="sm"
          isLoading={choices.isFetching}
          onClick={() => void choices.refetch()}
        >
          Tải lại danh sách
        </Button>
      </div>
      {send.error && (
        <p role="alert" className="alert alert-error">
          {send.error.message}
        </p>
      )}
      {choices.error ? (
        <p role="alert">{choices.error.message}</p>
      ) : choices.isPending ? (
        <p role="status">Đang tải danh sách…</p>
      ) : !accounts.length ? (
        <p>Chưa có tài khoản nào cần liên kết.</p>
      ) : !profiles.length ? (
        <p>Không có hồ sơ người còn sống chưa liên kết trong phạm vi bạn quản lý.</p>
      ) : (
        <form
          className="stack-md"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !send.isPending) send.mutate({ targetId, targetProfileId });
          }}
        >
          <Picker
            label="Tài khoản chưa liên kết"
            id="invite-account"
            value={targetId}
            items={accounts}
            onChange={setTarget}
          />
          <Picker
            label="Hồ sơ người còn sống"
            id="invite-profile"
            value={targetProfileId}
            items={profiles}
            onChange={setProfile}
          />
          <p>Hồ sơ chỉ được liên kết khi người nhận chấp nhận lời mời.</p>
          <div>
            <Button type="submit" disabled={!ready} isLoading={send.isPending}>
              Gửi lời mời
            </Button>
          </div>
        </form>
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
    retry: false,
    gcTime: 0,
  });
  const respond = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'accept' | 'reject' }) =>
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
            {i.senderName} mời bạn gia nhập <strong>{i.clanName}</strong> với hồ sơ
          </p>
          <strong>{i.profileName}</strong>
          <p>Chỉ chấp nhận nếu đây là hồ sơ của bạn. Yêu cầu gia nhập đang chờ sẽ được hủy.</p>
          <div className="row-wrap">
            <Button
              disabled={respond.isPending}
              onClick={() => respond.mutate({ id: i.id, decision: 'accept' })}
            >
              Chấp nhận
            </Button>
            <Button
              variant="secondary"
              disabled={respond.isPending}
              onClick={() => respond.mutate({ id: i.id, decision: 'reject' })}
            >
              Từ chối
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
