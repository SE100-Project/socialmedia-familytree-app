import { useQuery } from '@tanstack/react-query';
import { fetchAllBranches } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { type Me, type RoleType } from '../../lib/me';
import { StatusBadge } from '../ui';

const ROLE_LABELS: Record<RoleType, string> = {
  CLAN_HEAD: 'Trưởng họ',
  BRANCH_HEAD: 'Trưởng chi',
  TECH_SUPPORT: 'Kỹ thuật viên',
};

export function RoleCard({ user }: { user: Me }) {
  const t = useT();
  const hasBranchRole = user.roles.some((role) => role.branchId);
  const branches = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
    enabled: hasBranchRole && Boolean(user.profileId),
  });
  const branchName = (id: string | null) =>
    branches.data?.find((branch) => branch.id === id)?.name ?? '';
  const locked = user.status === 'LOCKED';

  return (
    <section className="rq-card rq-card--aside" aria-labelledby="account-role-title">
      <div className="ac-card-head">
        <h2 id="account-role-title" className="rq-card-title rq-card-title--aside">
          {t('Vai trò')}
        </h2>
        {user.status && (
          <StatusBadge
            status={user.status}
            label={locked ? 'Đã khóa' : 'Đang hoạt động'}
            tone={locked ? 'danger' : 'success'}
          />
        )}
      </div>
      <ul className="ac-roles">
        {user.roles.length === 0 && <li>{t(user.profileId ? 'Thành viên dòng họ' : 'Tài khoản mới')}</li>}
        {user.roles.map((role) => (
          <li key={`${role.type}-${role.clanId}-${role.branchId ?? ''}`}>
            <span>{t(ROLE_LABELS[role.type])}</span>
            {role.branchId && <span className="ac-role-scope">{branchName(role.branchId)}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
