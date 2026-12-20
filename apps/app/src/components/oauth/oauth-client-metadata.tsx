"use client";

import {
  classifyClientMetadataHostRelation,
  validateCimdClientIdUri,
  validateClientMetadataUri,
  type ClientMetadataUriField,
} from "@nech/contracts";
import { Button } from "@nech/ui";
import { ExternalLink, ImageIcon } from "lucide-react";
import * as React from "react";
import type { VerifiedOAuthSummary } from "./oauth-consent-types";

interface ValidatedClientLink {
  readonly field: ClientMetadataUriField;
  readonly label: string;
  readonly uri: string;
  readonly hostname: string;
  readonly mismatchHost: string | null;
}

function readSafeClientUri(
  raw: string | undefined,
  field: ClientMetadataUriField,
): { readonly uri: string; readonly hostname: string } | null {
  if (raw === undefined) return null;
  const checked = validateClientMetadataUri(raw, field);
  return checked.ok ? { uri: checked.uri, hostname: checked.hostname } : null;
}

function resolveVerifiedCimdHost(summary: VerifiedOAuthSummary): string | null {
  if (summary.clientIdKind === "dcr") {
    return null;
  }
  const checked = validateCimdClientIdUri(summary.clientId);
  return checked.ok ? checked.hostname : null;
}

function describeHostMismatch(
  metadataHost: string,
  redirectUri: string,
): string | null {
  const relation = classifyClientMetadataHostRelation(
    metadataHost,
    redirectUri,
  );
  switch (relation.kind) {
    case "different_host":
      return relation.redirectHost;
    case "same_host":
    case "native_redirect":
      return null;
    default: {
      const unhandled: never = relation;
      return unhandled;
    }
  }
}

export function OAuthClientMetadata({
  summary,
}: {
  readonly summary: VerifiedOAuthSummary;
}): React.JSX.Element | null {
  const cimdHost = resolveVerifiedCimdHost(summary);
  const safeLogo = readSafeClientUri(summary.logoUri, "logo_uri");
  const safeClient = readSafeClientUri(summary.clientUri, "client_uri");
  const safePolicy = readSafeClientUri(summary.policyUri, "policy_uri");
  const safeTos = readSafeClientUri(summary.tosUri, "tos_uri");

  const [logoState, setLogoState] = React.useState<{
    readonly uri: string | null;
    readonly status: "idle" | "requested" | "failed";
  }>({ uri: safeLogo?.uri ?? null, status: "idle" });

  const activeLogoStatus =
    logoState.uri === (safeLogo?.uri ?? null) ? logoState.status : "idle";

  const links: ValidatedClientLink[] = [];
  if (safeClient !== null) {
    links.push({
      field: "client_uri",
      label: "Website",
      uri: safeClient.uri,
      hostname: safeClient.hostname,
      mismatchHost: describeHostMismatch(
        safeClient.hostname,
        summary.redirectUri,
      ),
    });
  }
  if (safePolicy !== null) {
    links.push({
      field: "policy_uri",
      label: "Privacy policy",
      uri: safePolicy.uri,
      hostname: safePolicy.hostname,
      mismatchHost: describeHostMismatch(
        safePolicy.hostname,
        summary.redirectUri,
      ),
    });
  }
  if (safeTos !== null) {
    links.push({
      field: "tos_uri",
      label: "Terms of service",
      uri: safeTos.uri,
      hostname: safeTos.hostname,
      mismatchHost: describeHostMismatch(safeTos.hostname, summary.redirectUri),
    });
  }

  if (cimdHost === null && safeLogo === null && links.length === 0) {
    return null;
  }

  const cimdRedirectMismatchHost =
    cimdHost !== null
      ? describeHostMismatch(cimdHost, summary.redirectUri)
      : null;

  const logoMismatchHost =
    safeLogo !== null
      ? describeHostMismatch(safeLogo.hostname, summary.redirectUri)
      : null;

  const hasDeclaredExtras = safeLogo !== null || links.length > 0;
  const description =
    cimdHost !== null
      ? hasDeclaredExtras
        ? `Loaded from the client metadata document for ${summary.clientName}. Links and logos are self-declared and not verified by Nech.`
        : `Loaded from the client metadata document for ${summary.clientName}.`
      : `Provided by ${summary.clientName} during registration and not verified by Nech.`;

  return (
    <section
      aria-label="Client-declared details"
      className="min-w-0 space-y-2.5 rounded-lg border border-edge bg-surface-subtle p-3 text-xs"
    >
      <div className="space-y-0.5">
        <p className="font-semibold text-ink">Client-declared details</p>
        <p className="break-words text-ink-muted">{description}</p>
      </div>

      {cimdHost !== null ? (
        <div className="min-w-0 space-y-1 rounded-md border border-edge bg-surface px-2.5 py-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium text-ink">Client metadata host</span>
            <span
              data-testid="cimd-metadata-host"
              className="break-all font-mono text-ink"
            >
              {cimdHost}
            </span>
          </div>
          <p className="break-words text-ink-muted">
            Fetched over HTTPS from this client metadata document URL.
          </p>
          {cimdRedirectMismatchHost !== null ? (
            <p
              data-testid="cimd-redirect-host-mismatch"
              className="break-words text-warning"
            >
              Redirect URI host (
              <span className="break-all">{cimdRedirectMismatchHost}</span>)
              differs from client metadata host (
              <span className="break-all">{cimdHost}</span>).
            </p>
          ) : null}
        </div>
      ) : null}

      {safeLogo !== null ? (
        <div className="min-w-0 space-y-1.5">
          {activeLogoStatus === "idle" ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-auto min-h-8 max-w-full justify-start whitespace-normal py-1.5 text-left"
              onClick={() =>
                setLogoState({ uri: safeLogo.uri, status: "requested" })
              }
            >
              <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">
                Preview client logo (
                <span className="break-all">{safeLogo.hostname}</span>)
              </span>
            </Button>
          ) : activeLogoStatus === "requested" ? (
            <div className="flex min-w-0 items-center gap-2.5">
              <img
                src={safeLogo.uri}
                alt={`${summary.clientName} logo`}
                width={36}
                height={36}
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={() =>
                  setLogoState({ uri: safeLogo.uri, status: "failed" })
                }
                className="h-9 w-9 shrink-0 rounded-lg border border-edge bg-surface object-contain"
              />
              <span className="min-w-0 break-all text-ink-muted">
                Loaded from {safeLogo.hostname}
              </span>
            </div>
          ) : (
            <p className="break-words text-ink-muted">
              Client logo could not be loaded from{" "}
              <span className="break-all">{safeLogo.hostname}</span>.
            </p>
          )}
          {logoMismatchHost !== null ? (
            <p className="break-words text-warning">
              Logo host (<span className="break-all">{safeLogo.hostname}</span>)
              differs from redirect URI host (
              <span className="break-all">{logoMismatchHost}</span>).
            </p>
          ) : null}
        </div>
      ) : null}

      {links.length > 0 ? (
        <ul className="min-w-0 space-y-1.5">
          {links.map((item) => (
            <li key={item.field} className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <a
                  href={item.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  className="inline-flex items-center gap-1 font-medium text-accent underline underline-offset-2 hover:text-accent-hover"
                >
                  <span>{item.label}</span>
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <span className="break-all font-mono text-ink-muted">
                  {item.hostname}
                </span>
              </div>
              {item.mismatchHost !== null ? (
                <p className="break-words text-warning">
                  Host differs from redirect URI (
                  <span className="break-all">{item.mismatchHost}</span>).
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
