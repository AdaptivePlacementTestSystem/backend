#!/usr/bin/env bash
# Script deploy an toàn cho VPS (dùng chung cho staging & production).
# Cách gọi từ GitHub Actions:
#   flock /tmp/apt-deploy-production.lock bash /opt/apt/scripts/deploy.sh production backend ghcr.io/adaptiveplacementtestsystem/backend:sha-abc1234

set -euo pipefail

ENV_NAME="${1:-}"
SERVICE="${2:-}"
NEW_IMAGE="${3:-}"

if [[ "$ENV_NAME" != "staging" && "$ENV_NAME" != "production" ]]; then
  echo "[ERROR] Môi trường không hợp lệ: '$ENV_NAME' (chỉ chấp nhận staging | production)" >&2
  exit 1
fi

if [[ "$SERVICE" != "backend" && "$SERVICE" != "frontend" ]]; then
  echo "[ERROR] Service không hợp lệ: '$SERVICE' (chỉ chấp nhận backend | frontend)" >&2
  exit 1
fi

if [[ ! "$NEW_IMAGE" =~ ^ghcr\.io/adaptiveplacementtestsystem/(backend|frontend):[a-zA-Z0-9._-]+$ ]]; then
  echo "[ERROR] Tên image không hợp lệ: '$NEW_IMAGE'" >&2
  exit 1
fi

BASE_DIR="/opt/apt"
ENV_DIR="${BASE_DIR}/${ENV_NAME}"
ENV_FILE="${ENV_DIR}/.env"
IMAGES_FILE="${ENV_DIR}/.env.images"
COMPOSE_FILE="${ENV_DIR}/docker-compose.yml"
PROJECT_NAME="apt-${ENV_NAME}"

if [[ ! -f "$ENV_FILE" || ! -f "$COMPOSE_FILE" ]]; then
  echo "[ERROR] Thiếu file cấu hình tại ${ENV_DIR} (.env hoặc docker-compose.yml)" >&2
  exit 1
fi

touch "$IMAGES_FILE"
chmod 600 "$IMAGES_FILE"

if [[ "$SERVICE" == "backend" ]]; then
  IMAGE_VAR="BACKEND_IMAGE"
else
  IMAGE_VAR="FRONTEND_IMAGE"
fi

PREV_IMAGE="$(grep -E "^${IMAGE_VAR}=" "$IMAGES_FILE" | tail -n 1 | cut -d'=' -f2- || true)"

compose_cmd() {
  docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --env-file "$IMAGES_FILE" "$@"
}

update_image_var() {
  local img="$1"
  local tmp_file
  tmp_file="$(mktemp)"
  grep -v -E "^${IMAGE_VAR}=" "$IMAGES_FILE" > "$tmp_file" || true
  echo "${IMAGE_VAR}=${img}" >> "$tmp_file"
  mv "$tmp_file" "$IMAGES_FILE"
  chmod 600 "$IMAGES_FILE"
}

wait_for_healthy() {
  local svc="$1"
  local timeout_sec=60
  local elapsed=0
  local container_id status

  container_id="$(compose_cmd ps -q "$svc")"
  if [[ -z "$container_id" ]]; then
    echo "[ERROR] Không tìm thấy container cho service ${svc}" >&2
    return 1
  fi

  while (( elapsed < timeout_sec )); do
    status="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container_id" 2>/dev/null || echo "unknown")"
    if [[ "$status" == "healthy" ]]; then
      echo "[OK] ${PROJECT_NAME}/${svc} đã healthy sau ${elapsed}s."
      return 0
    fi
    if [[ "$status" == "unhealthy" || "$status" == "exited" || "$status" == "dead" ]]; then
      echo "[ERROR] ${PROJECT_NAME}/${svc} trạng thái: ${status}" >&2
      return 1
    fi
    sleep 3
    elapsed=$((elapsed + 3))
  done

  echo "[ERROR] Hết thời gian chờ (${timeout_sec}s) cho ${PROJECT_NAME}/${svc} healthy." >&2
  return 1
}

echo "=== [${ENV_NAME}] Bắt đầu deploy ${SERVICE} -> ${NEW_IMAGE} ==="
docker pull "$NEW_IMAGE"

# Đảm bảo postgres & redis đã sẵn sàng trước
compose_cmd up -d postgres redis
wait_for_healthy postgres
wait_for_healthy redis

# Nếu deploy backend: backup nhanh (production) + chạy Prisma migrate trước khi đổi container
if [[ "$SERVICE" == "backend" ]]; then
  if [[ "$ENV_NAME" == "production" && -x "${BASE_DIR}/scripts/backup-postgres.sh" ]]; then
    echo "[INFO] Tạo bản sao lưu DB trước khi migrate..."
    bash "${BASE_DIR}/scripts/backup-postgres.sh" production "pre-migrate" || echo "[WARN] Bỏ qua backup pre-migrate (DB mới khởi tạo)."
  fi

  echo "[INFO] Chạy prisma migrate deploy bằng image mới..."
  # Tạm truyền BACKEND_IMAGE mới cho lệnh migrate mà chưa ghi đè .env.images
  BACKEND_IMAGE="$NEW_IMAGE" docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" \
    --env-file "$ENV_FILE" --env-file "$IMAGES_FILE" \
    run --rm --no-deps backend npx prisma migrate deploy
fi

# Cập nhật .env.images và khởi động lại service
update_image_var "$NEW_IMAGE"
compose_cmd up -d --no-deps "$SERVICE"

if ! wait_for_healthy "$SERVICE"; then
  echo "[WARN] Healthcheck thất bại! In 50 dòng log gần nhất của ${SERVICE}:" >&2
  compose_cmd logs --tail=50 "$SERVICE" >&2 || true

  if [[ -n "$PREV_IMAGE" && "$PREV_IMAGE" != "$NEW_IMAGE" ]]; then
    echo "[ROLLBACK] Tự động quay về image cũ: ${PREV_IMAGE}" >&2
    update_image_var "$PREV_IMAGE"
    compose_cmd up -d --no-deps "$SERVICE"
    wait_for_healthy "$SERVICE" || true
  fi
  exit 1
fi

# Đảm bảo cloudflared đang chạy (--no-deps để không kéo chéo image của repo kia)
compose_cmd up -d --no-deps cloudflared

# Dọn image cũ hơn 7 ngày để tránh đầy đĩa
docker image prune -f --filter "until=168h" >/dev/null 2>&1 || true

echo "=== [${ENV_NAME}] Deploy ${SERVICE} THÀNH CÔNG ==="
