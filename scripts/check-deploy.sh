#!/usr/bin/env bash
# Kiểm tra bản đang chạy qua địa chỉ web: trang web mở được, API sống, CSDL trả lời.
# Dùng: bash scripts/check-deploy.sh <địa chỉ web> [commit mong đợi]
# Máy chủ miễn phí ngủ khi không có truy cập nên thử lại tối đa CHECK_TIMEOUT_SECONDS giây (mặc định 300).
set -uo pipefail

WEB_URL="${1:?Thiếu địa chỉ web, ví dụ https://ten-mien}"
WEB_URL="${WEB_URL%/}"
EXPECTED_COMMIT="$(tr 'A-F' 'a-f' <<<"${2:-}")"
DEADLINE=$((SECONDS + ${CHECK_TIMEOUT_SECONDS:-300}))
FAILED=0

# check <tên> <đường dẫn> <chuỗi phải có trong nội dung>; nội dung nhận được nằm ở BODY
check() {
  local name="$1" path="$2" expected="$3" started=$SECONDS response status
  while :; do
    response="$(curl -sS --max-time 90 -w '\n%{http_code}' "$WEB_URL$path" 2>/dev/null)"
    status="${response##*$'\n'}"
    BODY="${response%$'\n'*}"
    if [[ "$status" == 200 && "$BODY" == *"$expected"* ]]; then
      echo "ĐẠT   $name ($((SECONDS - started)) giây)"
      return 0
    fi
    if ((SECONDS >= DEADLINE)); then
      echo "HỎNG  $name: mã HTTP ${status:-000} sau $((SECONDS - started)) giây"
      FAILED=1
      return 1
    fi
    sleep 5
  done
}

check 'Trang web' '/' 'id="root"'
if check 'API' '/api/health/live' '"status":"ok"'; then
  COMMIT="$(sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' <<<"$BODY")"
  echo "      Commit API đang chạy: ${COMMIT:-không rõ}"
  if [[ -n "$EXPECTED_COMMIT" && "${EXPECTED_COMMIT:0:7}" != "$COMMIT" ]]; then
    echo "HỎNG  Phiên bản API: cần ${EXPECTED_COMMIT:0:7}"
    FAILED=1
  fi
fi
check 'CSDL' '/api/health/ready' '"status":"ok"'

exit "$FAILED"
