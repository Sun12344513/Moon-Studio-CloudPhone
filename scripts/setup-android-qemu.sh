#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
IMAGES_DIR="${ANDROID_IMAGES_DIR:-$DATA_DIR/images}"
RUNTIME_DIR="${QEMU_RUNTIME_DIR:-$DATA_DIR/runtime}"
BIN_DIR="$RUNTIME_DIR/bin"

mkdir -p "$DATA_DIR/vms" "$DATA_DIR/backups" "$IMAGES_DIR" "$RUNTIME_DIR" "$BIN_DIR"

echo "==> Moon Studio CloudPhone: Checking server environment"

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

# 2. Fallback: download verified static QEMU via curl into user-space runtime/bin (no root/sudo required)
install_qemu_with_curl() {
  local arch
  arch="$(uname -m)"
  local os
  os="$(uname -s)"
  if [ "$os" != "Linux" ]; then
    echo "Static curl QEMU fallback currently supports Linux hosts only ($os)."
    return 1
  fi
  if ! command -v curl >/dev/null 2>&1; then
    echo "curl is not installed — cannot run user-space fallback."
    return 1
  fi

  local base_url="https://github.com/hermeticbuild/qemu-prebuilt/releases/download/11.0.0.1"
  local bin_url=""
  local bin_sha=""
  local data_url=""
  local data_sha=""
  local img_url=""
  local img_sha=""

  if [ "$arch" = "x86_64" ] || [ "$arch" = "amd64" ]; then
    bin_url="$base_url/qemu-system-bin-linux-amd64-x86_64-softmmu-11.0.0.1.tar.gz"
    bin_sha="31399af8d874176f104679c6aae8c8741bcd86283dbc8de1fce8a140f67f1448"
    img_url="$base_url/qemu-img-linux-amd64-11.0.0.1.tar.gz"
    img_sha="4cab6e3f186ec6c500dd340f84b794f8320e3d58a2b2b9d2f835416589279d3e"
    data_url="$base_url/qemu-system-data-linux-amd64-11.0.0.1.tar.gz"
    data_sha="27e5a04a32d56783ebf8277140ec52304dd2376f97a1c01c36982bd228f37cfc"
  elif [ "$arch" = "aarch64" ] || [ "$arch" = "arm64" ]; then
    bin_url="$base_url/qemu-system-bin-linux-arm64-aarch64-softmmu-11.0.0.1.tar.gz"
    bin_sha="ca1a93bc07a7186c715c051213ec08560c0be7d90ad284e44fd07dd78bcf0e59"
    data_url="$base_url/qemu-system-data-linux-arm64-11.0.0.1.tar.gz"
    data_sha="3eea2ce51ff7f2d7848d54a32dac0897dc3b75695e178dae01723af9c60c5299"
  else
    echo "Unsupported architecture for static curl QEMU fallback: $arch"
    return 1
  fi

  verify_and_extract() {
    local url="$1"
    local expected_sha="$2"
    local out="$RUNTIME_DIR/tmp-qemu-pkg.tar.gz"
    echo "==> Downloading via curl (no root/sudo required): $url"
    curl -fsSL --retry 3 --retry-delay 2 -o "$out" "$url"
    if command -v sha256sum >/dev/null 2>&1; then
      echo "$expected_sha  $out" | sha256sum -c -
    fi
    tar -xzf "$out" -C "$RUNTIME_DIR"
    rm -f "$out"
  }

  verify_and_extract "$bin_url" "$bin_sha"
  if [ -n "$img_url" ]; then
    verify_and_extract "$img_url" "$img_sha"
  fi
  verify_and_extract "$data_url" "$data_sha"
  chmod +x "$BIN_DIR"/qemu-* 2>/dev/null || true
  echo "==> Static QEMU installed into $BIN_DIR (no root/sudo needed)."
}

# 3. Check existing QEMU / ADB binaries first
if command -v qemu-system-x86_64 >/dev/null 2>&1 || command -v qemu-system-aarch64 >/dev/null 2>&1 || [ -x "$BIN_DIR/qemu-system-x86_64" ] || [ -x "$BIN_DIR/qemu-system-aarch64" ]; then
  echo "QEMU is already available."
else
  echo "QEMU not found — trying system package manager first..."
  INSTALLED=0
  if command -v apt-get >/dev/null 2>&1; then
    if run_priv apt-get update && run_priv apt-get install -y --no-install-recommends ca-certificates curl ffmpeg qemu-system-x86 qemu-system-arm qemu-utils adb xz-utils unzip; then
      INSTALLED=1
    fi
  elif command -v dnf >/dev/null 2>&1; then
    if run_priv dnf install -y ca-certificates curl qemu-system-x86 android-tools xz unzip; then INSTALLED=1; fi
  elif command -v yum >/dev/null 2>&1; then
    if run_priv yum install -y ca-certificates curl qemu-system-x86 android-tools xz unzip; then INSTALLED=1; fi
  elif command -v apk >/dev/null 2>&1; then
    if run_priv apk add --no-cache ca-certificates curl ffmpeg qemu-system-x86_64 qemu-img android-tools xz unzip; then INSTALLED=1; fi
  elif command -v pacman >/dev/null 2>&1; then
    if run_priv pacman -S --noconfirm ca-certificates curl qemu-full android-tools xz unzip; then INSTALLED=1; fi
  fi

  if [ "$INSTALLED" -eq 0 ]; then
    echo "No root/sudo package manager privileges — falling back to curl static QEMU install..."
    install_qemu_with_curl || echo "Fallback failed. Recommended: docker compose up -d --build"
  fi
fi

# 4. Check optional KVM acceleration
if [ -r /dev/kvm ] && [ -w /dev/kvm ]; then
  echo "KVM available (/dev/kvm): optional acceleration enabled."
else
  echo "No /dev/kvm — optional. QEMU will use software TCG (NO KVM) mode."
fi

# 5. Check Android 15 AOSP image directory
if ls "$IMAGES_DIR"/*.img "$IMAGES_DIR"/*.qcow2 >/dev/null 2>&1; then
  echo "Found Android image in $IMAGES_DIR:"
  ls -lh "$IMAGES_DIR"
else
  echo "No Android 15 AOSP image (.img/.qcow2) found in $IMAGES_DIR yet."
  echo "Place a valid Android 15 image in $IMAGES_DIR and click Retry Installation."
fi

echo "==> Environment setup check finished."
