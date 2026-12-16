# ADR-0003: Thiết kế truy vấn Recursive CTE, kết quả benchmark và chiến lược tối ưu index cho cây gia phả

- **Mã task:** B3-00 (NFR-03) — nhánh `spike/tree-cte`
- **Trạng thái:** Đã kiểm chứng thực nghiệm — Chấp thuận áp dụng (thay thế hoàn toàn bản spike nháp ban đầu của B3-00)
- **Liên quan:** `docs/adr/0001-tech-stack.md`, `docs/adr/0002-account-profile-link-and-roles.md`, `apps/api/prisma/schema.prisma`, `scripts/benchmark-tree-cte.ts`

---

## 1. Bối cảnh

Theo [ADR-0001](./0001-tech-stack.md), hệ thống sử dụng **NestJS 11 + Prisma 6 + PostgreSQL 16** để quản lý cây gia phả dòng họ quy mô tới **~5.000 hồ sơ**, trải dài **≥ 5 thế hệ**, bao gồm cả quan hệ cha/mẹ–con (`PARENT_CHILD`) và vợ–chồng (`SPOUSE`).

Tuân thủ nguyên tắc cô lập dòng họ theo `clanId` tại [ADR-0002](./0002-account-profile-link-and-roles.md) và quy tắc bảo toàn cấu trúc cây khi xoá mềm (**BR-13**), ADR này chuẩn hoá thiết kế câu truy vấn PostgreSQL Recursive CTE qua `prisma.$queryRaw` (thay thế bản spike nháp ban đầu của `B3-00`), cung cấp harness benchmark tất định độc lập tại `scripts/benchmark-tree-cte.ts`, ghi nhận số đo thực tế theo nhiều độ sâu (`depth = 3`, `5`, toàn bộ cây) và chốt kết luận về index.

### Bảng dữ liệu tham gia (theo `apps/api/prisma/schema.prisma`)

| Model Prisma    | Bảng PostgreSQL   | Cột sử dụng trong CTE                                                          | Index / Ràng buộc hiện có                                                                                    |
| --------------- | ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `MemberProfile` | `"MemberProfile"` | `id`, `"clanId"`, `"branchId"`, `"fullName"`, `gender`, `status`, `generation` | `PRIMARY KEY (id)`, `INDEX ("clanId", "fullName")`, `INDEX ("branchId")`                                     |
| `Relationship`  | `"Relationship"`  | `id`, `type` (`PARENT_CHILD` \| `SPOUSE`), `"fromId"`, `"toId"`, `active`      | `UNIQUE (type, "fromId", "toId")`, `INDEX ("fromId")`, `INDEX ("toId")`, trigger `trg_relationship_no_cycle` |

---

## 2. Thiết kế câu truy vấn PostgreSQL Recursive CTE (`prisma.$queryRaw`)

### 2.1. Truy vấn hậu duệ từ nút gốc bất kỳ (có `maxDepth`, cô lập `clanId`, tuân thủ BR-13 và chống vòng lặp bằng `path`)

```sql
WITH RECURSIVE descendants AS (
  -- Anchor: bắt đầu từ nút gốc bất kỳ thuộc đúng clanId.
  -- Theo BR-13, KHÔNG lọc m.status <> 'REMOVED' để bảo toàn cầu nối thế hệ.
  SELECT
    m.id,
    m."clanId" AS clan_id,
    0 AS depth,
    NULL::text AS "parentId",
    ARRAY[m.id]::text[] AS path
  FROM "MemberProfile" m
  WHERE m.id = $1            -- rootId (bất kỳ nút nào: thủy tổ hoặc trưởng chi)
    AND m."clanId" = $2      -- clanId (bắt buộc theo ADR-0002)

  UNION ALL

  -- Recursive step: kiểm tra biên dòng họ (c."clanId" = d.clan_id) ở từng bước nhảy,
  -- KHÔNG cắt nhánh tại nút REMOVED (BR-13), chặn độ sâu và chống vòng lặp bằng path.
  SELECT
    c.id AS id,
    c."clanId" AS clan_id,
    d.depth + 1 AS depth,
    d.id AS "parentId",
    d.path || c.id AS path
  FROM descendants d
  INNER JOIN "Relationship" r
    ON r."fromId" = d.id
   AND r.type = 'PARENT_CHILD'::"RelationType"
   AND r.active = true
  INNER JOIN "MemberProfile" c
    ON c.id = r."toId"
   AND c."clanId" = d.clan_id
  WHERE d.depth < $3         -- maxDepth (tham số hoá)
    AND NOT (c.id = ANY(d.path))
),
unique_descendants AS (
  -- Khử trùng lặp nếu xuất hiện nhiều đường đi tới cùng một hậu duệ (DAG / diamond)
  SELECT DISTINCT ON (id)
    id,
    depth,
    "parentId",
    path
  FROM descendants
  ORDER BY id, depth ASC
)
SELECT
  m.id,
  m."branchId",
  -- BR-13: giữ nguyên nút REMOVED và che tên thành 'Khuyết danh' ở tầng projection/service
  CASE
    WHEN m.status = 'REMOVED'::"MemberStatus" THEN 'Khuyết danh'
    ELSE m."fullName"
  END AS "fullName",
  m.gender::text AS gender,
  m.status::text AS status,
  m.generation,
  ud.depth,
  ud."parentId",
  ud.path
FROM unique_descendants ud
INNER JOIN "MemberProfile" m
  ON m.id = ud.id
WHERE m."clanId" = $2
ORDER BY ud.depth ASC, m.generation ASC, "fullName" ASC;
```

### 2.2. Các điểm thiết kế cốt lõi

1. **Bảo toàn nút xoá mềm (`REMOVED`) theo BR-13:**
   - Toàn bộ truy vấn (anchor, recursive step và `SELECT` cuối) **không lọc `status <> 'REMOVED'`** và giữ nguyên các cạnh `Relationship.active = true` gắn với hồ sơ `REMOVED` để tránh làm đứt gãy nhánh con cháu bên dưới và đảm bảo nhất quán với trigger DB `fn_check_ancestor_cycle`.
   - Việc ẩn danh hồ sơ `REMOVED` được thực hiện ở tầng projection/service (che `fullName` thành `"Khuyết danh"` và ẩn toàn bộ thông tin cá nhân như `gender`, `birthDate`, `deathDate`, `accountId` — đồng bộ với `TreeRepository.toNodes` ở B3-01 và `sanitizeTreeMember` trên FE `tree-api.ts`).
2. **Chống vòng lặp vô hạn 2 tầng (Defense-in-Depth):**
   - Tầng DB (ghi): trigger `trg_relationship_no_cycle` chặn tạo cạnh vòng khi `INSERT`/`UPDATE`.
   - Tầng truy vấn (đọc): mảng `path TEXT[]` (`ARRAY[m.id]::text[]` + `d.path || c.id`) kết hợp `NOT (c.id = ANY(d.path))` và giới hạn `d.depth < $3` đảm bảo truy vấn luôn dừng kể cả khi dữ liệu lịch sử hoặc thao tác bulk-import bỏ qua trigger.
3. **Cô lập dòng họ ở từng bước đệ quy và giữ WorkTable gọn nhẹ (đồng bộ `TreeRepository` ở B3-01):**
   - WorkTable của `descendants` chỉ mang các cột tối thiểu (`id`, `clan_id`, `depth`, `parentId`, `path`).
   - Bước đệ quy `INNER JOIN "MemberProfile" c ON c.id = r."toId" AND c."clanId" = d.clan_id` (tra cứu trực tiếp qua `MemberProfile_pkey`) để chặn tuyệt đối mọi cạnh chéo dòng họ ngay trong lúc duyệt (ADR-0002), sau đó mới khử trùng lặp bằng `DISTINCT ON (id)` và nạp đầy đủ cột hiển thị đúng một lần ở `SELECT` cuối.
4. **Mở rộng lấy kèm vợ/chồng (`SPOUSE`) và tách truy vấn `edges` cho UI (`UC-16` / `B3-02`):**
   - Trong CTE `spouse_links` (xem `querySubtreeWithSpousesCte` tại `scripts/benchmark-tree-cte.ts`), **tách điều kiện `OR` (`r."fromId" = ud.id OR r."toId" = ud.id`) thành `UNION ALL`** của hai nhánh `r."fromId" = ud.id` và `r."toId" = ud.id` để planner tận dụng được index trên cả hai chiều (`"Relationship_type_fromId_toId_key"` và `"Relationship_toId_idx"`).
   - Khi dựng payload đồ thị ở tầng `TreeService` (`B3-02`), cần **tách riêng truy vấn lấy danh sách `edges`** (`PARENT_CHILD` và `SPOUSE` với `active = true` nằm giữa tập `nodeIds` đã trả về) thay vì chỉ suy ra cạnh từ cột `parentId`/`partnerId` của `all_nodes`. Cách này tránh làm mất quan hệ `SPOUSE` giữa hai người cùng thuộc tập `unique_descendants` (vốn bị loại khỏi nhánh bổ sung `WHERE NOT EXISTS` trong `all_nodes`) cũng như giữ đủ cạnh cha và mẹ khi vẽ cây.
   - Trên API production, bỏ cột `path` khỏi `SELECT` cuối nếu client không cần để giảm dung lượng JSON trả về.

---

## 3. Kết quả benchmark thực tế

### 3.1. Môi trường & cấu hình đo

- **Script:** `node scripts/benchmark-tree-cte.ts --scales=1000,5000 --depths=3,5,20 --runs=15 --warmup=2 --explain --verify-cycle`
- **Database:** PostgreSQL `16.16` (`postgres:16-alpine` trong Docker Desktop trên Windows x64), đã áp đủ các migration Prisma và chạy `ANALYZE` sau khi nạp dữ liệu.
- **Runtime:** Node.js `v24.16.0`, Prisma Client `6.19.3`.
- **Cô lập dữ liệu:** Mỗi mốc đo tự tạo 1 dòng họ test riêng (`clanCode = BENCH_TREE_CTE_*`, 4 chi, **7 thế hệ** G1 → G7, PRNG tất định `seed=20260316`) và tự động xoá sạch trong khối `finally` — không chạm dữ liệu dev.
- **Phương pháp đo:** 1 lần chạy nguội (`cold`), 2 lần `warm-up`, sau đó lấy mẫu **15 lần chạy liên tiếp** qua `prisma.$queryRaw` (đo end-to-end bao gồm cả TCP round-trip và deserialize của Prisma).

### 3.2. Phân bổ dữ liệu giả lập

- **Mốc 1.000 hồ sơ** (nạp trong `1101.1 ms`): `1.000 MemberProfile`, `1.511 Relationship` (`1.174 PARENT_CHILD`, `337 SPOUSE`), 7 thế hệ (`G1:1+1sp, G2:4+4sp, G3:13+11sp, G4:39+31sp, G5:104+78sp, G6:218+142sp, G7:284+70sp`).
- **Mốc 5.000 hồ sơ** (nạp trong `8946.8 ms`): `5.000 MemberProfile`, `7.496 Relationship` (`5.999 PARENT_CHILD`, `1.497 SPOUSE`), 7 thế hệ (`G1:1+1sp, G2:4+4sp, G3:20+17sp, G4:80+64sp, G5:301+226sp, G6:1028+668sp, G7:2069+517sp`).

### 3.3. Bảng số đo end-to-end qua `prisma.$queryRaw` (ms)

| Quy mô          | Kịch bản truy vấn                                | Số dòng | Max depth thực tế | Cold (ms) | Min (ms) | **P50 (ms)** | Avg (ms) | **P95 (ms)** | Max (ms) |
| --------------- | ------------------------------------------------ | ------: | ----------------: | --------: | -------: | -----------: | -------: | -----------: | -------: |
| **1.000 hồ sơ** | Descendants CTE (`depth <= 3`)                   |      57 |                 3 |     15.17 |     3.94 |     **4.73** |     4.96 |     **6.73** |     6.73 |
| (7 thế hệ)      | Descendants CTE (`depth <= 5`)                   |     379 |                 5 |     14.80 |    13.47 |    **14.26** |    14.56 |    **16.63** |    16.63 |
|                 | Descendants CTE (toàn cây, `depth <= 20`)        |     663 |                 6 |     31.78 |    22.42 |    **26.24** |    28.44 |    **41.12** |    41.12 |
|                 | Subtree + Spouse CTE (`depth <= 3`)              |     104 |                 3 |     12.43 |     5.63 |     **6.14** |     6.75 |    **10.22** |    10.22 |
|                 | Subtree + Spouse CTE (`depth <= 5`)              |     646 |                 5 |     18.09 |    15.31 |    **16.64** |    16.92 |    **21.20** |    21.20 |
|                 | Subtree + Spouse CTE (toàn cây, `depth <= 20`)   |   1.000 |                 6 |     30.29 |    23.29 |    **27.90** |    27.97 |    **35.26** |    35.26 |
|                 | Branch root CTE (nút gốc Chi 1 — G2, toàn nhánh) |     204 |                 5 |      9.60 |     9.00 |     **9.66** |     9.90 |    **10.77** |    10.77 |
| **5.000 hồ sơ** | Descendants CTE (`depth <= 3`)                   |     105 |                 3 |     10.07 |     5.34 |     **6.02** |     6.10 |     **6.99** |     6.99 |
| (7 thế hệ)      | Descendants CTE (`depth <= 5`)                   |   1.434 |                 5 |     59.82 |    41.31 |    **47.57** |    47.55 |    **55.85** |    55.85 |
|                 | Descendants CTE (toàn cây, `depth <= 20`)        |   3.503 |                 6 |    113.57 |   109.46 |   **117.25** |   119.56 |   **143.73** |   143.73 |
|                 | Subtree + Spouse CTE (`depth <= 3`)              |     191 |                 3 |     12.27 |     7.03 |     **8.02** |     8.05 |     **8.97** |     8.97 |
|                 | Subtree + Spouse CTE (`depth <= 5`)              |   2.414 |                 5 |     66.42 |    55.73 |    **61.59** |    62.95 |    **73.73** |    73.73 |
|                 | Subtree + Spouse CTE (toàn cây, `depth <= 20`)   |   5.000 |                 6 |    131.42 |   119.52 |   **131.99** |   135.42 |   **161.79** |   161.79 |
|                 | Branch root CTE (nút gốc Chi 1 — G2, toàn nhánh) |     886 |                 5 |     30.42 |    25.11 |    **27.07** |    27.60 |    **30.84** |    30.84 |

### 3.4. Kiểm chứng tính đúng đắn & chống vòng lặp

- **Độ chính xác đường dẫn `path`:** `invalidPaths = 0` trên cả 2 mốc (`663/663` và `3.503/3.503` nút duy nhất).
- **Kiểm chứng cạnh vòng thực tế (`--verify-cycle`):** Mở transaction, tạm tắt `trg_relationship_no_cycle` cục bộ trong transaction, chèn cạnh ngược từ nút lá thế hệ sâu nhất trong phạm vi `maxDepth` về thủy tổ (`G7 → G1` ở `maxDepth = 20`), chạy CTE với cùng `maxDepth`, rồi `ROLLBACK` hoàn toàn (cờ `--verify-cycle` mặc định bị chặn nếu `DATABASE_URL` không trỏ tới `localhost`/`127.0.0.1`/`::1` trừ khi truyền `--allow-remote`, nhằm tránh giữ `ACCESS EXCLUSIVE` lock trên DB dùng chung):
  - Mốc 1.000 hồ sơ: `passed=true`, trả đúng `663/663` nút duy nhất trong `24.81 ms`, không lặp vô hạn.
  - Mốc 5.000 hồ sơ: `passed=true`, trả đúng `3.503/3.503` nút duy nhất trong `98.59 ms`, không lặp vô hạn.

### 3.5. Phân tích kế hoạch thực thi `EXPLAIN (ANALYZE, BUFFERS)` (server-side PostgreSQL)

| Quy mô          | Độ sâu        | Số dòng | Planning Time | Execution Time | Recursive Union | Buffers (`shared hit`) | Index được planner chọn                                                 |
| --------------- | ------------- | ------: | ------------: | -------------: | --------------: | ---------------------: | ----------------------------------------------------------------------- |
| **1.000 hồ sơ** | `depth <= 3`  |      57 |      1.807 ms |   **1.687 ms** |        0.553 ms |                    341 | `MemberProfile_pkey` + `Relationship_fromId_idx` (Bitmap Index Scan)    |
|                 | `depth <= 5`  |     379 |      0.938 ms |   **7.341 ms** |        3.428 ms |                  2.456 | `MemberProfile_pkey` + `Relationship_fromId_idx` (Bitmap Index Scan)    |
|                 | `depth <= 20` |     663 |      1.026 ms |  **14.855 ms** |        7.554 ms |                  5.305 | `MemberProfile_pkey` + `Relationship_fromId_idx` (Bitmap Index Scan)    |
| **5.000 hồ sơ** | `depth <= 3`  |     105 |      0.906 ms |   **2.116 ms** |        0.832 ms |                    793 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` (Index Scan) |
|                 | `depth <= 5`  |   1.434 |      0.824 ms |  **27.436 ms** |       10.223 ms |                 11.239 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` (Index Scan) |
|                 | `depth <= 20` |   3.503 |      0.774 ms |  **72.002 ms** |       29.889 ms |                 35.015 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` (Index Scan) |

**Nhận xét từ query plan:**

1. Ở mốc 5.000 hồ sơ, planner PostgreSQL 16 tự động chọn `Index Scan using "Relationship_type_fromId_toId_key"` với điều kiện `Index Cond: ((type = 'PARENT_CHILD') AND ("fromId" = d.id))` (chi phí trung bình ~0.003–0.004 ms/lần tra cứu), kết hợp `Index Scan using "MemberProfile_pkey"` (~0.002–0.004 ms/lần) để kiểm tra phòng thủ `c."clanId" = d.clan_id`. Ở mốc 1.000 hồ sơ, planner chọn `Bitmap Index Scan` trên `"Relationship_fromId_idx"` kết hợp `Hash Join` ở `SELECT` cuối vì bảng `"MemberProfile"` chỉ chiếm 50 pages.
2. Chi phí chênh lệch giữa `72.00 ms` trên PostgreSQL và `~117.25 ms` p50 ở ứng dụng (mốc 5.000 hồ sơ toàn cây) chủ yếu đến từ truyền tải và deserialize `3.503` bản ghi kèm mảng `path` qua Prisma.
3. Do cột `active` không nằm trong `"Relationship_type_fromId_toId_key"` và mỗi bước đệ quy tra cứu `"MemberProfile_pkey"` để xác thực `clanId`, `shared hit` đạt `35.015` blocks khi duyệt toàn bộ 3.503 nút ở mốc 5.000 nhưng toàn bộ vẫn nằm trong shared buffers với độ trễ tải thực tế `depth <= 3` chỉ ~2.1 ms trên DB (~6–8 ms end-to-end).

---

## 4. Kết luận & chiến lược tối ưu index

### 4.1. Quyết định kiến trúc (đáp ứng NFR-03)

1. **Áp dụng PostgreSQL Recursive CTE (`WITH RECURSIVE`) qua `prisma.$queryRaw`** làm giải pháp chính thức cho truy vấn cây gia phả trong module `tree` (UC-16). Không cần bảng phụ Closure Table / Nested Set hay Graph DB ngoài.
2. **Chiến lược tải phân tầng cho API & Frontend (`@xyflow/react`):**
   - Tham số mặc định `maxDepth = 3` hoặc `4` khi mở màn hình cây gia phả giúp thời gian truy vấn giữ ở mức **~4.7–8.0 ms (p50)** ngay cả ở quy mô 5.000 hồ sơ; hỗ trợ mở rộng nhánh con theo nút gốc bất kỳ (`rootId` của từng chi tốn chỉ **~9.7–27.1 ms p50**).
   - Giới hạn trần `maxDepth` (ví dụ tối đa `15` hoặc `20` ở DTO validation cho UI cây, và trần bảo vệ tại `TreeRepository`) để tránh request bất thường.
3. **Bảo toàn cấu trúc cây khi xoá mềm (`REMOVED`) theo BR-13:**
   - **Không** lọc `status <> 'REMOVED'` trong truy vấn CTE và **không** đồng bộ `Relationship.active = false` khi xoá mềm hồ sơ.
   - Toàn bộ hệ thống triển khai nhất quán theo **BR-13**: `ProfileService.applySoftDeleteInTx` chỉ chuyển `MemberProfile.status = 'REMOVED'` và giữ nguyên các cạnh phả hệ; `RelationshipService.applyDeactivateRelationshipInTx` chủ động chặn việc tắt quan hệ gắn với hồ sơ `REMOVED`; truy vấn CTE duyệt xuyên qua nút `REMOVED` để không làm đứt nhánh con cháu phía dưới; tầng projection/service (`TreeRepository.toNodes`, `TreeService` và FE `FamilyTreePage` / `tree-api.ts`) chịu trách nhiệm che toàn bộ thông tin cá nhân và hiển thị `"Khuyết danh"`.

### 4.2. Kết luận về tối ưu Index

- **Chưa cần thêm migration tạo index mới ở giai đoạn hiện tại (quy mô 1.000–5.000 hồ sơ):**
  - Bộ index mặc định từ `schema.prisma` (`"MemberProfile_pkey"`, `"Relationship_type_fromId_toId_key"`, `"Relationship_fromId_idx"`, `"Relationship_toId_idx"`) đã mang lại p95 **< 17 ms** (`depth <= 5` ở 1.000 hồ sơ), **< 74 ms** (`depth <= 5` ở 5.000 hồ sơ), **< 9 ms** (`depth <= 3` ở 5.000 hồ sơ) và **~117–132 ms p50** ngay cả khi quét toàn bộ 5.000 hồ sơ.
- **Lộ trình bổ sung index khi mở rộng đa dòng họ hoặc vượt ngưỡng > 50.000–100.000 hồ sơ:**
  - Bổ sung **partial covering index** cho chiều xuôi (hậu duệ) và chiều ngược (tổ tiên) để chuyển `Index Scan + Heap Filter` thành `Index-Only Scan`, giảm mạnh `shared hit`:
    ```sql
    CREATE INDEX CONCURRENTLY IF NOT EXISTS "Relationship_active_parent_child_from_idx"
      ON "Relationship" ("fromId") INCLUDE ("toId")
      WHERE active = true AND type = 'PARENT_CHILD';

    CREATE INDEX CONCURRENTLY IF NOT EXISTS "Relationship_active_parent_child_to_idx"
      ON "Relationship" ("toId") INCLUDE ("fromId")
      WHERE active = true AND type = 'PARENT_CHILD';
    ```
  - Bổ sung partial index trên `"Relationship"` cho `SPOUSE` (`WHERE active = true AND type = 'SPOUSE'`) nếu tần suất tải kèm vợ/chồng tăng cao trên nhiều dòng họ đồng thời.
