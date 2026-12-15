FROM node:24-bookworm-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@10.33.2
COPY --chown=1000:1001 package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=deps --chown=1000:1001 /app/node_modules node_modules
COPY --chown=1000:1001 package.json ./
COPY --chown=1000:1001 server server
COPY --chown=1000:1001 shared shared
COPY --chown=1000:1001 dist dist
ENV HOST=0.0.0.0 PORT=18276 DATA_DIR=/data
USER 1000:1001
CMD ["node","--import","tsx","server/main.ts"]
