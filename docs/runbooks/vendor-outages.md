# Vendor outages

## When

Use this procedure when requests to an external service fail.

## Steps

1. On each machine, examine errors from Vercel AI Gateway. Five failures open the circuit breaker for 30 seconds.
2. Look for the `provider_error` fallback. After 30 seconds, one probe can close the circuit on success.
3. For offline operation, remove `AI_GATEWAY_API_KEY` and set `NECH_AI_OFFLINE=1`. Use offline mode until an approved gateway meets the residency rules.
4. Examine the response time from Upstash Redis. After 250 ms, the limiter uses its bounded local counter automatically. A Redis failure alone never causes HTTP 503.
5. Examine AV scanner responses for HTTP 429 or 5xx. These responses produce `retry` with a `SCANNER_TRANSIENT` verdict.
   - Ask `https://nech-scanner.fly.dev/health`. A healthy scanner answers `200` in less than 3 seconds. After a new virus list, it answers `503` for less than 1 minute. A scan of that time waits and then gets its answer.
   - When `503` stays for more than 5 minutes, read the log of `nech-scanner`. Look for `Out of memory`. The script `entrypoint.sh` writes one line when a part ends.
   - Start `deploy.yml` on `main` by hand with `force_scanner` set to `true` and `publish_cli` set to `false`. Then upload a clean test file again.
   - A build stops when it does not have both virus lists. The server of ClamAV refuses an address for 6 hours after too many downloads. The log of the build then has `429`. Wait, and do not start the build again and again.
   - Nech tries each file 5 times in 15 to 20 minutes. After that, the file has the state `scan_failed` and stays closed. Tell the person to upload it again.
6. Keep pending and quarantined files closed to downloads. Never set `NECH_AV_LOCAL_ONLY=1` in production.
7. If Sentry or the OTLP collector fails, use the structured service logs. Examine the configured endpoint against the [residency rules](../residency.md).
8. If Supabase Storage fails, inspect `storage` in `/ready`. Restore access to the private buckets before you resume file operations.
9. If Resend fails, a new address gets `unavailable`. An address that Resend already holds can still get `joined`. A sign-up that stops part way can leave the Contact in Resend, and the next post completes it. The API does not retry and `/ready` does not change. Each post of the current form with a valid address uses one of the 1,000 daily joins. A failed email to a person who left shows only in the log. For a long outage, close the list with the [waiting list runbook](./waiting-list.md).

## Verify

Make sure that a new AI operation succeeds in the selected mode.
Examine the shared rate limit after Redis recovers.
Submit a clean test file to the scanner.
Examine its final verdict before download.
Look for a new event in Sentry and a new span in the OTLP collector.
Allow the storage probe cache 10 seconds to expire before you test readiness again.
