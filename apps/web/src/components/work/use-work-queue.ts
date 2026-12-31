import { useQuery } from '@tanstack/react-query';
import { FUND_QUERY_KEYS, fundsApi } from '../../lib/funds-api';
import { genealogyApi } from '../../lib/genealogy-api';
import { getManagedBranchIds, isClanHead, isPureTechSupport, useMe } from '../../lib/me';
import { supportApi } from '../../lib/support-api';
import { updateRequestsApi } from '../../lib/update-requests-api';
import { collectPages, type WorkSources } from './work-queue';

const PAGE_SIZE = 50;

/**
 * Việc đang chờ người đăng nhập. Mỗi nguồn một truy vấn, khóa cache nằm dưới gốc mà các trang
 * xử lý vẫn làm mới, nên duyệt xong là số đếm tự cập nhật.
 */
export function useWorkQueue() {
  const { user } = useMe();
  const userId = user?.id ?? '';
  const isReviewer =
    Boolean(user?.profileId) && (isClanHead(user) || getManagedBranchIds(user).length > 0);
  const isTechnician = isPureTechSupport(user);
  const common = { staleTime: 60_000, retry: false } as const;

  const join = useQuery({
    ...common,
    queryKey: ['join-requests', 'work-queue', userId],
    queryFn: () =>
      collectPages((cursor) =>
        genealogyApi.listJoinRequests({ status: 'PENDING', limit: PAGE_SIZE, cursor }),
      ),
    enabled: isReviewer,
  });
  const genealogy = useQuery({
    ...common,
    queryKey: ['profile-update-requests', 'work-queue', userId],
    queryFn: async () => {
      const list = await collectPages((cursor) =>
        updateRequestsApi.listRequests({
          scope: 'inbox',
          status: 'PENDING',
          limit: PAGE_SIZE,
          cursor,
        }),
      );
      // Không ai tự duyệt đề nghị của chính mình.
      return { ...list, items: list.items.filter((item) => item.requesterId !== userId) };
    },
    enabled: isReviewer,
  });
  const contribution = useQuery({
    ...common,
    queryKey: [...FUND_QUERY_KEYS.contributionsRoot(), 'work-queue', userId],
    queryFn: async () => {
      const list = await collectPages((cursor) =>
        fundsApi.listContributions({
          scope: 'managed',
          status: 'PENDING',
          limit: PAGE_SIZE,
          cursor,
        }),
      );
      return { ...list, items: list.items.filter((item) => item.canReview) };
    },
    enabled: isReviewer,
  });
  const support = useQuery({
    ...common,
    queryKey: ['support-tickets', 'work-queue', userId],
    queryFn: () =>
      collectPages((cursor) =>
        supportApi.list(
          isTechnician
            ? { scope: 'technical', status: 'CONFIRMED', limit: PAGE_SIZE, cursor }
            : { scope: 'managed', status: 'PENDING', limit: PAGE_SIZE, cursor },
        ),
      ),
    enabled: isReviewer || isTechnician,
  });

  const queries = { join, genealogy, contribution, support };
  const sources: WorkSources = {
    join: join.data,
    genealogy: genealogy.data,
    contribution: contribution.data,
    support: support.data,
  };
  return { queries, sources, isTechnician, isReviewer };
}
