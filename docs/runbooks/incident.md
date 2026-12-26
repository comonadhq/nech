# API incident

## When

Use this procedure when a Fly machine fails a check or users report failed requests.

## Steps

1. Record the start time, affected region, release, and user operation.
2. Examine `/health` on the API. HTTP 200 with `{"ok":true}` shows that the process can answer.
3. Examine `/ready` on the API. HTTP 503 means the machine cannot accept traffic. When `pictures` is false, the log has one line with the reason.
4. Read `db`, `realtime`, `storage`, and `draining` in the response. When `draining` is true, the machine needs time to finish active requests.
5. Examine each machine with `fly checks list -a <app>`.
6. Find the failed request in the structured JSON logs with its `requestId` from `X-Request-Id`.
7. Use its `traceId` to find related OTLP spans. Examine Sentry for errors from the same release.
8. Pause the rollout if errors started with that release. Use the [rollback procedure](rollout-rollback.md) to restore service.
9. Give the on-call operator the time, failed check, request ID, and affected release. Use the [vendor procedure](vendor-outages.md) for a failed dependency.

## Verify

Look for HTTP 200 from both probes on the active machines.
Repeat the failed operation.
Record its request ID and the recovery time.
