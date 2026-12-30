import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  CloudOff,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  UserCheck,
  UserMinus,
  Users,
  UserX,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FeedEmptyState } from '../../components/feed/FeedStates';
import { BranchHeadDialog } from '../../components/genealogy/BranchHeadDialog';
import { BranchNameDialog } from '../../components/genealogy/BranchNameDialog';
import { PersonCell } from '../../components/genealogy/PersonCell';
import { ProfileDetailDrawer } from '../../components/genealogy/ProfileDetailDrawer';
import {
  extractRequestError,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from '../../components/genealogy/requests/request-model';
import '../../components/genealogy/branches.css';
import {
  Button,
  Dialog,
  DropdownMenu,
  DropdownMenuItem,
  useDropdownMenu,
  useToast,
} from '../../components/ui';
import { fetchAllBranches, genealogyApi, type BranchView } from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { isClanHead, useMe } from '../../lib/me';
import { useCreateIntent } from '../../lib/use-create-intent';

function BranchMenuItem({
  icon,
  tone,
  onSelect,
  children,
}: {
  icon?: ReactNode;
  tone?: 'default' | 'danger';
  onSelect: () => void;
  children: ReactNode;
}) {
  const menu = useDropdownMenu();
  return (
    <DropdownMenuItem
      icon={icon}
      tone={tone}
      onSelect={() => {
        menu?.close();
        onSelect();
      }}
    >
      {children}
    </DropdownMenuItem>
  );
}

export function BranchesPage() {
  const { user } = useMe();
  const canEdit = isClanHead(user);
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [searchParams, setSearchParams] = useSearchParams();
  const focusProfileId = searchParams.get('focus');

  const [nameDialogState, setNameDialogState] = useState<{
    open: boolean;
    branch: BranchView | null;
  }>({ open: false, branch: null });
  const [headDialogBranch, setHeadDialogBranch] = useState<BranchView | null>(null);
  const [removeHeadBranch, setRemoveHeadBranch] = useState<BranchView | null>(null);
  const [removeHeadError, setRemoveHeadError] = useState<RequestErrorState | null>(null);

  function openFocusDrawer(id: string) {
    const next = new URLSearchParams(searchParams);
    next.set('focus', id);
    setSearchParams(next, { replace: true });
  }

  function closeFocusDrawer() {
    const next = new URLSearchParams(searchParams);
    next.delete('focus');
    setSearchParams(next, { replace: true });
  }

  useCreateIntent({
    ready: true,
    allowed: canEdit,
    onOpen: () => setNameDialogState({ open: true, branch: null }),
  });

  const clanQuery = useQuery({
    queryKey: ['clan'],
    queryFn: () => genealogyApi.getCurrentClan(),
  });

  const branchesQuery = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => fetchAllBranches(),
  });

  const branches = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);
  const totalMembers = useMemo(
    () => branches.reduce((sum, b) => sum + b.memberCount, 0),
    [branches],
  );

  const removeHeadMutation = useMutation({
    mutationFn: (branchId: string) =>
      genealogyApi.updateBranch(branchId, { branchHeadProfileId: null }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
      ]);
      toast.show('info', t('Đã thôi giao Trưởng chi.'));
      setRemoveHeadBranch(null);
      setRemoveHeadError(null);
    },
    onError: (err) => setRemoveHeadError(extractRequestError(err)),
  });

  const clan = clanQuery.data;
  const subtitle = clan
    ? t('{name}, mã {code}. {branches} chi, {members} người.', {
        name: clan.name,
        code: clan.clanCode,
        branches: branches.length,
        members: totalMembers,
      })
    : branchesQuery.isSuccess
      ? t('{branches} chi, {members} người.', {
          branches: branches.length,
          members: totalMembers,
        })
      : null;

  return (
    <div className="br-page">
      <header className="br-page-head">
        <div className="br-head-copy">
          <h1 className="br-title">{canEdit ? t('Chi và Trưởng chi') : t('Chi phái')}</h1>
          {subtitle && <p className="br-subtitle">{subtitle}</p>}
        </div>

        {canEdit && (
          <Button
            type="button"
            variant="primary"
            size="lg"
            className="br-create-btn"
            onClick={() => setNameDialogState({ open: true, branch: null })}
          >
            <Plus size={18} aria-hidden="true" />
            <span>{t('Tạo chi mới')}</span>
          </Button>
        )}
      </header>

      {branchesQuery.isLoading ? (
        <div className="br-grid" aria-busy="true">
          <span className="visually-hidden">{t('Đang tải danh sách chi')}</span>
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="br-skeleton-card" aria-hidden="true">
              <div className="br-skeleton-head">
                <span className="br-skeleton-circle" />
                <div>
                  <span className="br-skeleton-bar br-skeleton-bar--title" />
                  <span className="br-skeleton-bar br-skeleton-bar--sub" />
                </div>
              </div>
              <span className="br-skeleton-bar br-skeleton-bar--body" />
            </div>
          ))}
        </div>
      ) : branchesQuery.isError ? (
        <div role="alert" className="br-error-card">
          <span className="br-error-icon" aria-hidden="true">
            <CloudOff size={36} />
          </span>
          <h2 className="br-error-title">{t('Chưa tải được danh sách chi')}</h2>
          <p className="br-error-desc">
            {formatRequestErrorDisplay(extractRequestError(branchesQuery.error), t)}
          </p>
          <Button type="button" variant="primary" onClick={() => void branchesQuery.refetch()}>
            <RefreshCw size={18} aria-hidden="true" />
            <span>{t('Thử lại')}</span>
          </Button>
        </div>
      ) : branches.length === 0 ? (
        <FeedEmptyState title={t('Chưa có chi nào trong dòng họ')} />
      ) : (
        <div className="br-grid">
          {branches.map((branch, index) => {
            const head = branch.branchHead;
            const headName = head?.fullName ?? t('Trưởng chi');
            const memberLabel =
              branch.memberCount === 1
                ? t('1 người')
                : t('{count} người', { count: branch.memberCount });

            return (
              <article key={branch.id} className="br-card">
                <div className="br-card-top">
                  <span className={`br-icon br-icon--${index % 3}`} aria-hidden="true">
                    <Users size={22} />
                  </span>
                  <div className="br-card-heading">
                    <h2 className="br-card-name">{branch.name}</h2>
                    <span className="br-card-count">{memberLabel}</span>
                  </div>

                  {canEdit && (
                    <DropdownMenu
                      align="end"
                      label={t('Thao tác cho {name}', { name: branch.name })}
                      panelClassName="br-menu-panel"
                      trigger={(props) => (
                        <button
                          {...props}
                          type="button"
                          className="br-more-btn"
                          aria-label={t('Thao tác cho {name}', { name: branch.name })}
                        >
                          <MoreHorizontal size={20} aria-hidden="true" />
                        </button>
                      )}
                    >
                      <BranchMenuItem
                        icon={<Pencil size={16} />}
                        onSelect={() => setNameDialogState({ open: true, branch })}
                      >
                        {t('Đổi tên chi')}
                      </BranchMenuItem>
                      {head && (
                        <BranchMenuItem
                          icon={<UserMinus size={16} />}
                          tone="danger"
                          onSelect={() => {
                            setRemoveHeadError(null);
                            setRemoveHeadBranch(branch);
                          }}
                        >
                          {t('Thôi giao Trưởng chi')}
                        </BranchMenuItem>
                      )}
                    </DropdownMenu>
                  )}
                </div>

                <hr className="br-divider" />

                <div className="br-head-slot">
                  {head ? (
                    head.profileId ? (
                      <button
                        type="button"
                        className="br-head-btn"
                        onClick={() => openFocusDrawer(head.profileId!)}
                      >
                        <PersonCell
                          name={headName}
                          subtitle={t('Trưởng chi')}
                          isSelf={Boolean(user?.profileId && head.profileId === user.profileId)}
                        />
                      </button>
                    ) : (
                      <PersonCell name={headName} subtitle={t('Trưởng chi')} />
                    )
                  ) : (
                    <div className="br-vacant">
                      <UserX size={18} aria-hidden="true" />
                      <span>{t('Chưa có Trưởng chi')}</span>
                    </div>
                  )}
                </div>

                {canEdit && (
                  <Button
                    type="button"
                    variant={head ? 'secondary' : 'primary'}
                    size="lg"
                    fullWidth
                    className="br-card-action"
                    onClick={() => setHeadDialogBranch(branch)}
                  >
                    {head ? (
                      <>
                        <ArrowLeftRight size={18} aria-hidden="true" />
                        <span>{t('Đổi Trưởng chi')}</span>
                      </>
                    ) : (
                      <>
                        <UserCheck size={18} aria-hidden="true" />
                        <span>{t('Chỉ định Trưởng chi')}</span>
                      </>
                    )}
                  </Button>
                )}
              </article>
            );
          })}
        </div>
      )}

      <BranchNameDialog
        isOpen={nameDialogState.open}
        branch={nameDialogState.branch}
        onClose={() => setNameDialogState({ open: false, branch: null })}
      />

      <BranchHeadDialog
        branch={headDialogBranch}
        onClose={() => setHeadDialogBranch(null)}
      />

      <Dialog
        isOpen={Boolean(removeHeadBranch)}
        onClose={() => {
          if (!removeHeadMutation.isPending) {
            setRemoveHeadBranch(null);
            setRemoveHeadError(null);
          }
        }}
        title={t('Thôi giao Trưởng chi?')}
        mobile="card"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={removeHeadMutation.isPending}
              onClick={() => {
                setRemoveHeadBranch(null);
                setRemoveHeadError(null);
              }}
            >
              {t('Hủy')}
            </Button>
            <Button
              type="button"
              variant="danger"
              isLoading={removeHeadMutation.isPending}
              onClick={() => {
                if (!removeHeadBranch) return;
                setRemoveHeadError(null);
                removeHeadMutation.mutate(removeHeadBranch.id);
              }}
            >
              {t('Thôi giao Trưởng chi')}
            </Button>
          </>
        }
      >
        <div className="stack-sm">
          {removeHeadBranch && (
            <p className="br-subtitle">
              {t('{person} sẽ thôi làm Trưởng {branch}.', {
                person: removeHeadBranch.branchHead?.fullName ?? t('Trưởng chi'),
                branch: removeHeadBranch.name,
              })}
            </p>
          )}
          {removeHeadError && (
            <div role="alert" className="alert alert-error">
              {formatRequestErrorDisplay(removeHeadError, t)}
            </div>
          )}
        </div>
      </Dialog>

      <ProfileDetailDrawer
        profileId={focusProfileId}
        onClose={closeFocusDrawer}
        onNavigateProfile={openFocusDrawer}
      />
    </div>
  );
}
