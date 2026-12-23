# UK and EEA data residency

| Service     | Region          | Data                                                                                   |
| ----------- | --------------- | -------------------------------------------------------------------------------------- |
| Vercel      | London, `lhr1`  | Serves the web application.                                                            |
| Fly.io      | London, `lhr`   | Runs the API and workers.                                                              |
| Supabase    | UK or EU        | Stores workspace records and artefact content.                                         |
| Trigger.dev | EU              | Schedules worker tasks in `eu-central-1`.                                              |
| Telegram    | Customer opt-in | Receives content when the customer enables delivery.                                   |
| Stripe      | Billing only    | Receives billing data. Stripe receives no message or artefact content.                 |
| Resend      | United States   | Stores waiting list addresses and agent names. This is the exception of `ADR 0034 D4`. |

## Startup validation

Set `NECH_RESIDENCY_ENFORCE` to `true` to examine configured origins. The check ignores letter case. All other values disable enforcement.

The check reads `SUPABASE_URL`, `NECH_STORAGE_URL`, `DATABASE_URL`, `DATABASE_DIRECT_URL`, `WORKER_DATABASE_URL`, `NECH_RESTORE_ADMIN_DATABASE_URL`, `TRIGGER_API_URL`, `NECH_TRIGGER_API_URL`, and `NECH_PUBLIC_APP_URL`.

| Service     | Allowed host                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| Supabase    | `<region>.supabase.co`, `aws-<number>-<region>.pooler.supabase.com`, or a verified `<project-ref>` host |
| Trigger.dev | `api.trigger.dev` or `api.eu.trigger.dev` (worker compute runs in `eu-central-1`)                       |
| Fly.io      | `<app>.lhr.fly.dev` or verified `nech.ai` domains (`api.nech.ai`, `scanner.nech.ai`)                    |
| Vercel      | `<app>.lhr1.vercel.app` or verified `nech.ai` domains (`nech.ai`, `app.nech.ai`, `docs.nech.ai`)        |

Allowed Supabase and Upstash regions are `eu-west-1`, `eu-west-2`, `eu-west-3`, `eu-central-1`, `eu-north-1`, `eu-south-1`, and `eu-south-2`.

To accept `<project-ref>.supabase.co` or `db.<project-ref>.supabase.co`, bind that project ref in a regional pooler URL username (`<role>.<project-ref>`). You can also set `NECH_RESIDENCY_SUPABASE_PROJECT_REF` together with an allowed `NECH_RESIDENCY_SUPABASE_REGION`.

Use HTTPS for web origins. Use `postgres` or `postgresql` for database connections.

Only `NODE_ENV=test` permits `localhost`, `127.0.0.1`, `[::1]`, and `*.test`. These test hosts also permit HTTP.

Enforcement rejects an invalid URL or a host outside the list. The report omits credentials, paths, and query strings.

## Processor endpoints

| Setting                       | Allowed production host                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `NECH_AV_SCANNER_URL`         | `scanner.nech.ai`, `nech-scanner.fly.dev`, `<app>.lhr.fly.dev`, or `<app>.lhr1.vercel.app`    |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `otlp-gateway-prod-eu-<region>.grafana.net`, `<app>.lhr.fly.dev`, or `<app>.lhr1.vercel.app`  |
| `UPSTASH_REDIS_REST_URL`      | `eu1-<name>.upstash.io`, `eu2-<name>.upstash.io`, or a verified `NECH_RESIDENCY_UPSTASH_HOST` |
| `SENTRY_DSN`                  | `o<number>.ingest.de.sentry.io`                                                               |
| `AI_GATEWAY_URL`              | `ai-gateway.vercel.sh` (approved for beta) or `eu.ai-gateway.vercel.sh`                       |

To accept an Upstash REST host without an `eu1-` or `eu2-` prefix, set `NECH_RESIDENCY_UPSTASH_HOST` together with an allowed `NECH_RESIDENCY_UPSTASH_REGION`.

The Sentry report shows only the origin. It omits the DSN key.
Trigger.dev sets `OTEL_EXPORTER_OTLP_ENDPOINT` for its managed worker telemetry, so worker startup skips that variable.
