# syntax=docker/dockerfile:1
# Image web cho máy chủ thật: nginx phục vụ giao diện và chuyển /api sang API. Build từ thư mục gốc:
#   docker build -f apps/web/Dockerfile -t giapha-web .

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter web --store-dir /pnpm/store
COPY apps/web apps/web
# Biến VITE_* được gắn cứng vào mã lúc build, không đổi được khi chạy
ARG VITE_ENABLE_INVITATIONS=true
RUN VITE_USE_MOCK=false VITE_ENABLE_INVITATIONS="$VITE_ENABLE_INVITATIONS" pnpm --filter web build

# Bản nginx chạy bằng người dùng thường, cổng 8080
FROM nginxinc/nginx-unprivileged:1.30.6-alpine3.24@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
# Địa chỉ API nhìn từ container này; đổi khi chạy bằng -e API_UPSTREAM=...
ENV API_UPSTREAM=http://api:3000 \
  NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /workspace/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/healthz"]
