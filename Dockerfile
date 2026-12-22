# syntax=docker/dockerfile:1
#
# Start from Alpine, install the verified Node 26.15.0 musl binary from
# unofficial-builds, and ship only `node` in the runtime (no npm/npx/yarn).

ARG NODE_VERSION=26.15.0
# SHASUMS256 from https://unofficial-builds.nodejs.org/download/release/v26.15.0/
ARG NODE_MUSL_X64_SHA256=0e0ea626990e87bd17134aab71855383fff5124b383fc07fd19dfa6a52da456d
ARG NODE_MUSL_ARM64_SHA256=a3369dc58f87d7bf60c98acbc7ff50ea45b2f0628719fa550e67a24c9664aa69

FROM alpine:3.24 AS node-base
ARG NODE_VERSION
ARG NODE_MUSL_X64_SHA256
ARG NODE_MUSL_ARM64_SHA256
RUN apk add --no-cache libstdc++ ca-certificates \
  && apk add --no-cache --virtual .fetch-deps curl \
  && alpineArch="$(apk --print-arch)" \
  && case "$alpineArch" in \
    x86_64) ARCH=x64 CHECKSUM="$NODE_MUSL_X64_SHA256" ;; \
    aarch64) ARCH=arm64 CHECKSUM="$NODE_MUSL_ARM64_SHA256" ;; \
    *) echo "unsupported arch: $alpineArch" >&2; exit 1 ;; \
  esac \
  && curl -4 --retry 5 --retry-all-errors --connect-timeout 20 -fsSL -o node.tar.xz \
    "https://unofficial-builds.nodejs.org/download/release/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${ARCH}-musl.tar.xz" \
  && echo "${CHECKSUM}  node.tar.xz" | sha256sum -c - \
  && tar -xJf node.tar.xz -C /usr/local --strip-components=1 --no-same-owner \
  && ln -sf /usr/local/bin/node /usr/local/bin/nodejs \
  && rm -f node.tar.xz \
  && apk del .fetch-deps \
  && node --version \
  && npm --version

FROM node-base AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts/check-compiler.mjs ./scripts/check-compiler.mjs
COPY web ./web
RUN npm run compiler:check && npm run build && npm run web:build

FROM node-base AS prod-deps
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM alpine:3.24 AS runtime-base
ARG GIT_SHA=unknown
WORKDIR /app
ENV NODE_ENV=production
ENV GIT_SHA=${GIT_SHA}
RUN apk add --no-cache libstdc++ ca-certificates \
  && addgroup -S mcp && adduser -S mcp -G mcp
COPY --from=node-base /usr/local/bin/node /usr/local/bin/node
COPY --chown=mcp:mcp --from=prod-deps /app/node_modules ./node_modules
COPY --chown=mcp:mcp --from=build /app/dist ./dist
COPY --chown=mcp:mcp assets/pdf-fonts ./assets/pdf-fonts
COPY --chown=mcp:mcp --from=build /app/web/dist ./web/dist
COPY --chown=mcp:mcp drizzle ./drizzle
COPY --chown=mcp:mcp migrations ./migrations
COPY --chown=mcp:mcp docs/mcp/error-mapping.md ./docs/mcp/error-mapping.md
COPY --chown=mcp:mcp docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh && chown mcp:mcp /app \
  && mkdir -p /run/se7e-pdf && chown mcp:mcp /run/se7e-pdf && chmod 700 /run/se7e-pdf
USER mcp
EXPOSE 3333
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3333/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["./docker-entrypoint.sh"]

# Explicit local candidate target; the default final stage is the v2 test server.
FROM runtime-base AS persona-v2-candidate
ENV NODE_ENV=development
COPY --chown=mcp:mcp --chmod=755 docker-entrypoint-persona-v2.sh ./
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=6 \
  CMD node -e "fetch('http://127.0.0.1:3333/ready').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["./docker-entrypoint-persona-v2.sh"]
CMD ["server"]

FROM runtime-base AS legacy-runtime

# Default distribution: explicit test server, never client release acceptance.
FROM persona-v2-candidate AS runtime
ENV NODE_ENV=production
RUN touch /app/.test-server-only
LABEL io.se7e.runtime="persona-v2-test-server"
LABEL io.se7e.online-schema="1"
