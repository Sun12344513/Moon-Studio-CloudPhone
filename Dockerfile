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

ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/app/data \
    ANDROID_IMAGES_DIR=/app/data/images \
    QEMU_RUNTIME_DIR=/app/data/runtime \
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

# Ensure helper scripts are executable and persistent directories exist without touching mounted host data
RUN chmod +x /app/scripts/*.sh \
    && mkdir -p /app/data/vms /app/data/images /app/data/backups /app/data/runtime /app/data/tmp_uploads

# Persistent volume so DB, VM disks, Android images, session secret, and runtime survive rebuilds
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://localhost:3000/api/health || exit 1

CMD ["node", "dist-server/server.mjs"]
