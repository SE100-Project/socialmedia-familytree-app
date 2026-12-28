#!/usr/bin/env bash
# ==============================================================================
# Script khởi tạo CSDL legacy (schema 'gia_pha') từ docs/archive/khoi_tao_database.sql.
# LƯU Ý: Schema chuẩn hiện tại do Prisma quản lý (apps/api/prisma/migrations).
# ==============================================================================
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SQL_FILE="$SCRIPT_DIR/../docs/archive/khoi_tao_database.sql"

echo "======================================================================"
echo " KHỞI TẠO CƠ SỞ DỮ LIỆU LEGACY (SCHEMA 'gia_pha' - BÁO CÁO CSDL V1.2)"
echo "======================================================================"

if [ ! -f "$SQL_FILE" ]; then
    echo "LỖI: Không tìm thấy file $SQL_FILE"
    exit 1
fi

USER="${DB_USER:-giapha}"
DB="${DB_NAME:-giapha}"
PORT="${DB_PORT:-5432}"
export PGPASSWORD="${DB_PASSWORD:-giapha}"

DOCKER_RUNNING=0
echo -e "\n[1/3] Đang kiểm tra container Docker Database..."
if docker compose ps --services --filter "status=running" 2>/dev/null | grep -q "^db$"; then
    DOCKER_RUNNING=1
    echo "-> Phát hiện container 'db' đang chạy trong Docker Compose."
    echo "[2/3] Đang thực thi kịch bản SQL vào Docker..."
    docker compose exec -T db psql -v ON_ERROR_STOP=1 -U "$USER" -d "$DB" < "$SQL_FILE"
    echo "-> Khởi tạo thành công trong Docker!"
else
    echo "-> Container Docker chưa bật. Đang thử kết nối PostgreSQL qua psql cục bộ..."
    psql -v ON_ERROR_STOP=1 -h localhost -p "$PORT" -U "$USER" -d "$DB" -f "$SQL_FILE"
fi

echo -e "\n[3/3] Kiểm tra dữ liệu vừa khởi tạo (Schema 'gia_pha'):"
VERIFY_SQL="SET search_path TO gia_pha, public; SELECT 'Số dòng họ: ' || count(*) FROM dong_ho UNION ALL SELECT 'Số thành viên: ' || count(*) FROM ho_so_thanh_vien UNION ALL SELECT 'Số tài khoản: ' || count(*) FROM tai_khoan UNION ALL SELECT 'Số quỹ: ' || count(*) FROM quy;"
if [ "$DOCKER_RUNNING" -eq 1 ]; then
    docker compose exec -T db psql -U "$USER" -d "$DB" -c "$VERIFY_SQL"
else
    psql -h localhost -p "$PORT" -U "$USER" -d "$DB" -c "$VERIFY_SQL"
fi

echo -e "\n======================================================================"
echo " HOÀN TẤT KHỞI TẠO CSDL THÀNH CÔNG!"
echo "======================================================================"
