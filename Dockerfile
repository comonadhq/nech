FROM oven/bun:1.4.5 AS deps
WORKDIR /workspace

COPY package.json bun.lock bunfig.toml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/app/package.json apps/app/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/application/package.json packages/application/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/design-tokens/package.json packages/design-tokens/package.json
COPY packages/domain/package.json packages/domain/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/protocols/package.json packages/protocols/package.json
COPY packages/runtime/package.json packages/runtime/package.json
COPY packages/sdk/cli/package.json packages/sdk/cli/package.json
COPY packages/supabase/package.json packages/supabase/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY tooling/stubs/sharp/ tooling/stubs/sharp/
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.5-slim AS runtime
WORKDIR /workspace
COPY --from=deps /workspace/ ./
COPY --chown=bun:bun . .
ENV NODE_ENV=production
USER bun
EXPOSE 3701
CMD ["bun", "apps/api/src/main.ts"]
