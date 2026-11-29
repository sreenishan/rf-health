# RF Health app image for the hospital server (Option A).
#
# Built from the repository root (docker-compose.yml sets context: ../..):
#   docker compose build
#
# Needs the internet ONLY while building (npm registry, base image). Once built,
# the image runs with no internet at all. To move it to a server that is never
# online: docker save rf-health-app:local -o rf-health-app.tar on a connected
# machine, copy the file, docker load -i rf-health-app.tar on the server.
#
# One image serves three jobs: the web app (next start), the jobs runner and
# the one-off database commands (migrate, restore, JSON backup). That is why it
# keeps the full node_modules (tsx and drizzle-orm's migrator are needed by
# scripts/db.ts and scripts/backup.ts), not a trimmed "standalone" output.

FROM node:24-bookworm-slim

ENV NEXT_TELEMETRY_DISABLED=1 \
    TZ=Asia/Kolkata

RUN mkdir -p /app && chown node:node /app
WORKDIR /app
USER node

# Dependencies first, so a code-only change reuses this layer.
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY --chown=node:node . .

# An EMPTY .env.local, so npm scripts that name it with --env-file
# (npm run db:migrate, and a jobs script written the same way) start inside
# the container. It holds nothing: every value comes from docker-compose's
# environment, which Node never overrides. No real .env file is ever copied
# in (Dockerfile.dockerignore excludes them).
RUN touch .env.local && npm run build

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"

# Listens on all interfaces INSIDE the container only; docker-compose does not
# publish port 3000. Browsers reach it through the HTTPS proxy (Caddy).
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
