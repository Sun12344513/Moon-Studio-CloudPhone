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

# Default build-time preload in Docker: bake verified bootable Android-x86 9.0-r2 ISO
# (SHA-1 verified, boots past SeaBIOS & GRUB on stock QEMU TCG) into /opt/moon-android-images
# so bind-mounting ./data:/app/data never masks it.
# If the builder network restricts/times out the 921 MB download, log a warning and continue
# so deployment never fails — the server auto-downloads & extracts on startup / first web visit.
# Override with --build-arg PRELOAD_ANDROID_IMAGE=0 to skip.
RUN if [ "$PRELOAD_ANDROID_IMAGE" = "1" ]; then \
      ISO_URL="https://downloads.sourceforge.net/project/android-x86/Release%209.0/android-x86_64-9.0-r2.iso"; \
      ISO_SHA1="1cc85b5ed7c830ff71aecf8405c7281a9c995aa0"; \
      ISO_OUT="/opt/moon-android-images/android-x86_64-9.0-r2.iso"; \
      if curl -fsSL --retry 3 --retry-delay 3 --connect-timeout 20 --max-time 360 -o "${ISO_OUT}.part" "${ISO_URL}" \
         && echo "${ISO_SHA1}  ${ISO_OUT}.part" | sha1sum -c -; then \
        mv "${ISO_OUT}.part" "${ISO_OUT}"; \
        echo "Preloaded verified android-x86_64-9.0-r2.iso successfully."; \
      else \
        rm -f "${ISO_OUT}.part"; \
        echo "WARN: Build-time Android-x86 ISO preload skipped/failed; server will auto-download on startup."; \
      fi; \
    fi

# Persistent volume so DB, VM disks, Android images, session secret, and runtime survive rebuilds
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:3000/api/health || exit 1

CMD ["node", "dist-server/server.mjs"]
