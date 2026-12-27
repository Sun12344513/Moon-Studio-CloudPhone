#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
IMAGES_DIR="${ANDROID_IMAGES_DIR:-$DATA_DIR/images}"
RUNTIME_DIR="${QEMU_RUNTIME_DIR:-$DATA_DIR/runtime}"

mkdir -p "$DATA_DIR/vms" "$DATA_DIR/backups" "$IMAGES_DIR" "$RUNTIME_DIR"

echo "==> Moon Studio CloudPhone: Kiểm tra môi trường máy chủ"

# 1. Helper to run privileged commands as root (inside container) or via sudo (on Linux host)
run_priv() {
  if [ "$(id -u)" -eq 0 ]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
    sudo -n "$@"
  else
    return 1
  fi
}

# 2. Check existing QEMU / ADB binaries first
if command -v qemu-system-x86_64 >/dev/null 2>&1 || command -v qemu-system-aarch64 >/dev/null 2>&1; then
  echo "QEMU đã sẵn sàng trên môi trường hiện tại."
else
  echo "Chưa phát hiện QEMU — thử cài qua trình quản lý gói hệ thống (không dùng curl tải binary)..."
  if command -v apt-get >/dev/null 2>&1; then
    if run_priv apt-get update && run_priv apt-get install -y --no-install-recommends qemu-system-x86 qemu-system-arm qemu-utils adb xz-utils unzip; then
      echo "Đã cài đặt QEMU và ADB qua apt-get."
    else
      echo "Lưu ý: Không có quyền root/sudo để cài qua apt-get. Hãy chạy bằng Docker (Dockerfile đã tích hợp sẵn QEMU TCG)."
    fi
  elif command -v dnf >/dev/null 2>&1; then
    run_priv dnf install -y qemu-system-x86 android-tools xz unzip || echo "Lưu ý: Không đủ quyền để cài qua dnf."
  elif command -v yum >/dev/null 2>&1; then
    run_priv yum install -y qemu-system-x86 android-tools xz unzip || echo "Lưu ý: Không đủ quyền để cài qua yum."
  elif command -v apk >/dev/null 2>&1; then
    run_priv apk add --no-cache qemu-system-x86_64 qemu-img android-tools xz unzip || echo "Lưu ý: Không đủ quyền để cài qua apk."
  elif command -v pacman >/dev/null 2>&1; then
    run_priv pacman -S --noconfirm qemu-full android-tools xz unzip || echo "Lưu ý: Không đủ quyền để cài qua pacman."
  else
    echo "Không phát hiện trình quản lý gói Linux phù hợp. Khuyến nghị chạy qua: docker compose up -d --build"
  fi
fi

# 3. Check optional KVM acceleration
if [ -r /dev/kvm ] && [ -w /dev/kvm ]; then
  echo "KVM khả dụng (/dev/kvm): sẽ dùng làm tăng tốc tùy chọn."
else
  echo "Không có /dev/kvm — không bắt buộc. QEMU sẽ tự động dùng chế độ TCG (NO KVM)."
fi

# 4. Check Android 15 AOSP image directory
if ls "$IMAGES_DIR"/*.img "$IMAGES_DIR"/*.qcow2 >/dev/null 2>&1; then
  echo "Đã phát hiện image trong $IMAGES_DIR:"
  ls -lh "$IMAGES_DIR"
else
  echo "Chưa có tệp Android 15 AOSP (.img/.qcow2) trong $IMAGES_DIR."
  echo "Website vẫn hoạt động bình thường. Khi sẵn sàng, đặt image AOSP hợp lệ vào $IMAGES_DIR rồi nhấn Retry Installation."
fi

echo "==> Hoàn tất kiểm tra môi trường."
