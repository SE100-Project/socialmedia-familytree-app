# ADR-0003: Benchmark Recursive CTE & tối ưu index cho cây gia phả (NFR-03)

- **Mã task:** B3-00 (nhánh `spike/tree-cte`)
- **Trạng thái:** Đã kiểm chứng thực nghiệm — Đề xuất áp dụng
- **Liên quan:** `docs/adr/0001-tech-stack.md`, `docs/adr/adr-tree-cte.md` (ADR-0002 — thiết kế câu truy vấn), `apps/api/prisma/schema.prisma`, `scripts/benchmark-tree-cte.ts`, yêu cầu **NFR-03**

> ADR này ghi lại **số đo thực tế** từ harness `scripts/benchmark-tree-cte.ts` cho các độ sâu 3/5/toàn bộ cây,
> đồng thời đưa ra kết luận về index. Thiết kế chi tiết câu truy vấn đã có ở `docs/adr/adr-tree-cte.md`.

## 1. Bối cảnh

- NFR-03 yêu cầu tải cây gia phả **~5.000 hồ sơ, ≥ 5 thế hệ** đủ nhanh cho UI tương tác 24/7.
- Cần một harness benchmark tất định để đo lại mỗi khi thay đổi query/index, thay vì đo tay.
- Truy vấn duyệt hậu duệ phải **luôn kết thúc** (dữ liệu có thể bị vòng do nhập tay/import).

## 2. Harness benchmark (`scripts/benchmark-tree-cte.ts`)

- Sinh **tất định** (PRNG `mulberry32`) 1 `Clan` + 2 `Branch` + N `MemberProfile` (mặc định 1.000) trải **7 thế hệ**,
  kèm quan hệ `PARENT_CHILD` và `SPOUSE`. Ánh xạ: `CHA_CON`/`ME_CON` → `PARENT_CHILD`, `VO_CHONG` → `SPOUSE`.
- Chạy CTE qua `prisma.$queryRaw` (dùng `Prisma.sql`, tham số hoá) tại **depth = 3, 5 và toàn bộ cây**;
  mỗi depth đo 1 lần nguội + warm-up + N lần, báo cáo trung vị/p95.
- Tách biệt dữ liệu dev: tạo clan `SPIKE-BENCH-*` rồi **tự xoá** khi xong (`--keep` để giữ).
- `--cycles=1` kiểm chứng chống vòng bằng cách chèn tạm cạnh ngược trong 1 transaction (tắt trigger rồi bật lại).
- `--explain` in `EXPLAIN (ANALYZE, BUFFERS)`.

Chạy: `node --experimental-strip-types scripts/benchmark-tree-cte.ts [--members=1000] [--generations=7] [--runs=5] [--explain]`.

## 3. Câu truy vấn CTE

```sql
WITH RECURSIVE tree AS (
  SELECT
    m."id"           AS id,
    m."fullName"     AS "fullName",
    m."gender"::text AS gender,
    m."generation"   AS generation,
    m."clanId"       AS clan_id,
    0::int           AS depth,
    ARRAY[m."id"]::text[] AS path              -- đường đi đã thăm
  FROM "MemberProfile" m
  WHERE m."id" = $1 AND m."clanId" = $2         -- gốc thuộc đúng dòng họ

  UNION ALL

  SELECT
    c."id", c."fullName", c."gender"::text, c."generation", c."clanId",
    t.depth + 1, t.path || c."id"
  FROM tree t
  JOIN "Relationship" r
    ON r."fromId" = t.id
   AND r."type" = 'PARENT_CHILD'
   AND r."active" = true
  JOIN "MemberProfile" c
    ON c."id" = r."toId"
   AND c."clanId" = t.clan_id                   -- chặn đi sang dòng họ khác
  WHERE t.depth < $3                             -- giới hạn độ sâu (maxDepth)
    AND NOT (c."id" = ANY(t.path))               -- chặn vòng lặp
)
SELECT id, "fullName", gender, generation, clan_id AS "clanId", depth
FROM tree
ORDER BY depth, "fullName";
```

- `UNION ALL` + `path TEXT[]`: mỗi nhánh mang theo đường đi, gặp lại hồ sơ đã thăm thì cắt ⇒ không lặp vô hạn.
- `t.depth < maxDepth`: chốt chặn thứ hai (độ sâu gốc = 0, con = 1, …).
- `clanId` lan truyền từ gốc ⇒ cách ly đúng dòng họ, kể cả khi dữ liệu quan hệ lỗi.
- `id` là `TEXT` trong schema nên `path` dùng `TEXT[]` (không phải `BIGINT[]`).

## 4. Số đo thực tế

Môi trường: PostgreSQL 16.16 (`postgres:16-alpine`, Docker Desktop trên Windows 11), `@prisma/client` 6.19.3, Node 24.16.
Số liệu Windows/Docker là **cận trên** so với Linux production.

| Hồ sơ | Thế hệ | Độ sâu      |        Dòng trả về |    Nguội |     Trung vị |      p95 |
| ----: | -----: | ----------- | -----------------: | -------: | -----------: | -------: |
| 1.000 |      7 | depth=3     |                 34 | 12,26 ms |  **4,14 ms** |  5,59 ms |
| 1.000 |      7 | depth=5     |                264 |  8,59 ms |  **7,11 ms** |  7,26 ms |
| 1.000 |      7 | toàn bộ cây |   736 (maxDepth 6) | 16,69 ms | **14,05 ms** | 14,72 ms |
| 5.000 |      7 | depth=3     |                 73 | 11,70 ms |  **4,53 ms** |  6,54 ms |
| 5.000 |      7 | depth=5     |              1.047 | 16,58 ms | **19,23 ms** | 20,50 ms |
| 5.000 |      7 | toàn bộ cây | 3.953 (maxDepth 6) | 78,27 ms | **62,88 ms** | 76,61 ms |

- "toàn bộ cây" = `maxDepth = generations` (7), đủ bao phủ 7 thế hệ (max depth thực = 6).
- Số dòng trả về = số **hồ sơ huyết thống** (dâu/rể không nằm trong kết quả đệ quy).
- Với ngưỡng tham chiếu tạm **p95 ≤ 300 ms**: **đạt**, kể cả 5.000 hồ sơ (76,61 ms ≈ 26 % ngưỡng).

## 5. Phân tích index (`EXPLAIN ANALYZE` — 1.000 hồ sơ, toàn bộ cây)

```
Recursive Union (actual time=0.023..5.515 rows=736)
  -> Index Scan using "MemberProfile_pkey" on "MemberProfile" m  (1 dòng gốc)
  -> Nested Loop (actual rows=105 loops=7)
       -> WorkTable Scan on tree t  (Filter: depth < 7)
       -> Bitmap Heap Scan on "Relationship" r
            Recheck Cond: ("fromId" = t.id)
            Filter: (active AND type = 'PARENT_CHILD')
            -> Bitmap Index Scan on "Relationship_fromId_idx"   (Index Cond: "fromId" = t.id)
       -> Index Scan using "MemberProfile_pkey" on "MemberProfile" c  (Index Cond: id = r."toId")
Planning Time: 0.633 ms
Execution Time: 8.012 ms
```

- Planner dùng index sẵn có **`Relationship_fromId_idx`** cho bước cha → con và **`MemberProfile_pkey`** cho bước lấy con.
- Không có seq scan; 4.528 shared buffer hit (toàn bộ trong cache ở lần đo sau warm-up).

### Kết luận index

- **Ở quy mô ≤ 5.000 hồ sơ, các index hiện tại đã đủ** — không cần thêm index.
- Khi dữ liệu lớn hơn nhiều (> 100k hồ sơ), có thể cân nhắc **partial index** để thu hẹp khối phải quét:
  ```sql
  CREATE INDEX CONCURRENTLY idx_rel_parent_child_from
    ON "Relationship" ("fromId")
    WHERE "active" AND "type" = 'PARENT_CHILD';
  ```
- Lưu ý vận hành: sau khi nạp hàng loạt phải `ANALYZE "MemberProfile"` + `ANALYZE "Relationship"`
  (planner chọn kế hoạch sai khi `reltuples` chưa cập nhật — đã quan sát truy vấn chậm ~17× trước khi `ANALYZE`).

## 6. Chống vòng lặp (2 lớp)

1. **Khi ghi**: trigger `trg_relationship_no_cycle` (migration `db_review_fixes`) chặn cạnh tạo vòng tổ tiên.
2. **Khi đọc**: `NOT (c."id" = ANY(t.path))` + `t.depth < maxDepth`.

Bằng chứng (1.000 hồ sơ / 7 thế hệ, chèn tạm 1 cạnh ngược _hậu duệ → tổ tiên_, `maxDepth = 7`):
kết quả vẫn **736 dòng** (= đúng số huyết thống, không nhân bản), depth tối đa 6, trigger được bật lại sau test.

## 7. Hệ quả

- Đáp ứng NFR-03 với biên an toàn lớn; chưa cần cache/materialized view/closure table ở quy mô 5.000.
- Harness benchmark tất định giúp nhóm đo lại nhanh khi đổi query/index/schema.
- Giới hạn: câu này chỉ đi **xuôi** (hậu duệ); truy vấn tổ tiên đảo `fromId`/`toId`; kết quả không gồm dâu/rể (cần truy vấn phụ để gắn vợ/chồng — xem ADR-0002).

## 8. Cách tái lập

```bash
# cần DB đã migrate (docker compose --env-file .env.docker up -d db)
node --experimental-strip-types scripts/benchmark-tree-cte.ts --members=1000 --generations=7 --runs=5 --explain
node --experimental-strip-types scripts/benchmark-tree-cte.ts --members=5000 --generations=7 --runs=5
node --experimental-strip-types scripts/benchmark-tree-cte.ts --members=1000 --generations=7 --cycles=1
```
