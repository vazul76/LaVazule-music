# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:22-bookworm-slim
ARG YTDLP_VERSION=2026.08.19

# ── Stage 1: build frontend (React/Vite → dist/) ─────────────────────────────
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js tailwind.config.js postcss.config.js ./
COPY public ./public
COPY src ./src
RUN npm run build

# ── Stage 2: production dependencies saja ────────────────────────────────────
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# ── Stage 3: runtime ─────────────────────────────────────────────────────────
FROM ${NODE_IMAGE} AS runtime
ARG TARGETARCH
ARG TARGETVARIANT
ARG YTDLP_VERSION=2026.08.19

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    STATIC_DIR=/app/dist \
    AUDIO_DEVICE=null \
    TZ=Asia/Jakarta \
    YTDLP_PATH=/usr/local/bin/yt-dlp \
    MPV_PATH=mpv

# mpv + ALSA langsung (tanpa PulseAudio/PipeWire), ffmpeg, tini sebagai init.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      ffmpeg \
      mpv \
      tini \
      unzip \
 && rm -rf /var/lib/apt/lists/*

# yt-dlp standalone sesuai arsitektur target (amd64 / arm64 / armv7).
RUN set -eux; \
    arch="${TARGETARCH:-$(dpkg --print-architecture)}"; \
    case "$arch" in \
      amd64) asset="yt-dlp_linux" ;; \
      arm64) asset="yt-dlp_linux_aarch64" ;; \
      arm) \
        if [ "${TARGETVARIANT:-v7}" != "v7" ]; then \
          echo "Varian ARM tidak didukung (hanya armv7): ${TARGETVARIANT}" >&2; \
          exit 1; \
        fi; \
        asset="yt-dlp_linux_armv7l.zip" ;; \
      *) echo "Arsitektur tidak didukung: ${arch}" >&2; exit 1 ;; \
    esac; \
    url="https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/${asset}"; \
    echo "Mengunduh ${url}"; \
    curl -fL --retry 3 --retry-delay 2 -o /tmp/yt-dlp-download "$url"; \
    if [ "${asset##*.}" = "zip" ]; then \
      # armv7l adalah build onedir (binary + _internal/), bukan onefile.
      mkdir -p /opt/yt-dlp; \
      unzip -q /tmp/yt-dlp-download -d /opt/yt-dlp; \
      ln -sf /opt/yt-dlp/yt-dlp_linux_armv7l /usr/local/bin/yt-dlp; \
    else \
      mv /tmp/yt-dlp-download /usr/local/bin/yt-dlp; \
    fi; \
    rm -f /tmp/yt-dlp-download; \
    chmod 0755 /usr/local/bin/yt-dlp; \
    /usr/local/bin/yt-dlp --version

WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY server ./server
COPY --from=build /app/dist ./dist

RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
EXPOSE 8787
VOLUME ["/app/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/index.js"]
