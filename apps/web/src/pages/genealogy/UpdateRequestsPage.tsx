import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RequestDetail } from '../../components/genealogy/requests/RequestDetail';
import {
  RequestList,
  type RequestListTab,
  type RequestStatusFilter,
} from '../../components/genealogy/requests/RequestList';
import { RequestTypeDialog } from '../../components/genealogy/requests/RequestTypeDialog';
import { useRequestLookups } from '../../components/genealogy/requests/use-request-lookups';
import { getManagedBranchIds, isClanHead, useMe } from '../../lib/me';
import type { UpdateRequestStatus } from '../../lib/update-requests-api';
import { useCreateIntent } from '../../lib/use-create-intent';

const VALID_STATUSES = new Set<string>(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

function parseStatusParam(raw: string | null): RequestStatusFilter {
  if (raw && VALID_STATUSES.has(raw)) {
    return raw as UpdateRequestStatus;
  }
  return '';
}

export function UpdateRequestsPage() {
  const { user } = useMe();
  const [searchParams, setSearchParams] = useSearchParams();
  const [typeDialogOpen, setTypeDialogOpen] = useState(false);

  const canApprove = isClanHead(user) || getManagedBranchIds(user).length > 0;
  const tabParam = searchParams.get('tab');
  const activeTab: RequestListTab =
    tabParam === 'mine'
      ? 'mine'
      : tabParam === 'inbox' && canApprove
        ? 'inbox'
        : tabParam === 'inbox'
          ? 'mine'
          : canApprove
            ? 'inbox'
            : 'mine';

  const statusFilter = parseStatusParam(searchParams.get('status'));
  const selectedId = searchParams.get('id');

  const { profileById, branchNameById } = useRequestLookups();

  useCreateIntent({
    ready: true,
    allowed: true,
    onOpen: () => setTypeDialogOpen(true),
  });

  function handleStatusFilterChange(next: RequestStatusFilter) {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', activeTab);
    if (next) {
      nextParams.set('status', next);
    } else {
      nextParams.delete('status');
    }
    nextParams.delete('id');
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <>
      {selectedId ? (
        <RequestDetail
          requestId={selectedId}
          tab={activeTab}
          statusFilter={statusFilter}
          profileById={profileById}
          branchNameById={branchNameById}
        />
      ) : (
        <RequestList
          tab={activeTab}
          statusFilter={statusFilter}
          onStatusFilterChange={handleStatusFilterChange}
          onOpenNew={() => setTypeDialogOpen(true)}
          profileById={profileById}
          branchNameById={branchNameById}
        />
      )}

      <RequestTypeDialog
        isOpen={typeDialogOpen}
        onClose={() => setTypeDialogOpen(false)}
      />
    </>
  );
}
