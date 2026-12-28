# Stage 1: Install dependencies with Bun (matching repository bun.lock) and build
FROM node:22-bookworm-slim AS builder

# Copy official Bun binary compatible with Debian glibc
COPY --from=oven/bun:1-debian /usr/local/bin/bun /usr/local/bin/bun

# Ensure curl and CA certificates are available during build stage
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package manifest and Bun lockfile first for layer caching
COPY package.json bun.lock ./

# Install ALL dependencies (including build devDependencies like vite/esbuild/tailwindcss)
# strictly using the repository's real bun.lock
RUN bun install --frozen-lockfile

# Copy application source after dependency installation
COPY . .

# Build frontend (dist/) and backend (dist-server/server.mjs)
RUN bun run build

# Stage 2: Production runtime with QEMU (TCG NO-KVM + optional KVM) & ADB
FROM node:22-bookworm-slim AS runtime

# Run as root INSIDE the container so QEMU/ADB and persistent storage work
# without requiring root privileges or docker-group changes on the host.
USER root

ARG PRELOAD_ANDROID_IMAGE=1

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    ANDROID_IMAGES_DIR=/app/data/images \
    PRELOAD_ANDROID_IMAGES_DIR=/opt/moon-android-images \
    QEMU_RUNTIME_DIR=/app/data/runtime \
    AUTO_DOWNLOAD_ANDROID_IMAGE=true \
    AUTO_PROVISION_DEFAULT_VM=true \
    ENABLE_KVM=auto

WORKDIR /app

# Install runtime dependencies for QEMU/Android virtualization (NO-KVM TCG compatible), curl, and ffmpeg (JPG/MJPEG fallback stream)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    ffmpeg \
    unzip \
    xz-utils \
    qemu-system-x86 \
    qemu-system-arm \
    qemu-utils \
    adb \
    && rm -rf /var/lib/apt/lists/*

# Copy built artifacts and exact lockfile-installed dependencies from builder
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/bun.lock ./bun.lock
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

# Ensure helper scripts are executable and persistent directories exist without touching mounted host data
RUN chmod +x /app/scripts/*.sh \
    && mkdir -p /app/data/vms /app/data/images /app/data/backups /app/data/runtime /app/data/tmp_uploads /opt/moon-android-images

# Default build-time preload in Docker: bake verified Android 15 AOSP image + companion boot files
# (kernel-ranchu, ramdisk.img, vendor.img, encryptionkey.img) into /opt/moon-android-images
# so bind-mounting ./data:/app/data never masks them. Override with --build-arg PRELOAD_ANDROID_IMAGE=0 to skip.
RUN if [ "$PRELOAD_ANDROID_IMAGE" = "1" ]; then \
      set -eu; \
      ARCH="$(uname -m)"; \
      ABI="x86_64"; \
      if [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then ABI="arm64-v8a"; fi; \
      curl -fsSL --retry 3 -o /tmp/sys-img2-3.xml https://dl.google.com/android/repository/sys-img/android/sys-img2-3.xml; \
      META="$(ABI="$ABI" node -e ' \
        const fs = require("node:fs"); \
        const xml = fs.readFileSync("/tmp/sys-img2-3.xml", "utf8"); \
        const abi = process.env.ABI; \
        const re = new RegExp(`<remotePackage\\s+path="system-images;android-35;default;${abi}"[^>]*>([\\s\\S]*?)<\\/remotePackage>`, "i"); \
        const m = re.exec(xml); \
        if (!m) process.exit(1); \
        const u = /<url>([^<]+\.zip)<\/url>/i.exec(m[1]); \
        const s = /<checksum\s+type="sha1">([a-f0-9]{40})<\/checksum>/i.exec(m[1]); \
        if (!u || !s || !/^[a-zA-Z0-9._-]+\.zip$/.test(u[1].trim())) process.exit(1); \
        console.log(`${u[1].trim()} ${s[1].toLowerCase()}`); \
      ')"; \
      rm -f /tmp/sys-img2-3.xml; \
      FILE="$(echo "$META" | awk '{print $1}')"; \
      SHA1="$(echo "$META" | awk '{print $2}')"; \
      curl -fsSL --retry 3 -o /tmp/android-35.zip "https://dl.google.com/android/repository/sys-img/android/${FILE}"; \
      echo "${SHA1}  /tmp/android-35.zip" | sha1sum -c -; \
      mkdir -p /tmp/android-35-extract; \
      unzip -qo /tmp/android-35.zip -d /tmp/android-35-extract; \
      rm -f /tmp/android-35.zip; \
      SRC="/tmp/android-35-extract/${ABI}"; \
      if [ ! -f "${SRC}/system.img" ]; then \
        FOUND_IMG="$(find /tmp/android-35-extract -maxdepth 3 -name system.img | head -n 1 || true)"; \
        if [ -n "$FOUND_IMG" ]; then SRC="$(dirname "$FOUND_IMG")"; fi; \
      fi; \
      if [ -f "${SRC}/system.img" ]; then mv "${SRC}/system.img" /opt/moon-android-images/android-15-system.img; fi; \
      for f in kernel-ranchu kernel-ranchu-64 kernel ramdisk.img initrd.img vendor.img encryptionkey.img; do \
        if [ -f "${SRC}/${f}" ]; then mv "${SRC}/${f}" "/opt/moon-android-images/${f}"; fi; \
      done; \
      rm -rf /tmp/android-35-extract; \
    fi

# Persistent volume so DB, VM disks, Android images, session secret, and runtime survive rebuilds
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:3000/api/health || exit 1

CMD ["node", "dist-server/server.mjs"]
