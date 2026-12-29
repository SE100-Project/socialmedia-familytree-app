import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import { findFamilyPathByMemberId } from './tree-model';

export interface LineageStep {
  member: TreeMember;
  /** Khóa dịch của danh xưng, null khi chỉ ghi tên. */
  title: string | null;
  isSelf: boolean;
}

function byGender(member: TreeMember, male: string, female: string, unknown: string): string {
  if (member.gender === 'MALE') return male;
  if (member.gender === 'FEMALE') return female;
  return unknown;
}

/** Đường từ mình lên gốc, đi theo người trong họ. Dâu rể bắt đầu từ vợ hoặc chồng. */
export function buildLineage(
  root: TreeFamilyUnit,
  viewerId: string,
  childrenById: Readonly<Partial<Record<string, readonly TreeFamilyUnit[]>>>,
): LineageStep[] {
  const path = findFamilyPathByMemberId(root, viewerId, childrenById);
  if (!path) return [];
  const own = path[path.length - 1];
  const viewer = own.members.find((m) => m.id === viewerId);
  if (!viewer) return [];

  const steps: LineageStep[] = [{ member: viewer, title: 'Bạn', isSelf: true }];
  const inLaw = viewer.id !== own.members[0].id;
  let spouse: TreeMember | null = null;
  if (inLaw) {
    spouse = own.members[0];
    steps.push({
      member: spouse,
      title: byGender(spouse, 'Chồng', 'Vợ', 'Vợ hoặc chồng'),
      isSelf: false,
    });
  }

  let viaMother = false;
  const ancestors = path.slice(0, -1).reverse();
  ancestors.forEach((unit, index) => {
    const member = unit.members[0];
    if (!member) return;
    let title: string | null = null;
    if (index === 0) {
      if (spouse) {
        const husbandSide = spouse.gender !== 'FEMALE';
        title = husbandSide
          ? byGender(member, 'Bố chồng', 'Mẹ chồng', 'Bố hoặc mẹ')
          : byGender(member, 'Bố vợ', 'Mẹ vợ', 'Bố hoặc mẹ');
      } else {
        title = byGender(member, 'Bố', 'Mẹ', 'Bố hoặc mẹ');
        viaMother = member.gender === 'FEMALE';
      }
    } else if (index === 1) {
      title = viaMother
        ? byGender(member, 'Ông ngoại', 'Bà ngoại', 'Ông hoặc bà')
        : byGender(member, 'Ông', 'Bà', 'Ông hoặc bà');
    } else if (index === 2) {
      title = 'Cụ';
    } else if (index === 3) {
      title = 'Kỵ';
    }
    steps.push({ member, title: member.isAnonymous ? null : title, isSelf: false });
  });
  return steps;
}
