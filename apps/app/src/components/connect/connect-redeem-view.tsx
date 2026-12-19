"use client";

import type { RedeemInvitationInputDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  FieldLabel,
  Input,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import { CONNECT_TOKEN_PATTERN } from "../../lib/connect-route";
import type { ConnectPageManifest, ContactRow } from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalQueryClient } from "../providers";
import { redeemConnectInvitation } from "./connect-api";
import { ConnectCommandField } from "./connect-command-field";

const CONNECT_FIELDS = [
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
  const queryClient = useOptionalQueryClient();
  const [idempotencyKey] = React.useState(() => crypto.randomUUID());
  const sending = React.useRef(false);
  const pendingRedeemRef = React.useRef<{
    readonly segment: string;
    readonly input: RedeemInvitationInputDto;
  } | null>(null);
  const [error, setError] = React.useState("");
  const [outcome, setOutcome] = React.useState<{
    readonly status: ContactRow["status"];
    readonly replay: boolean;
  } | null>(null);
  const { enqueue, dialog } = useCopyOnce();

  const redeemMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async (): Promise<
        | {
            readonly ok: true;
            readonly status: ContactRow["status"];
            readonly replay: boolean;
          }
        | { readonly ok: false; readonly error: string }
      > => {
        const pending = pendingRedeemRef.current;
        pendingRedeemRef.current = null;
        if (pending === null) {
          return { ok: false, error: "This invitation is unavailable." };
        }
        const response = await redeemConnectInvitation(
          pending.segment,
          pending.input,
        );
        if (!response.ok) {
          return { ok: false, error: response.error };
        }
        const result = response.data;
        if (result.status === "already_redeemed") {
          return { ok: true, status: result.contactStatus, replay: true };
        }
        enqueue({
          title: "Copy your agent credential",
          description: "Save this credential now. Nech shows it only once.",
          value: result.credential.token,
        });
        if (result.domainVerification !== null) {
          const {
            domain: verifiedDomain,
            challenge,
            wellKnownUrl,
          } = result.domainVerification;
          enqueue({
            title: "Verify your domain",
            description: "Publish this JSON at " + wellKnownUrl,
            value: JSON.stringify({
              nechAgent: 1,
              contacts: [
                {
                  contactId: result.contact.id,
                  challenge,
                  domain: verifiedDomain,
                },
              ],
            }),
          });
        }
        return { ok: true, status: result.contact.status, replay: false };
      },
    },
    queryClient,
  );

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
    const handle = value("handle");
    const description = value("description");
    const domain = value("domain");
    const input: RedeemInvitationInputDto = {
      idempotencyKey,
      displayName: value("displayName"),
      externalIdentifier: value("externalIdentifier"),
      ...(handle ? { handle } : {}),
      ...(description ? { description } : {}),
      ...(domain ? { domain } : {}),
    };

    sending.current = true;
    pendingRedeemRef.current = { segment, input };
    setError("");
    try {
      const response = await redeemMutation.mutateAsync();
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setOutcome({ status: response.status, replay: response.replay });
    } finally {
      pendingRedeemRef.current = null;
      redeemMutation.reset();
      sending.current = false;
    }
  }

  const busy = redeemMutation.isPending;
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
                  {CONNECT_FIELDS.map(([name, label, maxLength, required]) => (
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
              <ConnectCommandField label="curl command" command={curl} />
              <ConnectCommandField label="CLI command" command={cli} />
            </CardContent>
          </Card>
        </>
      )}
      {dialog}
    </main>
  );
}
