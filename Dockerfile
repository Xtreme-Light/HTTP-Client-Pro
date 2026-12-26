# Multi-stage build for http-client-pro: Web UI（前端 dist）+ API server 同源部署。
# Uses the release profile (lto + strip + opt-level=s) for a small binary.

# ---- 前端 dist（Web UI + 分享链接的落地页）----
# 镜像源与宿主机保持一致（国内网络直连 npm / crates.io 很慢）；
# --build-arg 覆盖即可切回官方源。
FROM node:22-bookworm-slim AS webui
ARG NPM_REGISTRY=https://registry.npmmirror.com
WORKDIR /app
RUN npm config set registry ${NPM_REGISTRY}

COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/desktop/package.json apps/desktop/
# corepack 读 package.json 的 packageManager 字段拿 pnpm 版本
RUN corepack enable && pnpm install --frozen-lockfile --filter desktop
COPY apps/desktop/ apps/desktop/
RUN pnpm --filter desktop build

FROM rust:1-bookworm AS builder

WORKDIR /app

# 依赖走 USTC 镜像（宿主机同款配置），--build-arg CARGO_TARGET 覆盖不生效时改这里
COPY cargo-config.toml /usr/local/cargo/config.toml

# rquickjs-sys 生成 QuickJS 的 C 绑定用的是 bindgen，构建期需要 libclang。
# Debian 源换 USTC（deb.debian.org 直连在国内基本不动）
RUN sed -i 's|deb.debian.org|mirrors.ustc.edu.cn|g' /etc/apt/sources.list.d/debian.sources \
  ; sed -i 's|deb.debian.org|mirrors.ustc.edu.cn|g' /etc/apt/sources.list \
  ; apt-get update \
 && apt-get install -y --no-install-recommends clang libclang-dev \
 && rm -rf /var/lib/apt/lists/*

# Copy the Cargo workspace: root manifest + lock, every crate, spec.md, and
# the Tauri shell. apps/desktop/src-tauri is a workspace member, so cargo has
# to load its manifest even when only the web binary is built — leaving it out
# fails the build with "failed to load manifest for workspace member".
COPY Cargo.toml Cargo.lock ./
COPY crates/ crates/
COPY apps/desktop/src-tauri/ apps/desktop/src-tauri/
COPY spec.md ./

# Build the web binary in release mode. The release profile in the
# workspace Cargo.toml enables LTO, single codegen unit, and stripping.
# --locked keeps the build on Cargo.lock instead of silently re-resolving.
RUN cargo build --release --locked --bin http-client-pro-web

# ---- runtime ----
FROM debian:bookworm-slim

# ca-certificates: rustls needs root certs to verify TLS chains.
# curl: used by the HEALTHCHECK probe.
RUN sed -i 's|deb.debian.org|mirrors.ustc.edu.cn|g' /etc/apt/sources.list.d/debian.sources \
  ; sed -i 's|deb.debian.org|mirrors.ustc.edu.cn|g' /etc/apt/sources.list \
  ; apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/target/release/http-client-pro-web /usr/local/bin/http-client-pro-web
# 同源托管 Web UI（分享链接打开的就是这个页面）
COPY --from=webui /app/apps/desktop/dist /app/public

ENV HTTP_WEB_ADDR=0.0.0.0:8080
ENV HTTP_WEB_STATIC_DIR=/app/public
EXPOSE 8080

# Liveness probe: hit /healthz (no auth required) every 30s.
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/http-client-pro-web"]
