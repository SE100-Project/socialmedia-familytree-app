# ADR-0003: Thiết kế truy vấn Recursive CTE, kết quả benchmark và chiến lược tối ưu index cho cây gia phả

- **Mã task:** B3-00 (NFR-03) — nhánh `spike/tree-cte`
- **Trạng thái:** Đã kiểm chứng thực nghiệm — Chấp thuận áp dụng
- **Liên quan:** `docs/adr/0001-tech-stack.md`, `docs/adr/0002-account-profile-link-and-roles.md`, `docs/adr/adr-tree-cte.md`, `apps/api/prisma/schema.prisma`, `scripts/benchmark-tree-cte.ts`

---

## 1. Bối cảnh

Theo [ADR-0001](./0001-tech-stack.md), hệ thống sử dụng **NestJS 11 + Prisma 6 + PostgreSQL 16** để quản lý cây gia phả dòng họ quy mô tới **~5.000 hồ sơ**, trải dài **≥ 5 thế hệ**, bao gồm cả quan hệ cha/mẹ–con (`PARENT_CHILD`) và vợ–chồng (`SPOUSE`).

Kế thừa đề xuất ban đầu tại [adr-tree-cte.md](./adr-tree-cte.md) và tuân thủ nguyên tắc lọc theo `clanId` tại [ADR-0002](./0002-account-profile-link-and-roles.md), ADR này chuẩn hoá thiết kế câu truy vấn PostgreSQL Recursive CTE qua `prisma.$queryRaw`, cung cấp harness benchmark tất định độc lập tại `scripts/benchmark-tree-cte.ts`, ghi nhận số đo thực tế theo nhiều độ sâu (`depth = 3`, `5`, toàn bộ cây) và chốt kết luận về index.

### Bảng dữ liệu tham gia (theo `apps/api/prisma/schema.prisma`)

| Model Prisma    | Bảng PostgreSQL   | Cột sử dụng trong CTE                                                          | Index / Ràng buộc hiện có                                                                                    |
| --------------- | ----------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `MemberProfile` | `"MemberProfile"` | `id`, `"clanId"`, `"branchId"`, `"fullName"`, `gender`, `status`, `generation` | `PRIMARY KEY (id)`, `INDEX ("clanId", "fullName")`, `INDEX ("branchId")`                                     |
| `Relationship`  | `"Relationship"`  | `id`, `type` (`PARENT_CHILD` \| `SPOUSE`), `"fromId"`, `"toId"`, `active`      | `UNIQUE (type, "fromId", "toId")`, `INDEX ("fromId")`, `INDEX ("toId")`, trigger `trg_relationship_no_cycle` |

---

## 2. Thiết kế câu truy vấn PostgreSQL Recursive CTE (`prisma.$queryRaw`)

### 2.1. Truy vấn hậu duệ từ nút gốc bất kỳ (có `maxDepth` và mảng `path` chống vòng lặp)

```sql
WITH RECURSIVE descendants AS (
  -- Anchor: bắt đầu từ nút gốc bất kỳ thuộc đúng clanId và chưa bị xoá mềm
  SELECT
    m.id,
    0 AS depth,
    NULL::text AS "parentId",
    ARRAY[m.id]::text[] AS path
  FROM "MemberProfile" m
  WHERE m.id = $1            -- rootId (bất kỳ nút nào: thủy tổ hoặc trưởng chi)
    AND m."clanId" = $2      -- clanId (bắt buộc theo ADR-0002)
    AND m.status <> 'REMOVED'::"MemberStatus"

  UNION ALL

  -- Recursive step: chỉ đọc bảng "Relationship", chặn độ sâu và chống vòng lặp bằng path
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
    AND d.depth < $3         -- maxDepth (tham số hoá)
    AND NOT (r."toId" = ANY(d.path))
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
  m."fullName",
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
  AND m.status <> 'REMOVED'::"MemberStatus"
ORDER BY ud.depth ASC, m.generation ASC, m."fullName" ASC;
```

### 2.2. Các điểm thiết kế cốt lõi

1. **Chống vòng lặp vô hạn 2 tầng (Defense-in-Depth):**
   - Tầng DB (ghi): trigger `trg_relationship_no_cycle` chặn tạo cạnh vòng khi `INSERT`/`UPDATE`.
   - Tầng truy vấn (đọc): mảng `path TEXT[]` (`ARRAY[m.id]::text[]` + `d.path || r."toId"`) kết hợp `NOT (r."toId" = ANY(d.path))` và giới hạn `d.depth < $3` đảm bảo truy vấn luôn dừng kể cả khi dữ liệu lịch sử hoặc thao tác bulk-import bỏ qua trigger.
2. **Tách bước đệ quy khỏi `"MemberProfile"`:**
   - Phần `UNION ALL` chỉ quét `"Relationship"` theo cặp `(type, "fromId")`, tận dụng trực tiếp unique index `"Relationship_type_fromId_toId_key"`.
   - Chỉ `JOIN "MemberProfile"` đúng một lần sau khi đã khử trùng lặp bằng `DISTINCT ON (id)`.
3. **Mở rộng lấy kèm vợ/chồng (`SPOUSE`) cho UI (UC-16):**
   - Trong cùng 1 round-trip DB, CTE `spouse_links` nối thêm các cạnh `type = 'SPOUSE' AND active = true` gắn với tập `unique_descendants` (xem `querySubtreeWithSpousesCte` trong `scripts/benchmark-tree-cte.ts`).
   - Trên API production, nên bỏ cột `path` khỏi `SELECT` cuối nếu client không cần để giảm dung lượng JSON trả về.

---

## 3. Kết quả benchmark thực tế

### 3.1. Môi trường & cấu hình đo

- **Script:** `node scripts/benchmark-tree-cte.ts --scales=1000,5000 --depths=3,5,20 --runs=15 --warmup=2 --explain --verify-cycle`
- **Database:** PostgreSQL `16.16` (`postgres:16-alpine` trong Docker Desktop trên Windows x64), đã áp đủ 5 migration Prisma và chạy `ANALYZE` sau khi nạp dữ liệu.
- **Runtime:** Node.js `v24.16.0`, Prisma Client `6.19.3`.
- **Cô lập dữ liệu:** Mỗi mốc đo tự tạo 1 dòng họ test riêng (`clanCode = BENCH_TREE_CTE_*`, 4 chi, **7 thế hệ** G1 → G7, PRNG tất định `seed=20260316`) và tự động xoá sạch trong khối `finally` — không chạm dữ liệu dev.
- **Phương pháp đo:** 1 lần chạy nguội (`cold`), 2 lần `warm-up`, sau đó lấy mẫu **15 lần chạy liên tiếp** qua `prisma.$queryRaw` (đo end-to-end bao gồm cả TCP round-trip và deserialize của Prisma).

### 3.2. Phân bổ dữ liệu giả lập

- **Mốc 1.000 hồ sơ** (nạp trong `594.8 ms`): `1.000 MemberProfile`, `1.511 Relationship` (`1.174 PARENT_CHILD`, `337 SPOUSE`), 7 thế hệ (`G1:1+1sp, G2:4+4sp, G3:13+11sp, G4:39+31sp, G5:104+78sp, G6:218+142sp, G7:284+70sp`).
- **Mốc 5.000 hồ sơ** (nạp trong `2.371.0 ms`): `5.000 MemberProfile`, `7.496 Relationship` (`5.999 PARENT_CHILD`, `1.497 SPOUSE`), 7 thế hệ (`G1:1+1sp, G2:4+4sp, G3:20+17sp, G4:80+64sp, G5:301+226sp, G6:1028+668sp, G7:2069+517sp`).

### 3.3. Bảng số đo end-to-end qua `prisma.$queryRaw` (ms)

| Quy mô          | Kịch bản truy vấn                                | Số dòng | Max depth thực tế | Cold (ms) | Min (ms) | **P50 (ms)** | Avg (ms) | **P95 (ms)** | Max (ms) |
| --------------- | ------------------------------------------------ | ------: | ----------------: | --------: | -------: | -----------: | -------: | -----------: | -------: |
| **1.000 hồ sơ** | Descendants CTE (`depth <= 3`)                   |      57 |                 3 |     11.98 |     2.99 |     **3.92** |     4.16 |     **6.47** |     6.47 |
| (7 thế hệ)      | Descendants CTE (`depth <= 5`)                   |     379 |                 5 |     12.19 |     7.35 |    **11.38** |    11.29 |    **15.53** |    15.53 |
|                 | Descendants CTE (toàn cây, `depth <= 20`)        |     663 |                 6 |     23.84 |    15.29 |    **19.14** |    19.39 |    **22.65** |    22.65 |
|                 | Subtree + Spouse CTE (`depth <= 3`)              |     104 |                 3 |     13.72 |     4.91 |     **6.73** |     6.67 |     **8.22** |     8.22 |
|                 | Subtree + Spouse CTE (`depth <= 5`)              |     646 |                 5 |     22.01 |    19.52 |    **22.29** |    22.52 |    **25.80** |    25.80 |
|                 | Subtree + Spouse CTE (toàn cây, `depth <= 20`)   |   1.000 |                 6 |     37.97 |    28.19 |    **33.99** |    35.34 |    **51.74** |    51.74 |
|                 | Branch root CTE (nút gốc Chi 1 — G2, toàn nhánh) |     204 |                 5 |      8.80 |     5.27 |     **7.09** |     7.21 |    **10.73** |    10.73 |
| **5.000 hồ sơ** | Descendants CTE (`depth <= 3`)                   |     105 |                 3 |     14.62 |     4.13 |     **6.04** |     5.92 |    **10.03** |    10.03 |
| (7 thế hệ)      | Descendants CTE (`depth <= 5`)                   |   1.434 |                 5 |     45.86 |    28.27 |    **35.07** |    35.27 |    **45.98** |    45.98 |
|                 | Descendants CTE (toàn cây, `depth <= 20`)        |   3.503 |                 6 |     88.78 |    69.71 |    **81.49** |    80.18 |    **92.50** |    92.50 |
|                 | Subtree + Spouse CTE (`depth <= 3`)              |     191 |                 3 |     10.66 |     5.83 |     **9.38** |    10.00 |    **19.82** |    19.82 |
|                 | Subtree + Spouse CTE (`depth <= 5`)              |   2.414 |                 5 |     45.94 |    41.82 |    **45.49** |    46.34 |    **53.11** |    53.11 |
|                 | Subtree + Spouse CTE (toàn cây, `depth <= 20`)   |   5.000 |                 6 |    100.73 |    85.08 |    **91.94** |    93.91 |   **110.66** |   110.66 |
|                 | Branch root CTE (nút gốc Chi 1 — G2, toàn nhánh) |     886 |                 5 |     25.74 |    18.84 |    **27.23** |    26.42 |    **31.11** |    31.11 |

### 3.4. Kiểm chứng tính đúng đắn & chống vòng lặp

- **Độ chính xác đường dẫn `path`:** `invalidPaths = 0` trên cả 2 mốc (`663/663` và `3.503/3.503` nút duy nhất).
- **Kiểm chứng cạnh vòng thực tế (`--verify-cycle`):** Mở transaction, tạm tắt `trg_relationship_no_cycle` cục bộ trong transaction, chèn cạnh ngược từ nút lá thế hệ 7 về thủy tổ (`G7 → G1`), chạy CTE với `maxDepth = 20`, rồi `ROLLBACK`:
  - Mốc 1.000 hồ sơ: `passed=true`, trả đúng `663/663` nút duy nhất trong `22.33 ms`, không lặp vô hạn.
  - Mốc 5.000 hồ sơ: `passed=true`, trả đúng `3.503/3.503` nút duy nhất trong `57.56 ms`, không lặp vô hạn.

### 3.5. Phân tích kế hoạch thực thi `EXPLAIN (ANALYZE, BUFFERS)` (server-side PostgreSQL)

| Quy mô          | Độ sâu        | Số dòng | Planning Time | Execution Time | Recursive Union | Buffers (`shared hit`) | Index được planner chọn                                    |
| --------------- | ------------- | ------: | ------------: | -------------: | --------------: | ---------------------: | ---------------------------------------------------------- |
| **1.000 hồ sơ** | `depth <= 3`  |      57 |      0.741 ms |   **1.919 ms** |        0.321 ms |                    401 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |
|                 | `depth <= 5`  |     379 |      0.507 ms |   **4.734 ms** |        1.447 ms |                  1.152 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |
|                 | `depth <= 20` |     663 |      0.368 ms |   **6.855 ms** |        2.712 ms |                  2.944 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |
| **5.000 hồ sơ** | `depth <= 3`  |     105 |      0.386 ms |   **2.180 ms** |        0.260 ms |                    474 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |
|                 | `depth <= 5`  |   1.434 |      0.301 ms |  **19.052 ms** |        4.545 ms |                  2.946 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |
|                 | `depth <= 20` |   3.503 |      0.298 ms |  **39.382 ms** |       14.754 ms |                 14.308 | `MemberProfile_pkey` + `Relationship_type_fromId_toId_key` |

**Nhận xét từ query plan:**

1. Ở cả 2 mốc 1.000 và 5.000 hồ sơ, planner PostgreSQL 16 tự động chọn `Index Scan using "Relationship_type_fromId_toId_key"` với điều kiện `Index Cond: ((type = 'PARENT_CHILD') AND ("fromId" = d.id))` (chi phí trung bình ~0.003 ms/lần tra cứu).
2. Chi phí chênh lệch giữa `39.38 ms` trên PostgreSQL và `~81.5 ms` p50 ở ứng dụng (mốc 5.000 hồ sơ toàn cây) chủ yếu đến từ truyền tải và deserialize `3.503` bản ghi kèm mảng `path` qua Prisma.
3. Trong bảng `"Relationship"`, do cột `active` không nằm trong `"Relationship_type_fromId_toId_key"`, PostgreSQL phải truy cập heap pages để kiểm tra `Filter: (active AND ("toId" <> ALL (d.path)))` — đây là nguyên nhân `shared hit` tăng lên `14.000` blocks khi duyệt toàn bộ 3.503 nút ở mốc 5.000.

---

## 4. Kết luận & chiến lược tối ưu index

### 4.1. Quyết định kiến trúc (đáp ứng NFR-03)

1. **Áp dụng PostgreSQL Recursive CTE (`WITH RECURSIVE`) qua `prisma.$queryRaw`** làm giải pháp chính thức cho truy vấn cây gia phả trong module `tree` (UC-16). Không cần bảng phụ Closure Table / Nested Set hay Graph DB ngoài.
2. **Chiến lược tải phân tầng cho API & Frontend (`@xyflow/react`):**
   - Tham số mặc định `maxDepth = 3` hoặc `4` khi mở màn hình cây gia phả giúp thời gian truy vấn giữ ở mức **~4–10 ms (p50)** ngay cả ở quy mô 5.000 hồ sơ; hỗ trợ mở rộng nhánh con theo nút gốc bất kỳ (`rootId` của từng chi tốn chỉ **~7–27 ms p50**).
   - Giới hạn trần `maxDepth` (ví dụ tối đa `15` hoặc `20`) ở DTO validation của NestJS để tránh request bất thường.
3. **Đảm bảo tính nhất quán khi xoá mềm (`REMOVED`):**
   - Vì bước đệ quy chỉ đọc `"Relationship"`, khi chuyển `MemberProfile.status = 'REMOVED'` cần đồng bộ `Relationship.active = false` (hoặc hiển thị nút ẩn danh nếu cần giữ cầu nối thế hệ).

### 4.2. Kết luận về tối ưu Index

- **Chưa cần thêm migration tạo index mới ở giai đoạn hiện tại (quy mô 1.000–5.000 hồ sơ):**
  - Bộ index mặc định từ `schema.prisma` (`"MemberProfile_pkey"`, `"Relationship_type_fromId_toId_key"`, `"Relationship_fromId_idx"`, `"Relationship_toId_idx"`) đã mang lại p95 **< 16 ms** (`depth <= 5` ở 1.000 hồ sơ), **< 54 ms** (`depth <= 5` ở 5.000 hồ sơ) và **~92–111 ms** ngay cả khi quét toàn bộ 5.000 hồ sơ.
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
