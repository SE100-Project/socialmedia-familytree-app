# ADR-0003: Truy vấn cây gia phả đa thế hệ bằng PostgreSQL Recursive CTE

Trạng thái: **Đề xuất — đã có bằng chứng đo từ spike B3-00** (cần nhóm chốt ngưỡng NFR-03).
Liên quan: ADR-0001 (chọn PostgreSQL + Prisma, "recursive CTE cho tổ tiên/hậu duệ"),
NFR-03 (tải cây ~5.000 hồ sơ, ≥ 5 thế hệ), FR-16/17/18 (xem cây, tra cứu, chi tiết hồ sơ).

## 1. Bối cảnh

- Phả hệ là **đồ thị có hướng** (cha/mẹ → con, vợ ↔ chồng). Cần lấy "toàn bộ hậu duệ của một
  người trong phạm vi N thế hệ" để dựng cây, tra cứu và phân trang theo nhánh.
- Không được tải cả bảng rồi dựng cây ở tầng ứng dụng: với 5.000 hồ sơ và 5–7 thế hệ, mỗi
  request sẽ kéo theo hàng nghìn dòng không liên quan, làm chậm API và phình bộ nhớ.
- Dữ liệu phả hệ có thể **bị vòng** do nhập tay sai, phục hồi backup cũ, hoặc bỏ qua trigger
  khi `COPY` dữ liệu. Truy vấn đệ quy phải **luôn kết thúc**, kể cả khi dữ liệu xấu.
- Tài liệu chưa nêu con số ms cụ thể cho NFR-03; spike này đặt **ngưỡng tham chiếu tạm:
  p95 ≤ 300 ms ở tầng DB** cho trường hợp nặng nhất (5.000 hồ sơ, 7 thế hệ) để có mốc so sánh.

## 2. Quyết định

Dùng **một câu SQL thuần `WITH RECURSIVE` chạy qua `prisma.$queryRaw`** cho mọi truy vấn
duyệt cây (hậu duệ, và đảo chiều để lấy tổ tiên), với:

1. `UNION ALL` (không dùng `UNION`) — tránh chi phí khử trùng lặp ở mỗi bước đệ quy.
2. Mảng `path TEXT[]` mang theo đường đi — **chặn vòng lặp** và chặn nhân bản theo nhánh.
3. `t.depth < $maxDepth` — chặn trên số tầng, bảo vệ thứ hai nếu `path` bị vô hiệu.
4. Lọc `clanId` ở **cả hai vế** — chống rò rỉ dữ liệu chéo dòng họ.
5. Chỉ đi theo `PARENT_CHILD`, **không** đi qua `SPOUSE` — xem §5.3.

## 3. Ánh xạ schema thực tế (khác với báo cáo CSDL)

Đọc trực tiếp `apps/api/prisma/schema.prisma` + migration `20261022000000_init_schema`
và kiểm tra DB đang chạy, tên thật như sau (Prisma **không** dùng `@@map`, nên tên bảng/cột
giữ nguyên camelCase và **phải bọc nháy kép** trong SQL thuần):

| Khái niệm        | Bảng thật         | Cột thật                                                                    |
| ---------------- | ----------------- | --------------------------------------------------------------------------- |
| Hồ sơ thành viên | `"MemberProfile"` | `id`, `clanId`, `branchId`, `fullName`, `gender`, `generation`, `status`, … |
| Quan hệ phả hệ   | `"Relationship"`  | `id`, `type`, `fromId`, `toId`, `active`, `startDate`                       |
| Dòng họ          | `"Clan"`          | `id`, `clanCode`, `name`                                                    |
| Chi              | `"Branch"`        | `id`, `clanId`, `name`                                                      |

> ⚠️ **Quan trọng:** enum `RelationType` chỉ có **`PARENT_CHILD`** và **`SPOUSE`**.
> Không có `CHA_CON` / `ME_CON` / `VO_CHONG` (đó là enum `loai_quan_he` của file SQL
> thiết kế `docs/sql/tao_csdl_gia_pha_v1_2.sql`, không phải schema đang chạy).
>
> Ánh xạ khi ghi/đọc:
>
> - `CHA_CON`, `ME_CON` → `PARENT_CHILD`; **cha hay mẹ phân biệt bằng `gender` của hồ sơ nguồn `fromId`**.
> - `VO_CHONG` → `SPOUSE` (một cạnh duy nhất, không nhân đôi).
>
> Spike đã sinh dữ liệu theo đúng ánh xạ này: mỗi đứa con có **2 cạnh `PARENT_CHILD`**
> (từ cha và từ mẹ), mỗi cặp có **1 cạnh `SPOUSE`**.

`id` là `TEXT` (Prisma `String @default(uuid())`), nên `path` dùng **`TEXT[]`**, không phải `BIGINT[]`.

## 4. Câu truy vấn CTE

Tham số: `$1 = rootId`, `$2 = clanId`, `$3 = maxDepth`, `$4 = limit`.

```sql
WITH RECURSIVE tree AS (
  SELECT
    m."id"           AS id,
    m."fullName"     AS "fullName",
    m."gender"::text AS gender,
    m."generation"   AS generation,
    1::int           AS depth,                 -- gốc là depth = 1
    ARRAY[m."id"]::text[] AS path              -- đường đi đã thăm
  FROM "MemberProfile" m
  WHERE m."id" = $1
    AND m."clanId" = $2

  UNION ALL

  SELECT
    c."id",
    c."fullName",
    c."gender"::text,
    c."generation",
    t.depth + 1,
    t.path || c."id"
  FROM tree t
  JOIN "Relationship" r
    ON r."fromId" = t.id
   AND r."type" = 'PARENT_CHILD'               -- CHA_CON + ME_CON
   AND r."active" = true
  JOIN "MemberProfile" c
    ON c."id" = r."toId"
   AND c."clanId" = $2                          -- chặn rò rỉ chéo dòng họ
  WHERE t.depth < $3                            -- chặn độ sâu
    AND NOT (c."id" = ANY(t.path))              -- chặn vòng lặp
)
SELECT id, "fullName", gender, generation, depth, path
FROM tree
ORDER BY depth, "fullName"
LIMIT $4;
```

Trong code dùng `Prisma.sql` (tagged template) để tham số hoá — **không nối chuỗi SQL**:

```ts
const query = Prisma.sql`
  WITH RECURSIVE tree AS (
    SELECT m."id" AS id, m."fullName" AS "fullName", m."gender"::text AS gender,
           m."generation" AS generation, 1::int AS depth, ARRAY[m."id"]::text[] AS path
    FROM "MemberProfile" m
    WHERE m."id" = ${rootId} AND m."clanId" = ${clanId}
    UNION ALL
    SELECT c."id", c."fullName", c."gender"::text, c."generation",
           t.depth + 1, t.path || c."id"
    FROM tree t
    JOIN "Relationship" r
      ON r."fromId" = t.id AND r."type" = 'PARENT_CHILD' AND r."active" = true
    JOIN "MemberProfile" c ON c."id" = r."toId" AND c."clanId" = ${clanId}
    WHERE t.depth < ${maxDepth} AND NOT (c."id" = ANY(t.path))
  )
  SELECT id, "fullName", gender, generation, depth, path
  FROM tree ORDER BY depth, "fullName" LIMIT ${limit}
`;
const rows = await prisma.$queryRaw(query);
```

### 4.1. Vì sao câu này nhanh

- **Index có sẵn là đủ**: planner dùng `Relationship_type_fromId_toId_key`
  (unique `(type, fromId, toId)`) cho bước nối cha → con, rồi `MemberProfile_pkey` cho
  bước lấy hồ sơ con. Không có seq scan, không cần index mới ở quy mô 5.000 hồ sơ.
- **`UNION ALL` + `path`** rẻ hơn `UNION`: `UNION` phải sắp xếp/khử trùng lặp toàn bộ
  work-table sau **mỗi** vòng lặp, mà vẫn **không** chặn được vòng.
- **`LIMIT` + `ORDER BY depth`** cho phép cắt kết quả theo tầng khi UI tải dần.
- **`clanId` ở cả hai vế** vẫn dùng được index (điều kiện trên `MemberProfile_pkey` rồi lọc).

### 4.2. Lấy kèm vợ/chồng (không làm tăng độ sâu)

Dâu/rể không có cạnh `PARENT_CHILD` trong dòng họ nên **không** nằm trong kết quả hậu duệ.
Để vẽ cây cần gắn vợ/chồng — làm bằng một phép nối **ngoài** đệ quy, không đưa `SPOUSE`
vào CTE (nếu đưa vào, mỗi đứa con sẽ xuất hiện 2 lần: một qua cha, một qua mẹ):

```sql
SELECT t.*, s."id" AS spouse_id, s."fullName" AS spouse_name
FROM tree t
LEFT JOIN "Relationship" sp
  ON sp."fromId" = t.id AND sp."type" = 'SPOUSE' AND sp."active"
LEFT JOIN "MemberProfile" s ON s."id" = sp."toId"
ORDER BY t.depth, t."fullName";
```

## 5. Chống vòng lặp vô hạn

### 5.1. Lớp 1 — DB chặn ngay khi ghi (đã có sẵn)

Migration `20261025044238_db_review_fixes` đã tạo trigger `trg_relationship_no_cycle` +
hàm `fn_check_ancestor_cycle()`: trước khi insert/update một cạnh `PARENT_CHILD` đang
`active`, DB duyệt hậu duệ của `toId` và **raise exception** nếu `fromId` nằm trong đó;
dùng `pg_advisory_xact_lock(hashtext(clanId))` để tuần tự hoá kiểm tra trong cùng dòng họ.

Hệ quả thực tế: spike **không thể** tạo cạnh vòng bằng đường ghi thông thường. Đây là
phát hiện quan trọng — nó chứng minh dữ liệu vòng chỉ có thể xuất hiện qua đường vòng
(`COPY`, restore backup cũ, tắt trigger khi migrate), tức là **vẫn cần lớp 2**.

### 5.2. Lớp 2 — `path` khi đọc (quyết định của ADR này)

`NOT (c."id" = ANY(t.path))` bảo đảm mỗi nhánh chỉ đi qua một hồ sơ **một lần**. Khi gặp
cạnh ngược (hậu duệ → tổ tiên), tổ tiên đã nằm trong `path` nên nhánh bị cắt ngay — không
sinh thêm dòng, không lặp. `t.depth < $maxDepth` là chốt chặn thứ ba nếu `path` bị vô hiệu
(đổi truy vấn, quên điều kiện, dữ liệu tự trỏ).

**Bằng chứng đo** (3.000 hồ sơ / 6 thế hệ, chèn 1 cạnh ngược hậu duệ → tổ tiên, đặt
`maxDepth = 60` để nếu lỗi sẽ lộ ngay):

| Chỉ số                                 | Kết quả                                                 |
| -------------------------------------- | ------------------------------------------------------- |
| Số dòng trả về                         | **2.458** (= đúng số hồ sơ huyết thống, không nhân bản) |
| Số ID duy nhất                         | 2.458                                                   |
| Độ sâu tối đa                          | **6** (không đi tiếp qua cạnh vòng)                     |
| Thời gian (gồm chèn + chạy + xoá cạnh) | 94,7 ms (lần đo trước: 84 ms)                           |
| Trigger sau khi chạy                   | `O` (đã bật lại)                                        |

Cách kiểm chứng an toàn trong script: tắt trigger, chèn cạnh vòng, chạy CTE, xoá cạnh vòng
và bật lại trigger — **tất cả trong một transaction**, nên nếu lỗi thì rollback tự khôi
phục nguyên trạng (xem `scripts/spike-tree-cte.ts`, hàm `testCycleGuard`).

### 5.3. Vì sao không đưa `SPOUSE` vào vòng đệ quy

Nếu đi cả cạnh `SPOUSE`, mỗi đứa con sẽ được tìm thấy từ cả cha và mẹ → mỗi hồ sơ xuất
hiện 2 lần (và dâu/rể kéo theo cả dòng họ bên ngoài). Giữ đệ quy chỉ trên `PARENT_CHILD`
cho kết quả **đúng một dòng/hồ sơ**, rồi gắn vợ/chồng bằng phép nối ngoài (§4.2).

## 6. Kết quả đo hiệu năng

### 6.1. Môi trường đo

| Thành phần    | Giá trị                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------- |
| PostgreSQL    | 16.16 (`postgres:16-alpine`, Docker Desktop trên Windows 11)                                   |
| Prisma / Node | `@prisma/client` 6.19.3 (library engine) / Node 24.16                                          |
| Kết nối       | `localhost:5433`, không qua mạng LAN                                                           |
| Dữ liệu       | sinh tất định bằng PRNG, 1 dòng họ, 2 chi, 5–7 thế hệ, có `PARENT_CHILD` + `SPOUSE`            |
| Đo            | `performance.now()` quanh `prisma.$queryRaw`; 1 lần nguội + 1 warm-up + 8 lần lấy trung vị/p95 |
| Ghi chú       | số đo trên Windows/Docker cao hơn Linux production; dùng làm **cận trên**                      |

### 6.2. Số đo (thực tế, không phải giả định)

| Kịch bản           | Hồ sơ | Thế hệ | Huyết thống trả về |    Trung vị |      p95 | Lần nguội |
| ------------------ | ----: | -----: | -----------------: | ----------: | -------: | --------: |
| Nhỏ nhất           | 1.000 |      5 |                836 | **21,7 ms** |  25,1 ms |   29,8 ms |
| Trung bình         | 3.000 |      6 |              2.458 | **56,0 ms** |  62,3 ms |   76,6 ms |
| Nặng nhất (NFR-03) | 5.000 |      7 |              3.953 | **78,5 ms** | 119,7 ms |   94,2 ms |
| Có 1 cạnh vòng     | 3.000 |      6 |              2.458 | **55,5 ms** |  69,1 ms |   66,4 ms |

Với ngưỡng tham chiếu p95 ≤ 300 ms: **đạt**, kể cả trường hợp nặng nhất (119,7 ms ≈ 40 %
ngưỡng). Ở 5.000 hồ sơ, cây trả về 3.953 hồ sơ huyết thống + 1.047 dâu/rể (không nằm
trong kết quả đệ quy).

### 6.3. Phân rã thời gian (kịch bản 5.000 hồ sơ)

`EXPLAIN (ANALYZE, BUFFERS)` của đúng câu trên:

```
Limit (actual time=41.4..42.2 rows=3953 loops=1)
  CTE tree
    -> Recursive Union (actual time=0.034..27.045 rows=3953)
         -> Index Scan using "MemberProfile_pkey"  (1 dòng gốc)
         -> Nested Loop (actual time=0.081..3.568 rows=565 loops=7)
              -> Index Scan using "Relationship_type_fromId_toId_key"
                   Index Cond: (type='PARENT_CHILD' AND "fromId"=t.id)
              -> Index Scan using "MemberProfile_pkey" (loops=3952)
  -> Sort (quicksort, 2.099 kB)
Planning Time: 0.764 ms
Execution Time: 43.213 ms   -- các lần chạy khác: 43–52 ms
```

- **DB ≈ 43 ms**, phần còn lại (~35 ms) là Prisma deserialize 3.953 dòng.
- `path` là cột "đắt" nhất khi trả về: đo riêng trên cùng dữ liệu —
  trả đầy đủ 77,6 ms, **bỏ `path` khỏi `SELECT` 52,9 ms** (giảm ~32 %), chỉ `id`+`depth` 41,7 ms.
  → Nếu UI không cần breadcrumb, **giữ `path` trong CTE nhưng đừng trả ra ngoài**.
- Sort ~7 ms (2 MB). Có thể bỏ `ORDER BY` và sắp xếp ở client nếu cần nhanh hơn.

### 6.4. Phát hiện phụ: bắt buộc `ANALYZE` sau khi nạp hàng loạt

Lần chạy đầu tiên (chưa `ANALYZE`) mất **~870 ms** cho 2.458 dòng. Rất có thể planner chưa
có statistics (`reltuples = 0` sau khi `createMany` hàng loạt) nên chọn kế hoạch sai; sau
`ANALYZE`, cùng câu truy vấn còn **~50 ms** (nhanh ~17×). Bài học cho production: sau bulk
import/seed phải chạy `ANALYZE`, và không đo hiệu năng trên bảng chưa có statistics.

## 7. Hệ quả

### Tích cực

- Đáp ứng NFR-03 với biên an toàn lớn; không cần cache, không cần bảng phụ, không cần
  materialized view ở quy mô 5.000 hồ sơ.
- Một câu SQL duy nhất, tham số hoá hoàn toàn (không SQL injection), dễ đưa vào
  `TreeService` của module `tree` (UC-16/17/18).
- Chống vòng ở **hai lớp độc lập** (trigger khi ghi + `path` khi đọc) nên dữ liệu xấu
  không làm treo DB.

### Đánh đổi / giới hạn

- **Không trả dâu/rể** trong kết quả chính — phải gắn thêm bằng truy vấn phụ (§4.2),
  hoặc chấp nhận 2 dòng/hồ sơ nếu đưa `SPOUSE` vào CTE.
- `path` làm kết quả nặng hơn ~30 %; chỉ trả khi thật cần.
- Chi phí tăng theo **số hồ sơ trong cây con**, không theo số thế hệ: một nhánh 4.000
  người vẫn trả 4.000 dòng. UI nên tải theo nhánh/độ sâu (`depth=3`) rồi mở rộng dần.
- Chưa có phân trang ổn định trong CTE; nếu cần, dùng keyset `(depth, id)` và
  `WHERE (depth, id) > (...)` thay vì `OFFSET`.
- Câu này chỉ đi **xuôi** (hậu duệ). Lấy tổ tiên thì đảo `fromId`/`toId` và vẫn giữ `path`.

### Việc cần làm tiếp

1. Đưa câu SQL vào `apps/api/src/tree` (service + repository), endpoint
   `GET /clans/:clanId/tree?rootId=&depth=`; trả `depth`, `generation`, `hasChildren`.
2. Đo lại trên Linux/CI (số liệu Windows ở trên là cận trên) và chốt ngưỡng NFR-03 với nhóm.
3. Chỉ cân nhắc partial index khi dữ liệu lớn hơn nhiều:
   ```sql
   CREATE INDEX CONCURRENTLY idx_rel_parent_child_from
     ON "Relationship" ("fromId")
     WHERE "active" AND "type" = 'PARENT_CHILD';
   ```
   (Ở 5.000 hồ sơ, unique index sẵn có đã đủ và đang được dùng — xem EXPLAIN §6.3.)
4. Nếu về sau có dòng họ > 50.000 hồ sơ: cân nhắc closure table hoặc cache theo nhánh;
   không cần bây giờ.

## 8. Cách tái lập

```bash
# từ thư mục gốc repo (cần apps/api/.env trỏ tới DB đã migrate)
node scripts/spike-tree-cte.ts                                   # 3.000 hồ sơ, 6 thế hệ
node scripts/spike-tree-cte.ts --members=5000 --generations=7 --runs=10 --explain
node scripts/spike-tree-cte.ts --members=1000 --generations=5
node scripts/spike-tree-cte.ts --cycles=1 --depth=60             # kiểm chứng chống vòng
node scripts/spike-tree-cte.ts --keep                            # giữ dữ liệu để tự EXPLAIN
```

Script tự tạo `Clan` + `Branch` + `MemberProfile` + `Relationship`, chạy đo, in báo cáo và
**xoá đúng dữ liệu nó tạo** (theo `clanId`) khi kết thúc; `--keep` để giữ lại. Không đụng
dữ liệu khác trong DB.

> Ghi chú vận hành: nếu tiến trình bị ngắt giữa chừng (Ctrl+C, pipe đóng), dữ liệu spike có
> thể còn lại. Kiểm tra bằng `SELECT * FROM "Clan" WHERE "clanCode" LIKE 'SPIKE-B3-00-%';`
> rồi xoá theo `clanId` (Relationship → MemberProfile → Branch → Clan).
