FROM node:24.22.3-bookworm-slim AS build-base
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@11.25.0

FROM build-base AS backend-build
WORKDIR /build/backend
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY backend/ .
RUN pnpm build

FROM build-base AS backend-dependencies
WORKDIR /build/backend
COPY backend/package.json backend/pnpm-lock.yaml backend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

FROM build-base AS frontend-build
WORKDIR /build/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ .
RUN pnpm build

FROM node:24.22.3-bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl nginx-light gettext-base tini \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0750 -o node -g node /app/logs
WORKDIR /app
COPY --from=backend-dependencies --chown=node:node /build/backend/node_modules /app/backend/node_modules
COPY --from=backend-build --chown=node:node /build/backend/dist /app/backend/dist
COPY --chown=node:node backend/prisma /app/backend/prisma
COPY --chown=node:node backend/prisma.config.ts backend/package.json /app/backend/
COPY --from=frontend-build --chown=node:node /build/frontend/.next/standalone /app/frontend/
COPY --from=frontend-build --chown=node:node /build/frontend/.next/static /app/frontend/.next/static/
COPY --from=frontend-build --chown=node:node /build/frontend/public /app/frontend/public/
COPY infra/railway/web/nginx.conf.template /app/nginx.conf.template
COPY --chmod=755 infra/railway/web/start.sh /app/start.sh
ENV NODE_ENV=production PORT=8080 LOG_DIR=/app/logs
USER node
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/app/start.sh"]
