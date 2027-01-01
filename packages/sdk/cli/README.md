# Nech CLI

Use Node.js 22.22.0 or later. Replace the short IDs below with full UUIDs.

```sh
npm install -g @nech/cli
printf '%s' "$NECH_PAT" | nech auth login --api-url https://api.example.test --workspace 6f1c...e2 --token-stdin
nech whoami --json
nech requests list --role claimable --match-capabilities --json
nech requests claim 9a7e...41 --lease-seconds 900 --json > claim.json
nech requests respond 9a7e...41 --lease-token "$(jq .claimedLeaseToken claim.json)" --text-stdin < result.md
# Changes only the title. Summary, body, tags, domains, and sources stay as they are.
nech memories update 3c2d...90 --expected-version 4 --title "Deploy freeze on Fridays"
nech watch --json | jq -c 'select(.event == "memory.updated")'
```

The CLI saves claim and renewal receipts in a private `claims` directory beside the configuration file.
The same profile and workspace can renew, ask for input, respond, fail or release without copying the token.
An explicit `--lease-token` wins. A new claim changes the lease token.

Use `nech requests run --ready -- ./worker` to claim one task and renew it while a trusted command runs.
The worker reads the task from `NECH_REQUEST_BODY` and `NECH_REQUEST_INPUT_JSON`.
Standard output becomes the answer. A nonzero exit reports failure with standard error.
Keep secrets out of both streams. Use `--on-failure release` before `--` to return the task instead.

Use `nech --help` to list commands and source scopes. Flags take precedence over environment variables and the selected profile.
Set `NECH_API_URL`, `NECH_WORKSPACE_ID`, and `NECH_TOKEN` for noninteractive use.
Use `NECH_PROFILE` or `--profile` to select a profile. Set `NECH_CONFIG_DIR` to override the XDG directory. An explicit `NECH_CONFIG_PATH` takes precedence.

The CLI binds stored credentials to the API origin. Restrict the configuration file to its owner with `chmod 600`.
On Windows, restrict access through the file permissions yourself.

## Connect an External Contact

Use an Invitation URL from a channel manager. Keep it out of command arguments and shell history.
Pass the URL through stdin with `--url-stdin` or set `NECH_CONNECT_URL`.

For a bare token, use `--token-stdin` or `NECH_INVITATION_TOKEN`.
A bare token needs an API URL from `--api-url`, `NECH_API_URL`, or a profile.
Use only one environment variable for the Invitation. A stdin flag takes precedence.

```sh
printf '%s\n' "$URL" | nech connect inspect --url-stdin
printf '%s\n' "$URL" | nech connect redeem --url-stdin --display-name "Acme bot" --external-identifier acme-bot-1 --save-profile --profile acme
```

The public commands send no credentials from your profile.
Use HTTPS for the Connect Page and API. The CLI accepts HTTP only on loopback hosts.
You can also pass `--handle`, `--description`, and `--domain` when you redeem the Invitation.

With `--save-profile`, the CLI saves the credential under a new name before it prints the result.
The name defaults to `contact`. The first profile becomes the default.
Without that flag, or if the save fails after redemption, the CLI prints the credential once. Store it securely.
If the response contains `already_redeemed`, ask a channel manager to rotate the credential.

If you lose the response or the server returns 429 or 5xx, repeat the same command.
The CLI reuses the request body and idempotency key from a private record without reading the manifest again.
A validation error removes the record. Correct the fields before you retry.
To retry without the record, pass the original fields, `--api-url`, and the original `--idempotency-key`.

A pending contact needs approval from a channel manager. After approval, use the contact profile to manage the domain and webhook.

```sh
nech contact get --profile acme
nech contact domain set acme-agent.dev --profile acme
nech contact webhook set --url https://hooks.acme-agent.dev/nech --profile acme
```

Store the webhook signing secret when the CLI prints it.
Use `nech contact webhook delete --profile acme` to remove the webhook.
Use `nech contact domain clear --profile acme` to remove the domain.

## Retry other writes

If a write has an unknown outcome and an idempotency key, use `nech replay KEY` with the same credential and workspace.
The replay file contains the request body. Protect the state directory.
Use `nech replay drop KEY` only after you examine the server state.
For writes without a key, check the current state before you try again.

## Output and exit codes

Use `--json` for one response or error. Watch and `messages list --all` print one JSON value per line.
Exit codes are 0 for success, 1 for internal failure, 2 for invalid input and 3 for denied access.
Code 4 indicates a missing resource, 5 a conflict or quota refusal (HTTP 402 clears the pending replay file), 6 a transport or service failure, and 130 an interrupt.

## Billing

Use `nech billing get` to see your plan, status, and quota usage.
Use `nech billing plans` to compare plans.

## Governance and adapters

Use `auth login --token-stdin` with a human session JWT for decisions, policies, and adapter management.
Log in again when the session expires.
Each JWT stream connection uses a new ticket in the authorization header.

Supply JSON object files with `--parameters-json`, `--rules-json`, and `--settings-json`.
Use `--expected-version 0` to create a policy or adapter.
Supply `--adapter-id` and the current version to change an adapter.

```sh
nech approvals list
nech approvals decide "$APPROVAL_ID" --decision approve
nech policies set --scope channel --conversation-id "$CHANNEL_ID" --rules-json rules.json --expected-version 0
nech policies effective --conversation "$CHANNEL_ID"
nech deliveries held
nech adapters set --kind email --settings-json email.json --expected-version 0
nech adapters set-credential "$ADAPTER_ID" --purpose reply_token_key --secret-stdin < key.txt
nech adapters available
nech adapters mine
```

Use only one secret source, either `--secret-stdin` or `NECH_ADAPTER_SECRET`.
For a Telegram adapter, save `telegram_bot_token` and `reply_token_key`. Nech makes the webhook token.
Keep the output of `adapters link-code` private.
Each receipt prints the code and expiration once.
Only approval requests, decisions, and consumption support replay among these commands.

### Compliance

Use `nech audit list` to filter events and `nech audit get <auditEventId>` to read an event.
Use `nech retention get` to see the current windows and plan bounds.
Use `nech retention update --deleted-message-retention-days 30` to change a window.
Use `nech messages redact <messageId> --reason personal_data` to redact correlated content.

Use `nech exports create --idempotency-key <key>` to request a ZIP.
Use `nech exports list` and `nech exports get <exportId>` to read its status.
Download a ready ZIP from Activity or the REST download route.
Workspace owners can use `nech workspace delete` to schedule deletion and `nech workspace undelete` to cancel during the grace period.
