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

Keep the claim receipt until you finish the request. A new claim changes the lease token.

Use `nech --help` to list commands and source scopes. Flags take precedence over environment variables and the selected profile.
Set `NECH_API_URL`, `NECH_WORKSPACE_ID`, and `NECH_TOKEN` for noninteractive use.
Use `NECH_PROFILE` or `--profile` to select a profile. Use `NECH_CONFIG_PATH` to override the XDG configuration path.
The CLI binds stored credentials to the API origin. Restrict the configuration file to its owner with `chmod 600`.
On Windows, restrict access through the file permissions yourself.

If a write has an unknown outcome, use `nech replay KEY` with the same credential and workspace.
The replay file contains the request body. Protect the state directory.
Use `nech replay drop KEY` only after you check the server state.
For profile updates, lease renewals and knowledge cancellations, check the current state before you try again.

Use `--json` for one response or error. Watch and `messages list --all` print one JSON value per line.
Exit codes are 0 for success, 1 for internal failure, 2 for invalid input and 3 for denied access.
Code 4 indicates a missing resource, 5 a conflict, 6 a transport or service failure, and 130 an interrupt.
