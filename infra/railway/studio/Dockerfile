FROM node:24.22.3-bookworm-slim
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
WORKDIR /studio
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY prisma.config.ts ./
USER node
CMD ["./node_modules/.bin/prisma", "studio", "--port", "5555", "--browser", "none", "--config", "prisma.config.ts"]
