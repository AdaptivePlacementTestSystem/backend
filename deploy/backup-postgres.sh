#!/usr/bin/env bash
# Sao lưu PostgreSQL bằng pg_dump (nén .sql.gz) và tự xóa bản cũ hơn RETENTION_DAYS.
# Chạy thủ công: bash /opt/apt/scripts/backup-postgres.sh production
# Hoặc gắn vào crontab (02:00 hằng ngày):
#   0 2 * * * /bin/bash /opt/apt/scripts/backup-postgres.sh production >> /var/log/apt-backup.log 2>&1

set -euo pipefail

ENV_NAME="${1:-production}"
TAG="${2:-daily}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

if [[ "$ENV_NAME" != "staging" && "$ENV_NAME" != "production" ]]; then
  echo "[ERROR] Môi trường không hợp lệ: '$ENV_NAME'" >&2
  exit 1
fi

BASE_DIR="/opt/apt"
ENV_DIR="${BASE_DIR}/${ENV_NAME}"
ENV_FILE="${ENV_DIR}/.env"
IMAGES_FILE="${ENV_DIR}/.env.images"
COMPOSE_FILE="${ENV_DIR}/docker-compose.yml"
BACKUP_DIR="${BASE_DIR}/backups/${ENV_NAME}"
PROJECT_NAME="apt-${ENV_NAME}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "[ERROR] Thiếu file ${ENV_FILE}" >&2
  exit 1
fi

# Đọc POSTGRES_USER & POSTGRES_DB từ .env
POSTGRES_USER="$(grep -E '^POSTGRES_USER=' "$ENV_FILE" | tail -n 1 | cut -d'=' -f2- || echo "postgres")"
POSTGRES_DB="$(grep -E '^POSTGRES_DB=' "$ENV_FILE" | tail -n 1 | cut -d'=' -f2- || echo "placement_test_db")"
POSTGRES_USER="${POSTGRES_USER:-postgres}"
POSTGRES_DB="${POSTGRES_DB:-placement_test_db}"

TIMESTAMP="$(date +%Y%m%d-%H%M%S)"
OUT_FILE="${BACKUP_DIR}/apt-${ENV_NAME}-${TAG}-${TIMESTAMP}.sql.gz"

echo "[$(date -Iseconds)] Bắt đầu sao lưu DB ${PROJECT_NAME} (${POSTGRES_DB}) -> ${OUT_FILE}"

docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" \
  --env-file "$ENV_FILE" --env-file "$IMAGES_FILE" \
  exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-acl \
  | gzip -9 > "$OUT_FILE"

chmod 600 "$OUT_FILE"
FILE_SIZE="$(du -h "$OUT_FILE" | cut -f1)"
echo "[$(date -Iseconds)] Sao lưu xong (${FILE_SIZE}). Xóa bản cũ hơn ${RETENTION_DAYS} ngày..."

find "$BACKUP_DIR" -type f -name "*.sql.gz" -mtime +"$RETENTION_DAYS" -delete
echo "[$(date -Iseconds)] Hoàn tất backup ${ENV_NAME}."
