#!/usr/bin/env bash
set -euo pipefail

echo "==> Moon Studio CloudPhone — Flexible Multi-Runtime Launcher (NO Docker / NO KVM required)"

# Ensure persistent dirs exist
mkdir -p "${DATA_DIR:-./data}/vms" "${DATA_DIR:-./data}/images" "${DATA_DIR:-./data}/backups"

# Strategy 1: Docker Compose if available, running, and not explicitly skipped
if [ "${SKIP_DOCKER:-0}" != "1" ] && command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  echo "[1/4] Docker khả dụng. Bạn có thể chạy: docker compose up -d --build"
  if [ "${PREFER_DOCKER:-0}" = "1" ]; then
    exec docker compose up --build
  fi
fi

# Strategy 2: Run directly with Bun if installed and preferred
if [ "${PREFER_BUN:-0}" = "1" ] && command -v bun >/dev/null 2>&1; then
  echo "[2/4] Khởi chạy bằng Bun runtime..."
  exec bun run dev
fi

# Strategy 3: Native Node.js compiled server (production)
if command -v node >/dev/null 2>&1 && [ -f "dist-server/server.mjs" ]; then
  echo "[3/4] Khởi chạy trực tiếp bằng Node.js (dist-server/server.mjs)..."
  exec node dist-server/server.mjs
fi

# Strategy 4: npm dev (TypeScript via tsx)
if command -v npm >/dev/null 2>&1; then
  echo "[4/4] Khởi chạy bằng npm run dev (không cần Docker, ưu tiên TCG nếu không có KVM)..."
  exec npm run dev
fi

echo "Không tìm thấy runtime Node.js/npm/Bun. Vui lòng cài Node.js >= 20 hoặc Bun."
exit 1
