#!/usr/bin/env bash
# Mở issue khi bản demo gián đoạn, đóng lại khi đã chạy bình thường. Gọi từ .github/workflows/demo-uptime.yml.
# Dùng: bash scripts/report-demo-incident.sh <success|failure> <file kết quả kiểm tra>
set -euo pipefail

OUTCOME="$1"
REPORT="$2"
TITLE='Bản demo đang gián đoạn'

number="$(TITLE="$TITLE" gh issue list --state open --limit 200 --json number,title,author \
  --jq 'map(select(.title == env.TITLE and .author.is_bot)) | .[0].number // empty')"

if [[ "$OUTCOME" == success ]]; then
  if [[ -n "$number" ]]; then
    gh issue close "$number" --comment "Đã chạy bình thường: $RUN_URL"
  fi
elif [[ "$OUTCOME" == failure && -z "$number" ]]; then
  {
    echo '```'
    cat "$REPORT"
    echo '```'
    echo "Lần kiểm tra: $RUN_URL"
    echo
    echo 'Cách xử lý và quay lại bản cũ: `docs/deployment.md`.'
  } | gh issue create --title "$TITLE" --body-file -
fi
