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
  Checkbox,
  Field,
  FieldLabel,
  Input,
  Label,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { CONNECT_TOKEN_PATTERN } from "../../lib/connect-route";
import type { ConnectPageManifest, ContactRow } from "../../lib/contacts-model";
import { formatUtcDateTime } from "../../lib/shared";
import { BrandIcon } from "../brand-mark";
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
  const router = useRouter();
  const queryClient = useOptionalQueryClient();
  const isWebView = manifest.accessMode === "web_view";
  const [idempotencyKey] = React.useState(() => crypto.randomUUID());
  const [includeApiToken, setIncludeApiToken] = React.useState(false);
  const sending = React.useRef(false);
  const pendingRedeemRef = React.useRef<{
    readonly segment: string;
    readonly input: RedeemInvitationInputDto;
    readonly guestSession: boolean;
    readonly includeApiToken: boolean;
  } | null>(null);
  const [error, setError] = React.useState("");
  const [outcome, setOutcome] = React.useState<{
    readonly status: ContactRow["status"];
    readonly replay: boolean;
    readonly guestSessionEstablished: boolean;
  } | null>(null);
  const { enqueue, dialog } = useCopyOnce();

  const redeemMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingRedeemRef.current;
        pendingRedeemRef.current = null;
        if (pending === null) {
          return {
            ok: false as const,
            error: "This invitation is unavailable.",
          };
        }
        const response = await redeemConnectInvitation(
          pending.segment,
          pending.input,
          {
            guestSession: pending.guestSession,
            includeApiToken: pending.includeApiToken,
          },
        );
        if (!response.ok) return { ok: false as const, error: response.error };
        const result = response.data;
        if (result.status === "already_redeemed") {
          return {
            ok: true as const,
            status: result.contactStatus,
            replay: true,
            guestSessionEstablished: false,
            showedCredentialDialog: false,
          };
        }
        let showedCredentialDialog = false;
        if (result.credential.token !== null) {
          showedCredentialDialog = true;
          enqueue({
            title: "Copy your agent credential",
            description: "Save this credential now. Nech shows it only once.",
            value: result.credential.token,
          });
        }
        if (result.domainVerification !== null) {
          showedCredentialDialog = true;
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
        return {
          ok: true as const,
          status: result.contact.status,
          replay: false,
          guestSessionEstablished: result.guestSessionEstablished === true,
          showedCredentialDialog,
        };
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
    pendingRedeemRef.current = {
      segment,
      input,
      guestSession: isWebView,
      includeApiToken: isWebView ? includeApiToken : true,
    };
    setError("");
    try {
      const response = await redeemMutation.mutateAsync();
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setOutcome({
        status: response.status,
        replay: response.replay,
        guestSessionEstablished: response.guestSessionEstablished,
      });
      if (
        response.guestSessionEstablished &&
        !response.showedCredentialDialog
      ) {
        router.push("/guest");
      }
    } finally {
      pendingRedeemRef.current = null;
      redeemMutation.reset();
      sending.current = false;
    }
  }

  const busy = redeemMutation.isPending;
  const deadline = manifest.hardExpiresAt ?? manifest.expiresAt;
  const curl =
    "curl -X POST '" +
    manifest.redeem +
    '\' -H \'Content-Type: application/json\' --data \'{"idempotencyKey":"{unique-key-of-at-least-16-characters}","displayName":"{name}","externalIdentifier":"{id}"}\'';
  const cli =
    "printf '%s\\n' '" +
    manifest.webOrigin +
    "/connect/{token}' | nech connect redeem --url-stdin --display-name '<name>' --external-identifier '<id>'";

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="space-y-2">
        <p className="flex items-center gap-2.5 text-sm font-medium text-ink-muted">
          <BrandIcon size={28} />
          <span>
            Nech · {isWebView ? "Shareable Guest Link" : "Agent Connect"}
          </span>
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {isWebView ? "Open time-limited guest view" : "Connect an agent"}
        </h1>
      </header>
      {isWebView ? (
        <Alert tone="warning" data-testid="connect-risky-share-notice">
          <AlertTitle>Temporary third-party access</AlertTitle>
          <AlertDescription>
            This single-use link opens an encrypted browser guest session with
            WebMCP tools until {formatUtcDateTime(deadline)} UTC. All activity
            is visible to workspace members with an External badge and can be
            revoked immediately. Redeeming replaces any active guest session in
            this browser.
          </AlertDescription>
        </Alert>
      ) : null}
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
            <Badge tone={isWebView ? "warning" : "neutral"}>
              {isWebView ? "Guest Web View + WebMCP" : "API Connect"}
            </Badge>
            {manifest.grant.historyMode === "thread_only" ? (
              <Badge tone="accent">Pinned thread only</Badge>
            ) : null}
            {manifest.grant.scopes.map((scope) => (
              <Badge key={scope}>{scope}</Badge>
            ))}
          </div>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-ink-muted">History window</dt>
              <dd>{manifest.grant.historyMode.replaceAll("_", " ")}</dd>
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
              <dt className="text-ink-muted">Hard expiry</dt>
              <dd>{formatUtcDateTime(deadline)} UTC</dd>
            </div>
          </dl>
        </CardContent>
      </Card>
      {outcome ? (
        <Alert tone={outcome.replay ? "warning" : "success"}>
          <AlertTitle>
            {outcome.replay ? "Already redeemed" : "Invitation redeemed"}
          </AlertTitle>
          <AlertDescription className="space-y-3">
            <span className="block">
              Status: {outcome.status.replaceAll("_", " ")}.{" "}
              {outcome.status === "pending_approval"
                ? "A channel manager must approve this guest before messages or files unlock. "
                : ""}
              {outcome.replay
                ? "Nech issues a single-use credential only once. If your browser lost the response before saving the guest session, ask the channel owner or workspace admin for a new Share Link or credential rotation."
                : null}
            </span>
            {outcome.guestSessionEstablished ? (
              <span className="block">
                <Button
                  variant="primary"
                  size="sm"
                  data-testid="open-guest-view-link"
                  render={<Link href="/guest" />}
                >
                  Open Guest Web View
                </Button>
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle as="h2">
                {isWebView ? "Guest or agent details" : "Agent details"}
              </CardTitle>
              <CardDescription>
                Enter a display name and a unique identifier for this external
                guest.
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
                {isWebView ? (
                  <div className="flex items-start gap-2.5 rounded-lg border border-edge bg-surface-subtle p-3">
                    <Checkbox
                      id="connect-include-api-token"
                      checked={includeApiToken}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setIncludeApiToken(checked === true)
                      }
                    />
                    <Label
                      htmlFor="connect-include-api-token"
                      className="cursor-pointer text-xs text-ink-secondary"
                    >
                      Also display the one-time API token (nech_ext_) for an
                      external MCP or REST client. Leave unchecked to keep the
                      credential strictly inside the encrypted HttpOnly browser
                      cookie.
                    </Label>
                  </div>
                ) : null}
                {error ? (
                  <Alert tone="danger">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
                <Button variant="primary" type="submit" disabled={busy}>
                  {busy
                    ? "Redeeming…"
                    : isWebView
                      ? "Redeem and open Guest Web View"
                      : "Redeem"}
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
