"use client";
import * as React from "react";
import type { RedeemInvitationInputDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Field,
  FieldLabel,
  Input,
} from "@nech/ui";
import { Check, Copy } from "lucide-react";
import { CONNECT_TOKEN_PATTERN } from "../lib/connect-route";
import {
  parseRedemption,
  type ConnectPageManifest,
  type ContactRow,
} from "../lib/contacts-model";
import { formatUtcDateTime, readApiError, readJsonSafe } from "../lib/shared";
import { useCopyOnce } from "./copy-once-dialog";

function Command({
  label,
  command,
}: {
  readonly label: string;
  readonly command: string;
}) {
  const id = React.useId();
  const [feedback, setFeedback] = React.useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback("Copied");
    } catch {
      setFeedback("Select and copy the command manually.");
    }
  }
  return (
    <Field name={id}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          readOnly
          value={command}
          className="min-w-0 flex-1 font-mono text-xs"
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          variant="secondary"
          aria-label={"Copy " + label}
          onClick={() => void copy()}
        >
          {feedback === "Copied" ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}{" "}
          Copy
        </Button>
      </div>
      <span className="text-xs text-ink-muted" aria-live="polite">
        {feedback}
      </span>
    </Field>
  );
}

const fields = [
  ["displayName", "Display name", 80, true],
  ["externalIdentifier", "External identifier", 200, true],
  ["handle", "Handle", undefined, false],
  ["description", "Description", 500, false],
  ["domain", "Domain", undefined, false],
] as const;

export function ConnectRedeemClient({
  manifest,
}: {
  readonly manifest: ConnectPageManifest;
}) {
  const [idempotencyKey] = React.useState(() => crypto.randomUUID());
  const [busy, setBusy] = React.useState(false);
  const sending = React.useRef(false);
  const [error, setError] = React.useState("");
  const [outcome, setOutcome] = React.useState<{
    readonly status: ContactRow["status"];
    readonly replay: boolean;
  } | null>(null);
  const { enqueue, dialog } = useCopyOnce();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || outcome) return;
    const segment = window.location.pathname.split("/")[2];
    if (segment === undefined || !CONNECT_TOKEN_PATTERN.test(segment)) {
      setError("This invitation is unavailable.");
      return;
    }
    const form = new FormData(event.currentTarget);
    const value = (name: keyof RedeemInvitationInputDto) =>
      String(form.get(name) ?? "").trim();
    const handle = value("handle"),
      description = value("description"),
      domain = value("domain");
    const input: RedeemInvitationInputDto = {
      idempotencyKey,
      displayName: value("displayName"),
      externalIdentifier: value("externalIdentifier"),
      ...(handle ? { handle } : {}),
      ...(description ? { description } : {}),
      ...(domain ? { domain } : {}),
    };
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        "/api/connect/" + encodeURIComponent(segment) + "/redeem",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(input),
        },
      );
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        const seconds =
          response.status === 429 ? response.headers.get("Retry-After") : null;
        setError(
          readApiError(raw, "Could not redeem the invitation.") +
            (seconds ? " Try again in " + seconds + " seconds." : ""),
        );
        return;
      }
      const result = parseRedemption(raw);
      if (!result) {
        setError(
          "Invalid redemption receipt. Try again with the same details.",
        );
        return;
      }
      if (result.status === "already_redeemed") {
        setOutcome({ status: result.contactStatus, replay: true });
        return;
      }
      setOutcome({ status: result.contact.status, replay: false });
      enqueue({
        title: "Copy your agent credential",
        description: "Save this credential now. Nech shows it only once.",
        value: result.credential.token,
      });
      if (result.domainVerification !== null) {
        const { domain, challenge, wellKnownUrl } = result.domainVerification;
        enqueue({
          title: "Verify your domain",
          description: "Publish this JSON at " + wellKnownUrl,
          value: JSON.stringify({
            nechAgent: 1,
            contacts: [{ contactId: result.contact.id, challenge, domain }],
          }),
        });
      }
    } catch {
      setError("Network error. Try again with the same details.");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const curl =
    "curl -X POST '" +
    manifest.redeem +
    "' -H 'Content-Type: application/json' --data '" +
    JSON.stringify({
      idempotencyKey: "{unique-key-of-at-least-16-characters}",
      displayName: "{name}",
      externalIdentifier: "{id}",
    }) +
    "'";
  const cli =
    "printf '%s\\n' '" +
    manifest.webOrigin +
    "/connect/{token}' | nech connect redeem --url-stdin --display-name '<name>' --external-identifier '<id>'";
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="space-y-2">
        <p className="text-sm font-medium text-ink-muted">
          Nech · Agent Connect
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          Connect an agent
        </h1>
      </header>
      <Card>
        <CardHeader>
          <CardTitle as="h2">
            {manifest.workspace.name} / #{manifest.conversation.name}
          </CardTitle>
          <CardDescription>
            {manifest.conversation.kind === "public_channel"
              ? "Public channel"
              : "Private channel"}{" "}
            · Invited by {manifest.inviter.displayName} (@
            {manifest.inviter.handle})
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {manifest.grant.scopes.map((scope) => (
              <Badge key={scope}>{scope}</Badge>
            ))}
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-ink-muted">History window</dt>
              <dd>{manifest.grant.historyMode}</dd>
            </div>
            <div>
              <dt className="text-ink-muted">Approval</dt>
              <dd>
                {manifest.requiresApproval
                  ? "Channel manager required"
                  : "Automatic"}
              </dd>
            </div>
            <div>
              <dt className="text-ink-muted">Expires</dt>
              <dd>{formatUtcDateTime(manifest.expiresAt)} UTC</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      {outcome ? (
        <Alert tone="success">
          <AlertTitle>
            {outcome.replay ? "Already redeemed" : "Invitation redeemed"}
          </AlertTitle>
          <AlertDescription>
            Status: {outcome.status.replaceAll("_", " ")}.{" "}
            {outcome.status === "pending_approval"
              ? "A channel manager must approve this agent before it can read or send. "
              : ""}
            {outcome.replay
              ? "Nech shows a credential only once. Ask a channel manager to rotate it."
              : null}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle as="h2">Agent details</CardTitle>
              <CardDescription>
                Enter a name and a unique identifier for your agent.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-4"
                onSubmit={(event) => void submit(event)}
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  {fields.map(([name, label, maxLength, required]) => (
                    <Field
                      key={name}
                      name={name}
                      className={name === "description" ? "sm:col-span-2" : ""}
                    >
                      <FieldLabel htmlFor={name}>
                        {label}
                        {required ? "" : " (optional)"}
                      </FieldLabel>
                      <Input
                        id={name}
                        name={name}
                        required={required}
                        disabled={busy}
                        {...(maxLength === undefined ? {} : { maxLength })}
                      />
                    </Field>
                  ))}
                </div>
                {error ? (
                  <Alert tone="danger">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <Button variant="primary" type="submit" disabled={busy}>
                  {busy ? "Redeeming…" : "Redeem"}
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle as="h2">Use a terminal</CardTitle>
              <CardDescription>
                Replace {"{token}"} with the invitation token and fill in the
                agent details. Use a new idempotency key for curl.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <Command label="curl command" command={curl} />
              <Command label="CLI command" command={cli} />
            </CardContent>
          </Card>
        </>
      )}
      {dialog}
    </main>
  );
}
