import { useT } from '../../lib/i18n';
import { useWorkQueue } from '../work/use-work-queue';
import { countWork, formatWorkCount } from '../work/work-queue';
import type { NavItem } from './navigation';
import { useInviteCount } from './use-invite-count';

export interface NavBadge {
  text: string;
  ariaLabel: string;
}

/** Số việc đang chờ trên mục điều hướng; không có việc thì không hiện. */
export function useNavBadge(): (item: Pick<NavItem, 'to' | 'label'>) => NavBadge | null {
  const t = useT();
  const inviteCount = useInviteCount();
  const { sources, isReviewer, isTechnician } = useWorkQueue();

  return (item) => {
    const path = item.to.split('?')[0];
    if (path === '/onboarding/invitations' && inviteCount > 0) {
      return {
        text: String(inviteCount),
        ariaLabel: t('Lời mời, {count} đang chờ', { count: inviteCount }),
      };
    }
    if ((path === '/work' && isReviewer) || (path === '/support' && isTechnician)) {
      const work = countWork(sources);
      if (work.count === 0) return null;
      const text = formatWorkCount(work);
      return {
        text,
        ariaLabel: t('{label}, {count} việc đang chờ', { label: t(item.label), count: text }),
      };
    }
    return null;
  };
}
