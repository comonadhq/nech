# Secret rotation

## When

Use this procedure before a credential expires or when a provider replaces a credential.

## Steps

1. Add the new `<keyId>:<base64>` entry to the comma-separated `NECH_SECRET_KEYS` ring. Keep the old `NECH_SECRET_ACTIVE_KEY_ID` for this deployment.
2. Deploy both keys to all API machines and workers. Each API machine derives its MCP session keys with HKDF.
3. Set `NECH_SECRET_ACTIVE_KEY_ID` to the new ID. Deploy again with both keys present.
4. Run `bun tooling/reseal-secrets.ts --workspace <uuid>` with `NECH_RESTORE_ADMIN_DATABASE_URL` for a dry run. Then run `--apply` with `NECH_RESTORE_ADMIN_DATABASE_URL`, `DATABASE_URL`, and `NECH_TOKEN` to reseal stored secrets. Keep the old key until all dependent sessions end and stored secrets use the new key.
5. Rotate the secrets that sign webhooks with an overlap. The default overlap is 86400 seconds. Configure the receiver to accept both signatures during the change.
6. Replace `NECH_AV_SCANNER_TOKEN` at the scanner and its clients during the provider overlap.
7. Replace `AI_GATEWAY_API_KEY` and `UPSTASH_REDIS_REST_TOKEN` through their providers. Deploy each replacement before you revoke its predecessor.
8. Put both Stripe endpoint secrets in `NECH_STRIPE_WEBHOOK_SECRETS`, separated by a comma. Remove the old entry after Stripe stops its use.

## Verify

During the rollout, use an MCP session signed with each key ID on different machines.
Examine a webhook delivery with each active webhook secret.
Examine a scanner verdict, an AI operation, and a shared rate limit with the replacement credentials.
Examine a signed Stripe event before you retire the old secret.
