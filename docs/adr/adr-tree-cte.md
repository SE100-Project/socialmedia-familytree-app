# ADR-0002: Truy vấn cây gia phả bằng PostgreSQL Recursive CTE (`WITH RECURSIVE`)

- **Mã task:** B3-00 (nhánh `spike/tree-cte`)
- **Trạng thái:** Đã kiểm chứng thực nghiệm — Đề xuất áp dụng
- **Liên quan:** `docs/adr/0001-tech-stack.md`, `apps/api/prisma/schema.prisma`, `apps/api/scripts/spike-tree-cte.ts`, yêu cầu **NFR-03**

---

## 1. Bối cảnh và yêu cầu (NFR-03)

Hệ thống Mạng xã hội cây gia phả dòng họ (NestJS 11, Prisma 6, PostgreSQL 16) cần phục vụ cây phả hệ quy mô tới **~5.000 hồ sơ thành viên**, trải dài **≥ 5–6 thế hệ**, có đồng thời quan hệ cha/mẹ–con (`PARENT_CHILD`) và vợ–chồng (`SPOUSE`), với thời gian phản hồi mượt cho giao diện cây (`@xyflow/react`, UC-16).

Prisma ORM không hỗ trợ biểu diễn truy vấn đệ quy trực tiếp qua Query Builder. Do đó nhóm cần kiểm chứng thực nghiệm hướng tiếp cận `WITH RECURSIVE` thông qua `prisma.$queryRaw` trên lược đồ thực tế của dự án:

| Thực thể         | Model Prisma / Bảng DB              | Cột chính dùng cho truy vấn cây                                          |
| ---------------- | ----------------------------------- | ------------------------------------------------------------------------ |
| Dòng họ          | `Clan` (`"Clan"`)                   | `id`, `clanCode`, `name`                                                 |
| Chi              | `Branch` (`"Branch"`)               | `id`, `clanId`, `name`                                                   |
| Hồ sơ thành viên | `MemberProfile` (`"MemberProfile"`) | `id`, `clanId`, `branchId`, `fullName`, `gender`, `status`, `generation` |
| Quan hệ phả hệ   | `Relationship` (`"Relationship"`)   | `id`, `type` (`PARENT_CHILD` \| `SPOUSE`), `fromId`, `toId`, `active`    |

> **Lưu ý hiện trạng schema (`public`):** Bảng `"Relationship"` hiện có `UNIQUE ("type", "fromId", "toId")`, index `"Relationship_fromId_idx"`, `"Relationship_toId_idx"`, và trigger `trg_relationship_no_cycle` (`BEFORE INSERT OR UPDATE` dùng `pg_advisory_xact_lock(hashtext(clanId))`) chống vòng tổ tiên.

---

## 2. Câu truy vấn SQL tối ưu

### 2.1. Truy vấn chuẩn lấy hậu duệ chống vòng lặp (`path` + `ANY(path)`)

```sql
WITH RECURSIVE descendants AS (
  -- Anchor: nút gốc (depth = 0)
  SELECT
    m.id,
    0 AS depth,
    NULL::text AS "parentId",
    ARRAY[m.id] AS path
  FROM "MemberProfile" m
  WHERE m.id = $1            -- rootId
    AND m."clanId" = $2      -- clanId
    AND m.status <> 'REMOVED'::"MemberStatus"

  UNION ALL

  -- Recursive step: chỉ chạm bảng Relationship + kiểm tra vòng lặp bằng path
  SELECT
    r."toId" AS id,
    d.depth + 1 AS depth,
    d.id AS "parentId",
    d.path || r."toId" AS path
  FROM "Relationship" r
  INNER JOIN descendants d
    ON r."fromId" = d.id
  WHERE r.type = 'PARENT_CHILD'::"RelationType"
    AND r.active = true
    AND d.depth < $3         -- maxDepth (N)
    AND NOT (r."toId" = ANY(d.path))
),
unique_descendants AS (
  -- Khử trùng lặp nếu cây có quan hệ hôn nhân cận huyết (DAG diamond)
  SELECT DISTINCT ON (id)
    id,
    depth,
    "parentId"
  FROM descendants
  ORDER BY id, depth ASC
)
SELECT
  m.id,
  m."branchId",
  m."fullName",
  m.gender::text AS gender,
  m.status::text AS status,
  m.generation,
  ud.depth,
  ud."parentId"
FROM unique_descendants ud
INNER JOIN "MemberProfile" m
  ON m.id = ud.id
WHERE m."clanId" = $2
  AND m.status <> 'REMOVED'::"MemberStatus"
ORDER BY ud.depth ASC, m.generation ASC, m."fullName" ASC;
```

### 2.2. Biến thể dựng cây con kèm vợ/chồng cho UI (`Subtree + Spouse`)

Khi render cây gia phả trên UI (`UC-16`), ngoài hậu duệ cần kèm luôn hồ sơ vợ/chồng (`SPOUSE`) trong cùng một round-trip DB:

```sql
WITH RECURSIVE descendants AS (
  SELECT
    m.id,
    0 AS depth,
    NULL::text AS "parentId",
    ARRAY[m.id] AS path
  FROM "MemberProfile" m
  WHERE m.id = $1
    AND m."clanId" = $2
    AND m.status <> 'REMOVED'::"MemberStatus"

  UNION ALL

  SELECT
    r."toId" AS id,
    d.depth + 1 AS depth,
    d.id AS "parentId",
    d.path || r."toId" AS path
  FROM "Relationship" r
  INNER JOIN descendants d
    ON r."fromId" = d.id
  WHERE r.type = 'PARENT_CHILD'::"RelationType"
    AND r.active = true
    AND d.depth < $3
    AND NOT (r."toId" = ANY(d.path))
),
unique_descendants AS (
  SELECT DISTINCT ON (id) id, depth, "parentId"
  FROM descendants
  ORDER BY id, depth ASC
),
spouse_links AS (
  SELECT
    CASE WHEN r."fromId" = ud.id THEN r."toId" ELSE r."fromId" END AS "spouseId",
    ud.id AS "partnerId",
    ud.depth
  FROM "Relationship" r
  INNER JOIN unique_descendants ud
    ON r."fromId" = ud.id OR r."toId" = ud.id
  WHERE r.type = 'SPOUSE'::"RelationType"
    AND r.active = true
),
all_nodes AS (
  SELECT id, depth, "parentId", false AS "isSpouse", NULL::text AS "partnerId"
  FROM unique_descendants
  UNION ALL
  SELECT sl."spouseId" AS id, sl.depth, NULL::text AS "parentId", true AS "isSpouse", sl."partnerId"
  FROM spouse_links sl
  WHERE NOT EXISTS (
    SELECT 1 FROM unique_descendants ud WHERE ud.id = sl."spouseId"
  )
)
SELECT
  m.id,
  m."branchId",
  m."fullName",
  m.gender::text AS gender,
  m.status::text AS status,
  m.generation,
  an.depth,
  an."parentId",
  an."isSpouse",
  an."partnerId"
FROM all_nodes an
INNER JOIN "MemberProfile" m
  ON m.id = an.id
WHERE m."clanId" = $2
  AND m.status <> 'REMOVED'::"MemberStatus"
ORDER BY an.depth ASC, an."isSpouse" ASC, m.generation ASC, m."fullName" ASC;
```

**Điểm tối ưu chính:**

1. **Giữ vòng đệ quy gọn nhẹ:** Chỉ đọc `"Relationship"` trong bước đệ quy để tận dụng composite index `"Relationship_type_fromId_toId_key"`, tránh join `"MemberProfile"` lặp lại ở mỗi tầng.
2. **Chống vòng lặp 2 tầng:** Dùng `ARRAY[m.id]` và `NOT (r."toId" = ANY(d.path))` + chặn độ sâu `d.depth < $maxDepth` ngay trong CTE, song song với trigger `trg_relationship_no_cycle` ở DB.
3. **Không truyền cột `path` ra ngoài nếu không cần:** Chỉ dùng `path` bên trong CTE; bỏ `path` khỏi `SELECT` cuối giúp giảm đáng kể kích thước payload khi trả 3.500–5.000 nút.

---

## 3. Kết quả đo đạc thực nghiệm

### Môi trường đo

- **Script:** `node apps/api/scripts/spike-tree-cte.ts --scales=1000,5000 --runs=10 --depth=10`
- **Database:** PostgreSQL 16 (`postgres:16-alpine` trong Docker Desktop, Windows), đã chạy đầy đủ migration Prisma và `ANALYZE` sau khi nạp dữ liệu.
- **Cấu trúc dữ liệu giả lập:** 1 `Clan`, 4 `Branch`, **7 thế hệ** (G1 → G7), có cả `PARENT_CHILD` (từ cả cha và mẹ tới con) và `SPOUSE`.
- **Cách đo:** 1 lần chạy cold + 10 lần chạy warm nối tiếp qua `prisma.$queryRaw` (bao gồm cả chi phí TCP round-trip và Prisma deserialize JSON).

### Bảng tổng hợp thời gian thực thi (ms)

| Quy mô dữ liệu                                                                  | Bài test (`prisma.$queryRaw`)        | Số dòng trả về | Cold (ms) | Min (ms) |   P50 (ms) | Avg (ms) | P95 (ms) | Max (ms) |
| ------------------------------------------------------------------------------- | ------------------------------------ | -------------: | --------: | -------: | ---------: | -------: | -------: | -------: |
| **1.000 hồ sơ** (7 thế hệ, 1.511 quan hệ: 1.174 `PARENT_CHILD`, 337 `SPOUSE`)   | CTE Hậu duệ (`depth <= 10`)          |            663 |     33.09 |    20.01 |  **21.54** |    21.92 |    25.38 |    25.38 |
|                                                                                 | CTE Hậu duệ (`depth <= 3`)           |             57 |      4.44 |     3.38 |   **4.14** |     4.06 |     4.63 |     4.63 |
|                                                                                 | CTE Subtree + Spouse (`depth <= 10`) |          1.000 |     28.74 |    24.69 |  **25.83** |    25.95 |    27.57 |    27.57 |
|                                                                                 | CTE Subtree + Spouse (`depth <= 3`)  |            104 |      6.49 |     4.83 |   **5.42** |     5.64 |     6.95 |     6.95 |
| **5.000 hồ sơ** (7 thế hệ, 7.496 quan hệ: 5.999 `PARENT_CHILD`, 1.497 `SPOUSE`) | CTE Hậu duệ (`depth <= 10`)          |          3.503 |    118.13 |    93.94 |  **99.64** |   105.19 |   130.08 |   130.08 |
|                                                                                 | CTE Hậu duệ (`depth <= 3`)           |            105 |      7.01 |     4.74 |   **5.70** |     5.62 |     6.47 |     6.47 |
|                                                                                 | CTE Subtree + Spouse (`depth <= 10`) |          5.000 |    137.07 |   121.45 | **126.08** |   145.86 |   230.65 |   230.65 |
|                                                                                 | CTE Subtree + Spouse (`depth <= 3`)  |            191 |     10.72 |     8.79 |   **9.59** |     9.60 |    10.67 |    10.67 |

### Phân tích `EXPLAIN (ANALYZE, BUFFERS)` (server-side PostgreSQL)

- **Mốc 1.000 hồ sơ (toàn cây 663 hậu duệ):**
  - `Planning Time: 0.524 ms` | `Execution Time: 9.011 ms` (`Recursive Union: 4.191 ms`, `shared hit=2324`).
- **Mốc 5.000 hồ sơ (toàn cây 3.503 hậu duệ):**
  - `Planning Time: 0.586 ms` | `Execution Time: 52.813 ms` (`Recursive Union: 26.880 ms`, `shared hit=14150`).
  - Planner tự chọn `Bitmap Index Scan` trên `"Relationship_type_fromId_toId_key"` (`(type, fromId, toId)`) kết hợp `Bitmap Heap Scan` (`exact=3484` blocks) để kiểm tra `r.active = true`.
  - Phần chênh lệch giữa ~53 ms trên PostgreSQL và ~100–126 ms ở tầng ứng dụng chủ yếu đến từ chi phí truyền và deserialize 3.503–5.000 bản ghi qua Prisma.

---

## 4. Kết luận kiến trúc (đáp ứng NFR-03)

1. **Chốt sử dụng PostgreSQL `WITH RECURSIVE` qua `prisma.$queryRaw`:**
   - Ở quy mô tối đa của bản đầu (**5.000 hồ sơ, 7 thế hệ**), ngay cả khi tải **toàn bộ cây** từ thủy tổ (`depth <= 10`, 5.000 nút), thời gian thực thi trên PostgreSQL chỉ **~53 ms** và end-to-end qua Prisma chỉ **~100–126 ms (p50)**.
   - Khi tải theo nhánh/vùng (`depth <= 3`), thời gian end-to-end chỉ còn **~5.7–9.6 ms (p50)** — hoàn toàn đáp ứng NFR-03 mà **không cần** thêm bảng trung gian Closure Table, Nested Set hay cơ sở dữ liệu đồ thị ngoài (Neo4j).

2. **Chiến lược tải theo nhánh cho UI & API (`tree` module):**
   - Endpoint mặc định của `UC-16` nên nhận `rootId` và `depth` (mặc định `depth = 3` hoặc `4`, có giới hạn trần hợp lý như `maxDepth <= 15`) để giữ response < 15 ms và tránh làm nghẽn layout React Flow (`@xyflow/react`) khi vẽ hàng nghìn node cùng lúc.
   - Luôn tách logic truy vấn CTE vào một Repository/Service chuyên biệt trong module `tree` thay vì gọi `$queryRaw` rải rác trong controller.

3. **Các cải tiến nên áp dụng khi triển khai module `tree`:**
   - **Partial covering index (tùy chọn khi phình dữ liệu):** Thêm migration tạo index:
     ```sql
     CREATE INDEX IF NOT EXISTS "Relationship_active_parent_child_from_idx"
       ON "Relationship"("fromId") INCLUDE ("toId")
       WHERE active = true AND type = 'PARENT_CHILD';
     ```
     để chuyển `Bitmap Heap Scan` thành `Index-Only Scan`, giảm `shared hit` từ ~14.000 blocks xuống mức tối thiểu.
   - **Quản lý quan hệ khi xóa mềm (`REMOVED`):** Vì bước đệ quy tối ưu chỉ đọc bảng `"Relationship"` (không join `"MemberProfile"` trong mỗi vòng lặp), nghiệp vụ đánh dấu `MemberStatus = 'REMOVED'` cần cập nhật `active = false` cho các cạnh `Relationship` liên quan (hoặc giữ node dạng ẩn danh nếu cần bảo toàn cầu nối thế hệ).
   - **Kiểm soát vòng lặp:** Luôn giữ `NOT (r."toId" = ANY(d.path))` và `d.depth < $maxDepth` trong mọi câu CTE phả hệ (cả chiều xuôi hậu duệ và chiều ngược tổ tiên).
