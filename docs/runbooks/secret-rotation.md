# Secret rotation

## When

Use this procedure before a credential expires or when a provider replaces a credential.

## Steps

1. Add the new `<keyId>:<base64>` entry to the comma-separated `NECH_SECRET_KEYS` ring. Keep the old `NECH_SECRET_ACTIVE_KEY_ID` for this deployment.
2. Deploy both keys to all API machines and workers. Each API machine derives its MCP session keys with HKDF.
3. Set `NECH_SECRET_ACTIVE_KEY_ID` to the new ID. Deploy again with both keys present.
4. Set `NECH_RESTORE_ADMIN_DATABASE_URL`, `NECH_SECRET_KEYS`, and `NECH_SECRET_ACTIVE_KEY_ID`. Run `bun tooling/reseal-secrets.ts` for a dry run. Run `bun tooling/reseal-secrets.ts --apply` to reseal stored secrets across all workspaces. Use `--workspace <uuid>` when you reseal only one workspace. Keep the old key until all dependent sessions end and stored secrets use the new key.
5. Rotate the secrets that sign webhooks with an overlap. The default overlap is 86400 seconds. Configure the receiver to accept both signatures during the change.
6. Replace `NECH_AV_SCANNER_TOKEN` at the scanner and its clients during the provider overlap.
7. Replace `AI_GATEWAY_API_KEY` and `UPSTASH_REDIS_REST_TOKEN` through their providers. Deploy each replacement before you revoke its predecessor.
8. Put both Stripe endpoint secrets in `NECH_STRIPE_WEBHOOK_SECRETS`, separated by a comma. Remove the old entry after Stripe stops its use.
9. Replace `NECH_RESEND_API_KEY` in Resend and deploy it before you revoke the old key. Keep an old `NECH_SECRET_KEYS` entry for at least 24 hours, because waiting list links use it.
10. Set `NECH_INTERNAL_CLIENT_IP_SECRET` to the same new value on `nech-api` and in the project `comonad/nech-app`. It needs 32 characters or more. Deploy both. The app signs the address of a person with it, and the API uses this address for the limits of links and of the sign-in of an app. Without the same value in both places, the API counts the address of the caller and not the address of the person.
11. `NECH_OAUTH_COOKIE_SECRET` of the project `comonad/nech-app` has no overlap. It needs 32 characters or more. A new value ends each waiting sign-in of an AI and each kept typed text. It also ends each guest in a browser when `NECH_GUEST_SESSION_COOKIE_SECRET` is absent. Tell the guests before, because each one then needs a new link.

## Verify

During the rollout, use an MCP session signed with each key ID on different machines.
Examine a webhook delivery with each active webhook secret.
Read `/api/ready` of the app. `typedText` is `true` when the app can keep typed texts.
Examine a scanner verdict, an AI operation, and a shared rate limit with the replacement credentials.
Examine a signed Stripe event before you retire the old secret.
