import { describe, expect, it } from 'vitest';
import type { TreeFamilyUnit, TreeMember } from '../../lib/tree-api';
import {
  COMPACT_MEMBER_HEIGHT,
  COMPACT_MEMBER_WIDTH,
  COMPACT_SPOUSE_GAP,
  layoutFamilyTree,
  MEMBER_HEIGHT,
  MEMBER_WIDTH,
  SIBLING_GAP,
  SPOUSE_GAP,
  type TreeChildEdgeData,
  type TreeSpouseEdgeData,
} from './family-tree-layout';

function makeMember(
  id: string,
  name: string,
  generation: number,
  isSpouse = false,
  extra: Partial<TreeMember> = {},
): TreeMember {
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
    ...extra,
  };
}

function createSeededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function assertNoOverlap(
  members: ReturnType<typeof layoutFamilyTree>['members'],
  width: number,
  height: number,
) {
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const a = members[i].position;
      const b = members[j].position;
      const overlapX = a.x < b.x + width && a.x + width > b.x;
      const overlapY = a.y < b.y + height && a.y + height > b.y;
      expect(overlapX && overlapY).toBe(false);
    }
  }
}

describe('layoutFamilyTree', () => {
  it('xếp vợ/chồng cùng hàng (1 vợ bên phải, 2 vợ một trái một phải) và cha mẹ ở trên con', () => {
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

    // 2 vợ: người thứ nhất bên trái chủ hộ, người thứ hai bên phải chủ hộ
    const p3 = byId.get('p3')!;
    const p3s1 = byId.get('p3s1')!;
    const p3s2 = byId.get('p3s2')!;
    expect(p3.position.y).toBe(p3s1.position.y);
    expect(p3s1.position.y).toBe(p3s2.position.y);
    expect(p3.position.x - p3s1.position.x).toBe(MEMBER_WIDTH + SPOUSE_GAP);
    expect(p3s2.position.x - p3.position.x).toBe(MEMBER_WIDTH + SPOUSE_GAP);

    // Cha mẹ luôn ở trên con
    const p2 = byId.get('p2')!;
    expect(p1.position.y).toBeLessThan(p2.position.y);
    expect(p1.position.y).toBeLessThan(p3.position.y);

    // Không có cạnh vợ/chồng cho người độc thân p2
    expect(result.edges.some((e) => e.id.startsWith('spouse-p2'))).toBe(false);
    expect(result.edges.some((e) => e.id === 'spouse-p1-0')).toBe(true);

    // Mọi cạnh SPOUSE đều xuất phát từ chủ hộ p3
    const p3SpouseEdges = result.edges.filter((e) => e.id.startsWith('spouse-p3-'));
    expect(p3SpouseEdges).toHaveLength(2);
    expect(p3SpouseEdges.every((e) => e.source === 'p3')).toBe(true);
    expect(p3SpouseEdges.map((e) => e.target)).toEqual(['p3s1', 'p3s2']);
  });

  it('người đã ly hôn luôn nằm bên trái chủ hộ khi có hai vợ hoặc chồng', () => {
    const unit: TreeFamilyUnit = {
      id: 'son',
      generation: 3,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [
        makeMember('son', 'Nguyễn Văn Sơn', 3, false),
        makeMember('ha', 'Lê Thanh Hà', 3, true, { isDivorced: false }),
        makeMember('nga', 'Trịnh Thu Nga', 3, true, { isDivorced: true }),
      ],
      childCount: 0,
    };

    const result = layoutFamilyTree(unit, {}, new Set(['son']));
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    expect(byId.get('nga')!.position.x).toBeLessThan(byId.get('son')!.position.x);
    expect(byId.get('ha')!.position.x).toBeGreaterThan(byId.get('son')!.position.x);

    const ngaEdge = result.edges.find((e) => e.target === 'nga');
    const haEdge = result.edges.find((e) => e.target === 'ha');
    expect((ngaEdge?.data as TreeSpouseEdgeData).status).toBe('divorced');
    expect((haEdge?.data as TreeSpouseEdgeData).status).toBe('married');
  });

  it('hai vợ có con riêng: con của cặp bên trái xếp trước, đường nối xuất phát từ đúng ký hiệu và không cắt nhau', () => {
    const root: TreeFamilyUnit = {
      id: 'son',
      generation: 3,
      branchId: 'b2',
      branchName: 'Chi Thứ',
      members: [
        makeMember('son', 'Nguyễn Văn Sơn', 3, false),
        makeMember('ha', 'Lê Thanh Hà', 3, true),
        makeMember('nga', 'Trịnh Thu Nga', 3, true, { isDivorced: true }),
      ],
      childCount: 4,
    };

    // Cố tình đưa con của vợ phải lên trước trong mảng đầu vào để kiểm tra sắp xếp
    const children: TreeFamilyUnit[] = [
      {
        id: 'r1',
        generation: 4,
        branchId: 'b2',
        branchName: 'Chi Thứ',
        members: [makeMember('r1', 'Con Phải 1', 4)],
        childCount: 0,
        parentMemberIds: ['son', 'ha'],
      },
      {
        id: 'r2',
        generation: 4,
        branchId: 'b2',
        branchName: 'Chi Thứ',
        members: [makeMember('r2', 'Con Phải 2', 4)],
        childCount: 0,
        parentMemberIds: ['son', 'ha'],
      },
      {
        id: 'r3',
        generation: 4,
        branchId: 'b2',
        branchName: 'Chi Thứ',
        members: [makeMember('r3', 'Con Phải 3', 4)],
        childCount: 0,
        parentMemberIds: ['son', 'ha'],
      },
      {
        id: 'l1',
        generation: 4,
        branchId: 'b2',
        branchName: 'Chi Thứ',
        members: [makeMember('l1', 'Con Trái 1', 4)],
        childCount: 0,
        parentMemberIds: ['son', 'nga'],
      },
    ];

    const result = layoutFamilyTree(root, { son: children }, new Set(['son']));
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    // Con của cặp bên trái (nga) phải nằm bên trái tất cả con của cặp bên phải (ha)
    expect(byId.get('l1')!.position.x + MEMBER_WIDTH).toBeLessThan(byId.get('r1')!.position.x);

    const ngaSpouseEdge = result.edges.find((e) => e.target === 'nga')!
      .data as TreeSpouseEdgeData;
    const haSpouseEdge = result.edges.find((e) => e.target === 'ha')!
      .data as TreeSpouseEdgeData;

    const leftChildEdge = result.edges.find((e) => e.target === 'l1')!
      .data as TreeChildEdgeData;
    const rightChildEdges = ['r1', 'r2', 'r3'].map(
      (id) => result.edges.find((e) => e.target === id)!.data as TreeChildEdgeData,
    );

    // Đường xuống con xuất phát từ đúng ký hiệu hôn nhân của cặp cha mẹ
    expect(leftChildEdge.originX).toBe(ngaSpouseEdge.symbolX);
    for (const re of rightChildEdges) {
      expect(re.originX).toBe(haSpouseEdge.symbolX);
    }

    // Khoảng ngang thanh bus của 2 cặp hoàn toàn tách rời (không cắt nhau)
    const leftMinX = Math.min(leftChildEdge.originX, leftChildEdge.targetX);
    const leftMaxX = Math.max(leftChildEdge.originX, leftChildEdge.targetX);
    const rightMinX = Math.min(...rightChildEdges.flatMap((e) => [e.originX, e.targetX]));
    const rightMaxX = Math.max(...rightChildEdges.flatMap((e) => [e.originX, e.targetX]));
    expect(leftMaxX).toBeLessThan(rightMinX);
    expect(leftMinX).toBeLessThan(rightMaxX);

    assertNoOverlap(result.members, result.nodeWidth, result.nodeHeight);
  });

  it('từ ba vợ hoặc chồng trở lên: xếp hết về bên phải theo thứ tự máy chủ trả và đường nối đi vòng phía trên', () => {
    const unit: TreeFamilyUnit = {
      id: 'p1',
      generation: 1,
      branchId: null,
      branchName: null,
      members: [
        makeMember('p1', 'Chủ Hộ', 1, false),
        makeMember('s1', 'Vợ 1', 1, true),
        makeMember('s2', 'Vợ 2', 1, true, { isDivorced: true }),
        makeMember('s3', 'Vợ 3', 1, true),
      ],
      childCount: 1,
    };
    const child: TreeFamilyUnit = {
      id: 'c3',
      generation: 2,
      branchId: null,
      branchName: null,
      members: [makeMember('c3', 'Con Vợ 3', 2)],
      childCount: 0,
      parentMemberIds: ['p1', 's3'],
    };

    const result = layoutFamilyTree(unit, { p1: [child] }, new Set(['p1']));
    const byId = new Map(result.members.map((m) => [m.member.id, m]));

    // Chủ hộ ngoài cùng bên trái, 3 vợ xếp liên tiếp bên phải theo thứ tự s1, s2, s3
    expect(byId.get('p1')!.position.x).toBeLessThan(byId.get('s1')!.position.x);
    expect(byId.get('s1')!.position.x).toBeLessThan(byId.get('s2')!.position.x);
    expect(byId.get('s2')!.position.x).toBeLessThan(byId.get('s3')!.position.x);

    const e1 = result.edges.find((e) => e.target === 's1')!.data as TreeSpouseEdgeData;
    const e2 = result.edges.find((e) => e.target === 's2')!.data as TreeSpouseEdgeData;
    const e3 = result.edges.find((e) => e.target === 's3')!.data as TreeSpouseEdgeData;
    expect(e1.arched).toBe(false);
    expect(e2.arched).toBe(true);
    expect(e3.arched).toBe(true);
    expect(e2.archPos).toBeLessThan(byId.get('p1')!.position.y);
    expect(e3.archPos).toBeLessThan(e2.archPos);

    // Con của vợ 3 nối từ đúng ký hiệu sát vợ 3
    const childEdge = result.edges.find((e) => e.id === 'child-p1-c3')!;
    expect(childEdge.source).toBe('s3');
    expect((childEdge.data as TreeChildEdgeData).originX).toBe(e3.symbolX);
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
      childCount: 3,
    };
    const branchA: TreeFamilyUnit = {
      id: 'branch-a',
      generation: 2,
      branchId: 'b1',
      branchName: 'Chi Trưởng',
      members: [
        makeMember('branch-a', 'Nguyễn Minh Đức', 2),
        makeMember('branch-a-s', 'Lê Thị Vân', 2, true),
      ],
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

    expect(byId.get('a2')!.position.x + MEMBER_WIDTH).toBeLessThan(byId.get('branch-b')!.position.x);
    expect(byId.get('c1')!.position.x).toBeGreaterThan(
      byId.get('branch-b')!.position.x + MEMBER_WIDTH,
    );
    expect(byId.get('a2')!.position.x - (byId.get('a1')!.position.x + MEMBER_WIDTH)).toBe(
      SIBLING_GAP,
    );
    expect(byId.get('c2')!.position.x - (byId.get('c1')!.position.x + MEMBER_WIDTH)).toBe(
      SIBLING_GAP,
    );
  });

  it('không chồng thẻ ở mọi cấu hình (TB, LR, gọn) với cây ngẫu nhiên có hạt giống cố định 200 người', () => {
    const rand = createSeededRandom(20261230);
    let personCounter = 0;

    const buildFamily = (generation: number, parentMemberIds?: string[]): TreeFamilyUnit => {
      const id = `m-${++personCounter}`;
      const members: TreeMember[] = [makeMember(id, `Thành viên ${personCounter}`, generation)];
      const roll = rand();
      const spouseCount =
        personCounter > 195
          ? 0
          : roll < 0.35
            ? 0
            : roll < 0.78
              ? 1
              : roll < 0.94
                ? 2
                : 3;

      for (let s = 0; s < spouseCount && personCounter < 200; s++) {
        const sid = `m-${++personCounter}`;
        members.push(
          makeMember(sid, `Phối ngẫu ${personCounter}`, generation, true, {
            isDivorced: s === 0 && spouseCount >= 2 && rand() < 0.5,
          }),
        );
      }

      return {
        id,
        generation,
        branchId: null,
        branchName: null,
        members,
        childCount: 0,
        parentMemberIds,
      };
    };

    const root = buildFamily(1);
    const childrenById: Record<string, TreeFamilyUnit[]> = {};
    const expanded = new Set<string>();
    const queue: TreeFamilyUnit[] = [root];

    while (queue.length > 0 && personCounter < 200) {
      const current = queue.shift()!;
      const minChildren = queue.length === 0 ? 2 : 0;
      const rawCount =
        current === root ? 4 : Math.max(minChildren, Math.floor(rand() * 4));
      const desiredChildren = Math.min(rawCount, 200 - personCounter);
      if (desiredChildren <= 0) continue;

      expanded.add(current.id);
      const list: TreeFamilyUnit[] = [];
      const spouses = current.members.slice(1);
      for (let c = 0; c < desiredChildren && personCounter < 200; c++) {
        let parentIds: string[] | undefined;
        if (spouses.length > 0 && rand() < 0.85) {
          const picked = spouses[Math.floor(rand() * spouses.length)];
          parentIds = [current.id, picked.id];
        }
        const child = buildFamily(current.generation + 1, parentIds);
        list.push(child);
        queue.push(child);
      }
      current.childCount = list.length;
      childrenById[current.id] = list;
    }

    expect(personCounter).toBe(200);

    const configs = [
      { direction: 'TB' as const, compact: false },
      { direction: 'TB' as const, compact: true },
      { direction: 'LR' as const, compact: false },
      { direction: 'LR' as const, compact: true },
    ];

    for (const cfg of configs) {
      const res = layoutFamilyTree(root, childrenById, expanded, cfg);
      expect(res.members.length).toBe(200);
      assertNoOverlap(res.members, res.nodeWidth, res.nodeHeight);
    }
  });
});
