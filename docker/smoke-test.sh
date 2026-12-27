#!/usr/bin/env bash
# Chạy thử ba image dành cho máy chủ thật với PostgreSQL tạm, trong mạng không có Internet.
# Dùng: bash docker/smoke-test.sh <image-api> <image-migrate> <image-web>
set -euo pipefail
export MSYS_NO_PATHCONV=1

API_IMAGE=$1
MIGRATE_IMAGE=$2
WEB_IMAGE=$3
RUN_ID="giapha-smoke-$$"
DB_URL="postgresql://smoke:smoke@db:5432/giapha?schema=public"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker logs --tail 50 "$RUN_ID-api" 2>&1 || true
    docker logs --tail 20 "$RUN_ID-web" 2>&1 || true
  fi
  docker rm -fv "$RUN_ID-web" "$RUN_ID-api" "$RUN_ID-db" >/dev/null 2>&1 || true
  docker network rm "$RUN_ID" >/dev/null 2>&1 || true
}
trap cleanup EXIT

wait_healthy() {
  for _ in $(seq 1 60); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$1")" = healthy ] && return 0
    sleep 1
  done
  echo "$1 không sẵn sàng sau 60 giây" >&2
  return 1
}

docker network create --internal "$RUN_ID" >/dev/null
docker run -d --name "$RUN_ID-db" --network "$RUN_ID" --network-alias db \
  -e POSTGRES_USER=smoke -e POSTGRES_PASSWORD=smoke -e POSTGRES_DB=giapha \
  --health-cmd 'pg_isready -h 127.0.0.1 -U smoke -d giapha' --health-interval 1s \
  --tmpfs /var/lib/postgresql/data postgres:16-alpine >/dev/null
wait_healthy "$RUN_ID-db"

echo "== Áp dụng migration"
docker run --rm --network "$RUN_ID" -e DATABASE_URL="$DB_URL" "$MIGRATE_IMAGE" | tail -n 1

echo "== Khởi động API và web"
docker run -d --name "$RUN_ID-api" --network "$RUN_ID" --network-alias api --health-interval 2s \
  -e DATABASE_URL="$DB_URL" \
  -e JWT_ACCESS_SECRET="smoke-jwt-$(printf 'a%.0s' $(seq 1 40))" \
  -e TOTP_ENCRYPTION_KEY="smoke-totp-$(printf 'b%.0s' $(seq 1 40))" \
  -e WEB_ORIGIN=https://giapha.example.test -e TRUST_PROXY=1 \
  "$API_IMAGE" >/dev/null
docker run -d --name "$RUN_ID-web" --network "$RUN_ID" --network-alias web --health-interval 2s \
  "$WEB_IMAGE" >/dev/null
wait_healthy "$RUN_ID-api"
wait_healthy "$RUN_ID-web"

echo "== Kiểm tra qua nginx"
docker exec -i "$RUN_ID-api" node - <<'JS'
const web = 'http://web:8080';
const checks = [
  ['API trả lời qua nginx', '/api/health', (r) => r.status === 200],
  ['Trang chủ', '/', (r, body) => r.status === 200 && body.includes('<div id="root">')],
  ['Đường dẫn của giao diện trả trang chủ', '/account', (r, body) => r.status === 200 && body.includes('<div id="root">')],
  ['Trang chủ không bị giữ bản cũ', '/', (r) => r.headers.get('cache-control') === 'no-cache'],
  ['Thiếu file trong assets thì 404', '/assets/khong-co.js', (r) => r.status === 404],
  ['Có header nosniff', '/', (r) => r.headers.get('x-content-type-options') === 'nosniff'],
  ['Chưa đăng nhập thì 401', '/api/auth/me', (r) => r.status === 401],
];
let failed = 0;
for (const [name, path, ok] of checks) {
  const res = await fetch(web + path);
  const passed = ok(res, await res.text());
  console.log(`${passed ? 'đạt ' : 'LỖI '} ${name}${passed ? '' : ` (HTTP ${res.status})`}`);
  if (!passed) failed += 1;
}
process.exit(failed ? 1 : 0);
JS

echo "== Không chạy bằng root"
for name in api web; do
  uid=$(docker exec "$RUN_ID-$name" id -u)
  echo "$name: uid $uid"
  [ "$uid" != 0 ]
done

echo "== Tắt API an toàn"
started=$(date +%s)
docker stop -t 20 "$RUN_ID-api" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$RUN_ID-api")
echo "thoát mã $code sau $(($(date +%s) - started)) giây"
# 143: tự dừng sau khi dọn dẹp; 137: bị ép dừng vì quá hạn
[ "$code" = 0 ] || [ "$code" = 143 ]
echo "Đạt"
