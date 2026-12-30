import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  genealogyApi,
  type BranchView,
  type MemberProfile,
} from '../../lib/genealogy-api';
import { useT } from '../../lib/i18n';
import { normalizeSearchText } from '../../lib/text';
import { Button, Dialog, Input, Spinner, useToast } from '../ui';
import { PersonCell } from './PersonCell';
import {
  extractRequestError,
  extractYear,
  formatRequestErrorDisplay,
  type RequestErrorState,
} from './requests/request-model';
import './branches.css';

export interface BranchHeadDialogProps {
  branch: BranchView | null;
  onClose: () => void;
}

function getShortGivenName(fullName: string): string {
  const words = fullName.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 2) return words.join(' ');
  return words.slice(-2).join(' ');
}

function hasLinkedAccount(profile: MemberProfile): boolean {
  return profile.hasAccount ?? Boolean(profile.accountId);
}

export function BranchHeadDialog({ branch, onClose }: BranchHeadDialogProps) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [serverError, setServerError] = useState<RequestErrorState | null>(null);
  const optionRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (branch) {
      setQuery('');
      setSelectedId('');
      setServerError(null);
    }
  }, [branch]);

  const aliveProfilesQuery = useQuery({
    queryKey: ['profiles', 'all-pages', 'alive'],
    queryFn: () => genealogyApi.listAllProfiles({ status: 'ALIVE' }),
    enabled: Boolean(branch),
  });

  const currentHeadProfileId = branch?.branchHead?.profileId ?? null;

  const candidates = useMemo(() => {
    if (!branch) return [];
    const all = aliveProfilesQuery.data ?? [];
    const inScope = all.filter(
      (p) => p.status === 'ALIVE' && (p.branchId === branch.id || p.branchId === null),
    );
    const q = normalizeSearchText(query);
    const matched = q
      ? inScope.filter((p) => {
          const genText = p.generation != null ? `doi ${p.generation} gen ${p.generation}` : '';
          return normalizeSearchText(`${p.fullName} ${genText}`).includes(q);
        })
      : inScope;

    return [...matched].sort((a, b) => {
      const aHas = hasLinkedAccount(a) ? 0 : 1;
      const bHas = hasLinkedAccount(b) ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      return a.fullName.localeCompare(b.fullName, 'vi');
    });
  }, [aliveProfilesQuery.data, branch, query]);

  const selectableIds = useMemo(
    () =>
      candidates
        .filter((p) => hasLinkedAccount(p) && p.id !== currentHeadProfileId)
        .map((p) => p.id),
    [candidates, currentHeadProfileId],
  );

  const selectedProfile = useMemo(
    () => candidates.find((p) => p.id === selectedId) ?? null,
    [candidates, selectedId],
  );

  const assignMutation = useMutation({
    mutationFn: () => {
      if (!branch || !selectedId) {
        throw new Error('Vui lòng chọn thành viên làm Trưởng chi.');
      }
      return genealogyApi.updateBranch(branch.id, { branchHeadProfileId: selectedId });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['branches'] }),
        queryClient.invalidateQueries({ queryKey: ['profiles'] }),
        queryClient.invalidateQueries({ queryKey: ['family-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['clan', 'stats'] }),
      ]);
      toast.show('success', t('Đã chỉ định Trưởng chi.'));
      onClose();
    },
    onError: (err) => setServerError(extractRequestError(err)),
  });

  function handleRadioKeyDown(e: KeyboardEvent<HTMLButtonElement>, profileId: string) {
    const idx = selectableIds.indexOf(profileId);
    if (idx < 0 || selectableIds.length === 0) return;

    let nextIdx = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % selectableIds.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + selectableIds.length) % selectableIds.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = selectableIds.length - 1;
    }
    if (nextIdx < 0) return;
    e.preventDefault();
    const nextId = selectableIds[nextIdx];
    setSelectedId(nextId);
    optionRefs.current[nextId]?.focus();
  }

  const firstSelectableId = selectableIds[0] ?? null;

  return (
    <Dialog
      isOpen={Boolean(branch)}
      onClose={() => {
        if (!assignMutation.isPending) onClose();
      }}
      title={branch ? t('Chọn Trưởng chi cho {branch}', { branch: branch.name }) : ''}
      size="md"
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={assignMutation.isPending}
            onClick={onClose}
          >
            {t('Hủy')}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!selectedProfile}
            isLoading={assignMutation.isPending}
            onClick={() => {
              setServerError(null);
              assignMutation.mutate();
            }}
          >
            {selectedProfile
              ? t('Chỉ định {name}', { name: getShortGivenName(selectedProfile.fullName) })
              : t('Chỉ định Trưởng chi')}
          </Button>
        </>
      }
    >
      <div className="br-head-dialog-body">
        <div className="br-search-wrap">
          <Input
            id="branch-head-search"
            className="br-search-input"
            aria-label={t('Tìm theo tên hoặc đời')}
            placeholder={t('Tìm theo tên hoặc đời')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Search size={18} aria-hidden="true" className="br-search-icon" />
        </div>

        {aliveProfilesQuery.isLoading ? (
          <Spinner />
        ) : aliveProfilesQuery.isError ? (
          <div role="alert" className="alert alert-error">
            {formatRequestErrorDisplay(extractRequestError(aliveProfilesQuery.error), t)}
          </div>
        ) : candidates.length === 0 ? (
          <p className="br-empty-note">{t('Không có thành viên phù hợp.')}</p>
        ) : (
          <div
            role="radiogroup"
            aria-label={t('Chọn Trưởng chi')}
            className="br-candidate-list"
          >
            {candidates.map((p) => {
              const hasAccount = hasLinkedAccount(p);
              const isCurrent = p.id === currentHeadProfileId;
              const hasNote = isCurrent || !hasAccount;
              const isDisabled = !hasAccount || isCurrent;
              const isSelected = selectedId === p.id;
              const activeFocusableId =
                selectedId && selectableIds.includes(selectedId)
                  ? selectedId
                  : firstSelectableId;
              const isFocusable = !isDisabled && p.id === activeFocusableId;

              const birthYear = extractYear(p.birthDate);
              const subtitle =
                p.generation != null && birthYear
                  ? t('Đời {generation}, sinh {year}', {
                      generation: p.generation,
                      year: birthYear,
                    })
                  : p.generation != null
                    ? t('Đời {generation}', { generation: p.generation })
                    : birthYear
                      ? t('Sinh {date}', { date: birthYear })
                      : undefined;

              return (
                <button
                  key={p.id}
                  ref={(el) => {
                    optionRefs.current[p.id] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={isDisabled}
                  tabIndex={isFocusable ? 0 : -1}
                  className={hasNote ? 'br-candidate br-candidate--note' : 'br-candidate'}
                  onClick={() => {
                    if (!isDisabled) {
                      setSelectedId(p.id);
                      setServerError(null);
                    }
                  }}
                  onKeyDown={(e) => handleRadioKeyDown(e, p.id)}
                >
                  <PersonCell name={p.fullName} subtitle={subtitle} />
                  <span className="br-candidate-right">
                    {isCurrent ? (
                      <span className="badge badge-brand">{t('Đang phụ trách')}</span>
                    ) : !hasAccount ? (
                      <span className="badge badge-muted">{t('Chưa có tài khoản')}</span>
                    ) : (
                      <span className="br-radio-dot" aria-hidden="true" />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {serverError && (
          <div role="alert" className="alert alert-error">
            {formatRequestErrorDisplay(serverError, t)}
          </div>
        )}
      </div>
    </Dialog>
  );
}
