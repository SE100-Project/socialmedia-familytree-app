# syntax=docker/dockerfile:1
# Image API cho máy chủ thật. Build từ thư mục gốc:
#   docker build -f apps/api/Dockerfile -t giapha-api .
#   docker build -f apps/api/Dockerfile --target migrate -t giapha-migrate .

FROM node:22.24.0-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS base
RUN apk add --no-cache openssl tini

# Kho tải của pnpm nằm trong cache của Docker, không nằm trong image.
# Chép package.json và lockfile trước để chỉ cài lại thư viện khi chúng đổi
FROM base AS manifests
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /workspace
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM manifests AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --frozen-lockfile --filter api --store-dir /pnpm/store
COPY apps/api apps/api
RUN --mount=type=cache,target=/root/.cache/prisma \
  pnpm --filter api exec prisma generate \
  && pnpm --filter api build

# Prisma CLI vẫn có mặt vì @prisma/client khai báo nó là peer dependency
FROM manifests AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile --filter api --store-dir /pnpm/store
COPY apps/api/prisma apps/api/prisma
RUN --mount=type=cache,target=/root/.cache/prisma \
  ln -s "$(ls -d /workspace/node_modules/.pnpm/prisma@*/node_modules/prisma)" /opt/prisma \
  && cd apps/api && node /opt/prisma/build/index.js generate

# Chạy một lần trước khi khởi động bản API mới: áp dụng migration rồi thoát
FROM prod-deps AS migrate
WORKDIR /workspace/apps/api
USER node
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "/opt/prisma/build/index.js", "migrate", "deploy"]

# API không cần Prisma CLI và những gì chỉ CLI dùng (nhẹ hơn, bớt mã có lỗ hổng)
FROM prod-deps AS runtime-deps
RUN cd node_modules/.pnpm \
  && rm -rf prisma@* @prisma+engines@* @prisma+fetch-engine@* @prisma+config@* effect@* deepmerge-ts@* typescript@*

FROM base AS runtime
ENV NODE_ENV=production
WORKDIR /workspace/apps/api
COPY --from=runtime-deps /workspace/node_modules /workspace/node_modules
COPY --from=runtime-deps /workspace/apps/api/node_modules ./node_modules
COPY --from=build /workspace/apps/api/dist ./dist
COPY apps/api/package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT||3000}/api/health`).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
# tini làm PID 1: Node ở PID 1 không tự thoát được bằng SIGTERM sau khi dọn dẹp xong
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
