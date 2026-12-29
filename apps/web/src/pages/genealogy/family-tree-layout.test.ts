import { describe, expect, it } from 'vitest';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import {
  COMPACT_MEMBER_HEIGHT,
  COMPACT_MEMBER_WIDTH,
  COMPACT_SPOUSE_GAP,
  layoutFamilyTree,
  MEMBER_HEIGHT,
  MEMBER_WIDTH,
  SPOUSE_GAP,
} from './family-tree-layout';

function makeMember(id: string, name: string, generation: number, isSpouse = false): TreeMember {
  return {
    id,
    displayName: name,
    status: 'ALIVE',
    isAnonymous: false,
    isSpouse,
    gender: isSpouse ? 'FEMALE' : 'MALE',
    generation,
    branchId: null,
    branchName: null,
    birthYear: 1950,
    deathYear: null,
    deathCalendar: null,
    hasAccount: false,
  };
}

describe('layoutFamilyTree', () => {
  it('xếp vợ/chồng cùng hàng (cùng y, không chồng nhau) và cha mẹ ở trên con', () => {
    const root: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [makeMember('p1', 'Cụ Tổ', 1, false), makeMember('p1s', 'Cụ Bà', 1, true)],
      childCount: 2,
    };

    const child1: TreeFamilyUnit = {
      id: 'p2',
      generation: 2,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('p2', 'Con Trưởng', 2, false)],
      childCount: 0,
    };

    const child2: TreeFamilyUnit = {
      id: 'p3',
      generation: 2,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [
        makeMember('p3', 'Con Thứ', 2, false),
        makeMember('p3s1', 'Vợ Cả', 2, true),
        makeMember('p3s2', 'Vợ Hai', 2, true),
      ],
      childCount: 0,
    };

    const result = layoutFamilyTree(root, { p1: [child1, child2] }, new Set(['p1']));
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    const p1 = byId.get('p1')!;
    const p1s = byId.get('p1s')!;
    expect(p1.position.y).toBe(p1s.position.y);
    expect(p1s.position.x - p1.position.x).toBe(MEMBER_WIDTH + SPOUSE_GAP);

    // Nhiều phối ngẫu vẫn cùng hàng và cách đều nhau
    const p3 = byId.get('p3')!;
    const p3s1 = byId.get('p3s1')!;
    const p3s2 = byId.get('p3s2')!;
    expect(p3.position.y).toBe(p3s1.position.y);
    expect(p3s1.position.y).toBe(p3s2.position.y);
    expect(p3s2.position.x - p3s1.position.x).toBe(MEMBER_WIDTH + SPOUSE_GAP);

    // Cha mẹ luôn ở trên con
    const p2 = byId.get('p2')!;
    expect(p1.position.y).toBeLessThan(p2.position.y);
    expect(p1.position.y).toBeLessThan(p3.position.y);

    // Không có cạnh vợ/chồng cho người độc thân p2
    expect(result.edges.some((e) => e.id.startsWith('spouse-p2'))).toBe(false);
    expect(result.edges.some((e) => e.id === 'spouse-p1-0')).toBe(true);

    // Nhiều phối ngẫu: mọi cạnh SPOUSE đều xuất phát từ người chính p3 (không nối p3s1 -> p3s2)
    const p3SpouseEdges = result.edges.filter((e) => e.id.startsWith('spouse-p3-'));
    expect(p3SpouseEdges).toHaveLength(2);
    expect(p3SpouseEdges.every((e) => e.source === 'p3')).toBe(true);
    expect(p3SpouseEdges.map((e) => e.target)).toEqual(['p3s1', 'p3s2']);
  });

  it('nối cạnh con từ đúng phối ngẫu khi có parentMemberIds xác định duy nhất một vợ/chồng', () => {
    const root: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [
        makeMember('p1', 'Chồng', 1, false),
        makeMember('p1s1', 'Vợ Cả', 1, true),
        makeMember('p1s2', 'Vợ Hai', 1, true),
      ],
      childCount: 1,
    };
    const childFromSecondSpouse: TreeFamilyUnit = {
      id: 'c1',
      generation: 2,
      branchId: null,
      branchName: null,
      members: [makeMember('c1', 'Con Vợ Hai', 2, false)],
      childCount: 0,
      parentMemberIds: ['p1', 'p1s2'],
    };

    const result = layoutFamilyTree(root, { p1: [childFromSecondSpouse] }, new Set(['p1']));
    const childEdge = result.edges.find((e) => e.id === 'child-p1-c1');
    expect(childEdge?.source).toBe('p1s2');
  });

  it('ẩn nhánh con khi thu gọn và hiển thị lại khi mở rộng', () => {
    const root: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [makeMember('p1', 'Thủy tổ', 1)],
      childCount: 1,
    };
    const child: TreeFamilyUnit = {
      id: 'p2',
      generation: 2,
      branchId: null,
      branchName: null,
      members: [makeMember('p2', 'Đời 2', 2)],
      childCount: 0,
    };

    const collapsed = layoutFamilyTree(root, { p1: [child] }, new Set());
    expect(collapsed.members.map((m) => m.member.id)).toEqual(['p1']);
    expect(collapsed.edges).toHaveLength(0);

    const expanded = layoutFamilyTree(root, { p1: [child] }, new Set(['p1']));
    expect(expanded.members.map((m) => m.member.id)).toEqual(['p1', 'p2']);
    expect(expanded.edges).toHaveLength(1);
  });

  it('hỗ trợ hướng cây ngang (LR): cha ở bên trái con và vợ/chồng xếp dọc cùng cột', () => {
    const root: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [makeMember('p1', 'Cụ Tổ', 1, false), makeMember('p1s', 'Cụ Bà', 1, true)],
      childCount: 1,
    };
    const child: TreeFamilyUnit = {
      id: 'p2',
      generation: 2,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('p2', 'Con Trưởng', 2, false)],
      childCount: 0,
    };

    const result = layoutFamilyTree(root, { p1: [child] }, new Set(['p1']), { direction: 'LR' });
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    const p1 = byId.get('p1')!;
    const p1s = byId.get('p1s')!;
    const p2 = byId.get('p2')!;

    expect(p1.position.x).toBe(p1s.position.x);
    expect(p1s.position.y - p1.position.y).toBe(MEMBER_HEIGHT + SPOUSE_GAP);
    expect(p1.position.x).toBeLessThan(p2.position.x);
    expect(result.nodeWidth).toBe(MEMBER_WIDTH);
    expect(result.nodeHeight).toBe(MEMBER_HEIGHT);
  });

  it('hỗ trợ chế độ thẻ gọn (compact): thu nhỏ kích thước thẻ và khoảng cách phối ngẫu', () => {
    const root: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [makeMember('p1', 'Cụ Tổ', 1, false), makeMember('p1s', 'Cụ Bà', 1, true)],
      childCount: 0,
    };

    const result = layoutFamilyTree(root, {}, new Set(['p1']), { compact: true });
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    expect(result.nodeWidth).toBe(COMPACT_MEMBER_WIDTH);
    expect(result.nodeHeight).toBe(COMPACT_MEMBER_HEIGHT);
    expect(byId.get('p1s')!.position.x - byId.get('p1')!.position.x).toBe(
      COMPACT_MEMBER_WIDTH + COMPACT_SPOUSE_GAP,
    );
  });

  it('giữ các con liền kề ngay dưới cha mẹ và không trôi sang khoảng trống dưới nhánh anh em khác', () => {
    const root: TreeFamilyUnit = {
      id: 'root',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [makeMember('root', 'Cụ Tổ', 1)],
      childCount: 2,
    };
    const branchA: TreeFamilyUnit = {
      id: 'branch-a',
      generation: 2,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('branch-a', 'Nguyễn Minh Đức', 2), makeMember('branch-a-s', 'Lê Thị Vân', 2, true)],
      childCount: 2,
    };
    const branchB: TreeFamilyUnit = {
      id: 'branch-b',
      generation: 2,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('branch-b', 'Nguyễn Quang Huy', 2)],
      childCount: 0,
    };
    const branchC: TreeFamilyUnit = {
      id: 'branch-c',
      generation: 2,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [makeMember('branch-c', 'Nguyễn Bảo Thành', 2)],
      childCount: 2,
    };
    const childA1: TreeFamilyUnit = {
      id: 'a1',
      generation: 3,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('a1', 'Nguyễn Thảo Nhi', 3)],
      childCount: 0,
    };
    const childA2: TreeFamilyUnit = {
      id: 'a2',
      generation: 3,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [makeMember('a2', 'Nguyễn Hoàng Anh', 3)],
      childCount: 0,
    };
    const childC1: TreeFamilyUnit = {
      id: 'c1',
      generation: 3,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [makeMember('c1', 'Khuyết danh', 3)],
      childCount: 0,
    };
    const childC2: TreeFamilyUnit = {
      id: 'c2',
      generation: 3,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [makeMember('c2', 'Nguyễn Đăng Khoa', 3)],
      childCount: 0,
    };

    const result = layoutFamilyTree(
      root,
      {
        root: [branchA, branchB, branchC],
        'branch-a': [childA1, childA2],
        'branch-c': [childC1, childC2],
      },
      new Set(['root', 'branch-a', 'branch-c']),
    );
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    // Mọi con của nhánh A phải nằm bên trái bác B (không con nào bị đẩy sang dưới B)
    expect(byId.get('a2')!.position.x + MEMBER_WIDTH).toBeLessThan(byId.get('branch-b')!.position.x);
    // Mọi con của nhánh C phải nằm bên phải bác B (không con nào trôi ngược sang trái dưới B)
    expect(byId.get('c1')!.position.x).toBeGreaterThan(byId.get('branch-b')!.position.x + MEMBER_WIDTH);
    // Hai con cùng cha nằm liền kề nhau theo đúng sibling gap
    expect(byId.get('a2')!.position.x - (byId.get('a1')!.position.x + MEMBER_WIDTH)).toBe(40);
    expect(byId.get('c2')!.position.x - (byId.get('c1')!.position.x + MEMBER_WIDTH)).toBe(40);
  });
});
