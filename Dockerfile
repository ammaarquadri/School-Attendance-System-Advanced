# Production image: builds the web app, then runs ONE Node process that serves the API and the web app on port 5000.
# NOT verified in the authoring environment (no Docker daemon there): build it once and check /api/health.
#
#   docker build -t attendly .
#   docker run -d --name attendly -p 5000:5000 \
#     -e DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DB \
#     -e JWT_SECRET=<at least 32 random characters> \
#     -e SCHOOL_NAME="Your School" attendly
#
# NOTIFICATION_PROVIDER stays "simulated" unless you set it (and the WHATSAPP_* values) yourself.

FROM node:22-alpine AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY --from=web /app/frontend/dist /app/frontend/dist
USER node
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:5000/api/health || exit 1
# apply pending migrations (idempotent, never destructive), then start
CMD ["sh", "-c", "node database/migrate.js up && node src/server.js"]
