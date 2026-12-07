# =============================================================================
# Stage 1: Builder
# =============================================================================
FROM node:26-alpine AS builder

WORKDIR /app

# Install git and build dependencies
RUN apk add --no-cache git

# Copy dependency manifests
COPY package.json bun.lock* ./

# Install dependencies (including devDependencies for TypeScript compilation)
RUN npm install --ignore-scripts

# Copy configuration and source files
COPY tsconfig.base.json tsconfig.json tsconfig.check.json ./
COPY eslint.config.mjs .commitlintrc.json ./
COPY schemas/ ./schemas/
COPY scripts/ ./scripts/
COPY src/ ./src/
COPY README.md LICENSE ./

# Run build
RUN npm run build

# =============================================================================
# Stage 2: Production Runtime
# =============================================================================
FROM node:26-alpine AS production

LABEL org.opencontainers.image.title="TaskOS Observatory" \
      org.opencontainers.image.description="Local-first Cognitive WorkGraph OS for coordinating AI coding agents" \
      org.opencontainers.image.source="https://github.com/A-L-L-A-H/mw-taskos" \
      org.opencontainers.image.licenses="Apache-2.0"

WORKDIR /app

# Install dumb-init for proper signal handling, curl for healthcheck, and git for worktree operations
RUN apk add --no-cache dumb-init curl git && \
    addgroup -g 10001 -S taskos && \
    adduser -u 10001 -S taskos -G taskos

# Copy package manifest and install only runtime dependencies
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts && npm cache clean --force

# Copy compiled artifacts and schemas from builder
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/schemas ./schemas
COPY --from=builder /app/README.md /app/LICENSE ./

# Setup workspace directory and ensure taskos user permissions
RUN mkdir -p /workspace && chown -R taskos:taskos /app /workspace

USER taskos

ENV NODE_ENV=production \
    PORT=4550 \
    HOST=0.0.0.0 \
    TASKOS_REPO=/workspace

EXPOSE 4550

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://127.0.0.1:4550/healthz || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/cli.js", "serve", "--port", "4550", "--host", "0.0.0.0", "--allow-external", "--repo", "/workspace"]
