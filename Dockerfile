#
# Munaxa Control — one build, three targets:
#
#   api      the control API (default). Production dependencies only, non-root, read-only friendly.
#   migrate  the one-off release job: `prisma migrate deploy` as the owner role, then the runtime grants.
#   portal   the Super Admin portal, Next.js standalone server. Holds no secret.
#
# Reproducible: the base image is pinned by digest, pnpm by version through corepack, and every
# dependency by the committed lockfile (`--frozen-lockfile`). The registry credential for `@munaxa/*`
# (GitHub Packages, read:packages) is a BuildKit secret: it exists for the install step only and is
# never written to a layer.
#
#   docker buildx build --secret id=node_auth_token,env=NODE_AUTH_TOKEN \
#     --target api -t munaxa-control-api:<commit> .
#
# Nothing here holds the licence signing key: with KMS (ADR-0008) it never leaves AWS KMS, and with
# FILE it is mounted at run time (docs/operations/).

# Alpine, the base Munaxa Identity ships (identity apps/api/Dockerfile, identity#20): node:22-alpine
# (Node 22.23.5, Alpine 3.24.4) as published on 11 Nov 2026, with zlib raised to 1.4-r0. Its images
# (identity 2db6ed9) scan with no finding at all in ECR (13 Nov 2026).
#
# Why not Debian any more (report 2026-11-20-rds-rotation-and-docs-first-approvals): the 8 Nov
# images on node:22-bookworm-slim scan with 7 HIGH findings in apt 2.6.1, util-linux
# 2.38.1-5+deb12u3, zlib 1.2.13.dfsg-1 and glibc 2.36-9+deb12u14. The 20 Nov bookworm-slim digest
# (e9f565d3) still ships those util-linux, zlib and glibc versions (only apt moved, to 2.6.2), and
# `apt-get upgrade` on top of it upgraded 0 packages in CI on 20 Nov 2026: Debian had published no
# fix. So a Debian rebuild clears at most 1 of the 7. Alpine has no util-linux and no glibc in the
# image (musl), and zlib is the fixed 1.4-r0.
#
# The zlib version is exact, not `>=`, so the image is reproducible: if Alpine replaces 1.4-r0 the
# build fails here, loudly. .github/scripts/verify-image.sh checks every target in CI.
# Base moved 17 Dec 2026 to node:22-alpine3.24 (Node 22.24.0, Alpine 3.24.4, published 9 Dec 2026): the CI scan
# (Grype) reports CVE-2026-143941, -143942, -143943 and -143948 (HIGH) in Node 22.23.5, fixed in 22.24.0.
# The alpine3.24 tag keeps the same Alpine release (plain node:22-alpine moved to Alpine 3.25), so the package pins below still apply.
ARG NODE_IMAGE=node:22-alpine3.24@sha256:c61d3350ca158f233d0089b94230c2225bbad04cf25d7c7b9f7dd1a113ff8a75

# Empty unless a build overrides it (`--build-context vendor=<dir>`) to supply packages that are not
# yet on the registry — only for verifying this file before `@munaxa/licensing` is published.
FROM scratch AS vendor

FROM ${NODE_IMAGE} AS os
# Prisma's query engine needs libssl.so.3/libcrypto.so.3 (the libssl3 and libcrypto3 packages); Prisma
# detects the library from /usr/lib first and generates the linux-musl-openssl-3.0.x engine because
# `prisma generate` runs on this base. The `openssl` command-line tool is not installed: nothing runs
# it, and verify-image.sh proves the engine loads against the libraries alone (as control#13 does;
# 22 Nov 2026: one package less to patch).
# zlib 1.4-r0 for CVE-2026-4738 (the pinned image ships 1.3.2-r1), exactly as Identity does.
# OpenSSL is raised to 3.5.10-r0 (1 Dec 2026, Alpine v3.24/main; fixes CVE-2026-107493, -107494, -121482, -124709 and -84786) on the same terms: the pinned image ships libssl3 and libcrypto3
# 3.5.9-r0, which the CI image scan of 20 Nov 2026 (Grype) reports with 4 HIGH findings
# (CVE-2026-88823, CVE-2026-95691, CVE-2026-95692, CVE-2026-107496), all fixed in Alpine's 3.5.9-r1
# (aports 3.24-stable main/openssl/APKBUILD secfixes). Exact versions; the loop fails the build if
# Alpine replaces any of them.
# The split is the point: `apk list -I <name>` prints `<name>-<version> <arch> ...` and $1 is the first word.
# BusyBox is raised to 1.37.0-r32 on the same terms (2 Dec 2026): the CI scan (Grype) reports CVE-2026-140044 HIGH
# in busybox, busybox-binsh and ssl_client 1.37.0-r31, fixed in 1.37.0-r32.
# Moved to 1.37.0-r34 (17 Dec 2026): Alpine replaced r32 in v3.24/main, so the r32 pin no longer resolves; r34 keeps
# the CVE-2026-140044 fix and adds CVE-2026-38754 (r33) and CVE-2026-38753 (r34) (aports 3.24-stable main/busybox secfixes).
# BusyBox is a MINIMUM since 18 Dec 2026 (was exact): Alpine rebuilt busybox three times in two weeks (r32, r34, r35)
# and drops the old build each time, so an exact pin broke the build twice. `>=1.37.0-r35` still guarantees
# CVE-2026-140044 (r32), -38754 (r33), -38753 (r34), CVE-2025-60876, CVE-2026-124747, -38755 (r35) are fixed
# (aports 3.24-stable main/busybox secfixes), takes later fixes automatically, and the check below still fails the
# build if anything older is installed.
# hadolint ignore=SC2046
RUN apk add --no-cache ca-certificates 'zlib=1.4-r0' 'libssl3=3.5.10-r0' 'libcrypto3=3.5.10-r0' \
      'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' 'ssl_client>=1.37.0-r35' && \
    for want in zlib=1.4-r0 libssl3=3.5.10-r0 libcrypto3=3.5.10-r0; do \
      name="${want%%=*}" && set -- $(apk list -I "$name" 2>/dev/null) && installed="${1#"$name"-}" && \
      if [ "$installed" != "${want#*=}" ]; then \
        echo "$name is '$installed', expected ${want#*=}" >&2; exit 1; \
      fi; \
    done && \
    for want in busybox=1.37.0-r35 busybox-binsh=1.37.0-r35 ssl_client=1.37.0-r35; do \
      name="${want%%=*}" && set -- $(apk list -I "$name" 2>/dev/null) && installed="${1#"$name"-}" && \
      case "$(apk version -t "$installed" "${want#*=}")" in '='|'>') ;; \
        *) echo "$name is '$installed', expected ${want#*=} or later" >&2; exit 1 ;; esac; \
    done

FROM os AS base
# COREPACK_HOME outside /root so the build stages share one prepared pnpm. The migrate target no
# longer runs pnpm (scripts/migrate.mjs calls the Prisma CLI directly) and removes it with the rest
# of the Node tooling before switching to `node`.
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    COREPACK_HOME=/corepack
RUN corepack enable && corepack prepare pnpm@10.33.0 --activate && chmod -R a+rX /corepack
WORKDIR /build

# --- Dependencies: the lockfile decides, the token is a secret mount -----------------------------
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY apps/portal/package.json apps/portal/package.json
COPY --from=vendor / vendor/
RUN --mount=type=secret,id=node_auth_token,required=true \
    --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    printf '//npm.pkg.github.com/:_authToken=%s\n' "$(cat /run/secrets/node_auth_token)" > /tmp/auth.npmrc && \
    NPM_CONFIG_USERCONFIG=/tmp/auth.npmrc pnpm install --frozen-lockfile --store-dir /pnpm/store; \
    status=$?; rm -f /tmp/auth.npmrc; exit $status

# --- Build ---------------------------------------------------------------------------------------
FROM deps AS build
COPY . .
RUN pnpm prisma:generate && \
    pnpm --filter @control/api build && \
    pnpm --filter @control/portal build

# The API's production tree: its own dependencies only, with the Prisma client generated into it.
FROM build AS api-deploy
RUN --mount=type=secret,id=node_auth_token,required=true \
    --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    printf '//npm.pkg.github.com/:_authToken=%s\n' "$(cat /run/secrets/node_auth_token)" > /tmp/auth.npmrc && \
    NPM_CONFIG_USERCONFIG=/tmp/auth.npmrc pnpm --filter @control/api deploy --prod --legacy \
      --store-dir /pnpm/store /out/api; \
    status=$?; rm -f /tmp/auth.npmrc; [ $status -eq 0 ] && \
    cp -r prisma /out/api/prisma && \
    cd /out/api && /build/apps/api/node_modules/.bin/prisma generate --schema prisma/schema.prisma

# --- api -----------------------------------------------------------------------------------------
FROM os AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=api-deploy --chown=node:node /out/api ./
# No package manager or Node tooling at run time. The service never runs npm, npx, corepack, yarn
# or pnpm, and the CI image scan of 20 Nov 2026 found HIGH advisories in exactly those: npm's
# bundled brace-expansion 2.0.2, ip-address 10.1.0, pacote and picomatch 4.0.3, and pnpm 10.33.0.
# Removed, not upgraded: what is not there cannot be exploited or flagged.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx \
      /opt/yarn-v* /root/.cache/node /root/.npm /corepack /pnpm
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

# --- migrate -------------------------------------------------------------------------------------
# Run once per release, before the new API starts, with DATABASE_MIGRATION_URL (the owner role).
FROM build AS migrate
ENV NODE_ENV=production
# No package manager or Node tooling at run time. The service never runs npm, npx, corepack, yarn
# or pnpm, and the CI image scan of 20 Nov 2026 found HIGH advisories in exactly those: npm's
# bundled brace-expansion 2.0.2, ip-address 10.1.0, pacote and picomatch 4.0.3, and pnpm 10.33.0.
# Removed, not upgraded: what is not there cannot be exploited or flagged.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx \
      /opt/yarn-v* /root/.cache/node /root/.npm /corepack /pnpm
USER node
CMD ["node", "scripts/migrate.mjs"]

# --- portal --------------------------------------------------------------------------------------
# From `os`, not the bare base, so the portal carries the same zlib fix as the API.
FROM os AS portal
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3200 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /build/apps/portal/.next/standalone ./
COPY --from=build --chown=node:node /build/apps/portal/.next/static ./apps/portal/.next/static
# The Munaxa logos, copied from @munaxa/platform by the portal's `prebuild` (sync:brand).
COPY --from=build --chown=node:node /build/apps/portal/public ./apps/portal/public
# No package manager or Node tooling at run time. The service never runs npm, npx, corepack, yarn
# or pnpm, and the CI image scan of 20 Nov 2026 found HIGH advisories in exactly those: npm's
# bundled brace-expansion 2.0.2, ip-address 10.1.0, pacote and picomatch 4.0.3, and pnpm 10.33.0.
# Removed, not upgraded: what is not there cannot be exploited or flagged.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx \
      /opt/yarn-v* /root/.cache/node /root/.npm /corepack /pnpm
USER node
EXPOSE 3200
CMD ["node", "apps/portal/server.js"]

# The default target is the API.
FROM api
