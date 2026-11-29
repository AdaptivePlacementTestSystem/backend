#!/usr/bin/env bash
# Bật / tắt nhanh stack staging để tiết kiệm RAM cho production trên VPS 2 GB.
# Dùng:
#   bash /opt/apt/scripts/staging-ctl.sh start   # bật lại staging
#   bash /opt/apt/scripts/staging-ctl.sh stop    # dừng container staging (giữ nguyên dữ liệu DB/Redis)
#   bash /opt/apt/scripts/staging-ctl.sh status  # xem trạng thái container staging

set -euo pipefail

ACTION="${1:-status}"
ENV_DIR="/opt/apt/staging"
COMPOSE_FILE="${ENV_DIR}/docker-compose.yml"
ENV_FILE="${ENV_DIR}/.env"
IMAGES_FILE="${ENV_DIR}/.env.images"

if [[ ! -f "$COMPOSE_FILE" || ! -f "$ENV_FILE" ]]; then
  echo "[ERROR] Chưa có cấu hình staging tại ${ENV_DIR}" >&2
  exit 1
fi

touch "$IMAGES_FILE"
compose_stg() {
  docker compose -p apt-staging -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --env-file "$IMAGES_FILE" "$@"
}

case "$ACTION" in
  start)
    echo "[INFO] Đang bật stack staging..."
    compose_stg up -d
    compose_stg ps
    ;;
  stop)
    echo "[INFO] Đang dừng stack staging để giải phóng RAM (giữ nguyên volume DB/Redis)..."
    compose_stg stop
    free -h
    ;;
  status)
    compose_stg ps
    ;;
  *)
    echo "Cách dùng: $0 {start|stop|status}" >&2
    exit 1
    ;;
esac
