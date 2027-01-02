# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/
RUN npm ci
COPY shared ./shared
COPY backend ./backend
COPY frontend ./frontend
RUN npm run build -w frontend \
  && npx tsc -p shared/tsconfig.build.json \
  && node -e "const fs=require('fs'); const pkg=JSON.parse(fs.readFileSync('shared/package.json','utf8')); pkg.main='./dist/index.js'; pkg.types='./dist/index.d.ts'; pkg.exports={'.':'./dist/index.js'}; fs.writeFileSync('shared/package.json', JSON.stringify(pkg,null,2));" \
  && npm run build -w backend \
  && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
WORKDIR /app/backend
RUN useradd --create-home --uid 10001 appuser
ENV NODE_ENV=production \
    PORT=8080 \
    AI_PROVIDER=mock \
    DATABASE_PATH=/data/banking.db \
    CORS_ORIGIN=http://localhost:8080
COPY --from=build /app/package.json /app/package.json
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/shared /app/shared
COPY --from=build /app/backend/package.json /app/backend/package.json
COPY --from=build /app/backend/dist /app/backend/dist
COPY --from=build /app/backend/src/db/schema.sql /app/backend/src/db/schema.sql
COPY --from=build /app/frontend/dist /app/frontend/dist
COPY backend/docker-entrypoint.sh /usr/local/bin/backend-entrypoint.sh
RUN chmod +x /usr/local/bin/backend-entrypoint.sh \
  && mkdir -p /data \
  && chown -R appuser:appuser /data /app
USER appuser
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/backend-entrypoint.sh"]
