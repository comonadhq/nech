"use client";

import {
  describeWorkspaceNamingRejection,
  formatWorkspaceUrl,
  parseWorkspaceNaming,
  slugifyWorkspaceName,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import * as React from "react";
import { useOptionalQueryClient } from "../providers";
import { useEarlyText } from "../use-early-text";
import { createWorkspaceRequest } from "./auth-api";
import { resolveWorkspaceAttemptKey } from "./auth-view-model";

export interface CreateWorkspaceFormProps {
  readonly idPrefix?: string | undefined;
  readonly onCreated?: ((workspaceSlug: string) => void) | undefined;
}

export function CreateWorkspaceForm({
  idPrefix = "create-ws",
  onCreated,
}: CreateWorkspaceFormProps): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const [name, setName] = useEarlyText(`${idPrefix}-name`);
  const [ownSlug, setOwnSlug] = useEarlyText(`${idPrefix}-slug`);
  const [slugEdited, setSlugEdited] = React.useState(false);
  const slug =
    slugEdited || ownSlug !== "" ? ownSlug : slugifyWorkspaceName(name);
  const [displayName, setDisplayName] = useEarlyText(
    `${idPrefix}-display-name`,
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const attemptKeyRef = React.useRef<{
    readonly fingerprint: string;
    readonly key: string;
  } | null>(null);
  const pendingCreateRef = React.useRef<{
    readonly slug: string;
    readonly name: string;
    readonly displayName: string;
    readonly idempotencyKey: string;
  } | null>(null);

  const createMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingCreateRef.current;
        pendingCreateRef.current = null;
        if (pending === null) {
          return {
            kind: "error" as const,
            message: "Unable to create workspace.",
          };
        }
        return createWorkspaceRequest(pending);
      },
    },
    queryClient,
  );

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (createMutation.isPending) return;
    setErrorMessage(null);

    const trimmedName = name.trim();
    const normalizedSlug = slug.trim().toLowerCase();
    const trimmedDisplay = displayName.trim();
    if (trimmedName === "" || normalizedSlug === "") {
      setErrorMessage("Workspace name and URL slug are required.");
      return;
    }
    const checkedNaming = parseWorkspaceNaming({ name, slug });
    if (!checkedNaming.ok) {
      setErrorMessage(
        describeWorkspaceNamingRejection(checkedNaming.rejection),
      );
      return;
    }

    const fingerprint = `${normalizedSlug}|${trimmedName}|${trimmedDisplay}`;
    const activeKey = resolveWorkspaceAttemptKey({
      previousFingerprint: attemptKeyRef.current?.fingerprint ?? null,
      previousKey: attemptKeyRef.current?.key ?? null,
      nextFingerprint: fingerprint,
      freshKey: crypto.randomUUID(),
    });
    attemptKeyRef.current = { fingerprint, key: activeKey };
    pendingCreateRef.current = {
      slug: normalizedSlug,
      name: trimmedName,
      displayName: trimmedDisplay,
      idempotencyKey: activeKey,
    };

    try {
      const outcome = await createMutation.mutateAsync();

      switch (outcome.kind) {
        case "unauthenticated":
          window.location.assign("/login?next=%2Fonboarding");
          return;
        case "error":
          setErrorMessage(outcome.message);
          return;
        case "created":
          attemptKeyRef.current = null;
          if (onCreated !== undefined) {
            onCreated(outcome.slug);
          } else {
            window.location.assign(
              `/w/${encodeURIComponent(outcome.slug)}/channels/general`,
            );
          }
          return;
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    } finally {
      pendingCreateRef.current = null;
      createMutation.reset();
    }
  }

  const submitting = createMutation.isPending;
  const trimmedSlug = slug.trim().toLowerCase();
  const liveNamingWarning = React.useMemo(() => {
    if (name.trim() === "" && trimmedSlug === "") return null;
    const checked = parseWorkspaceNaming({
      ...(name.trim() !== "" ? { name } : {}),
      ...(trimmedSlug !== "" ? { slug } : {}),
    });
    return checked.ok
      ? null
      : describeWorkspaceNamingRejection(checked.rejection);
  }, [name, slug, trimmedSlug]);

  return (
    <form
      method="post"
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-4"
    >
      {errorMessage !== null ? (
        <Alert tone="danger">
          <AlertTitle>Could not create workspace</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <Field name={`${idPrefix}-name`}>
        <FieldLabel htmlFor={`${idPrefix}-name`}>Workspace name</FieldLabel>
        <Input
          id={`${idPrefix}-name`}
          name="name"
          required
          placeholder="Acme Robotics"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setErrorMessage(null);
          }}
          disabled={submitting}
        />
      </Field>

      <Field name={`${idPrefix}-slug`}>
        <FieldLabel htmlFor={`${idPrefix}-slug`}>Workspace URL slug</FieldLabel>
        <Input
          id={`${idPrefix}-slug`}
          name="slug"
          required
          maxLength={63}
          placeholder="acme-robotics"
          value={slug}
          onChange={(e) => {
            setSlugEdited(true);
            setOwnSlug(e.target.value);
            setErrorMessage(null);
          }}
          disabled={submitting}
        />
        <FieldDescription>
          URL preview:{" "}
          <span className="font-mono text-ink">
            {formatWorkspaceUrl(trimmedSlug || "acme-robotics")}
          </span>
        </FieldDescription>
      </Field>

      {liveNamingWarning !== null && errorMessage === null ? (
        <p className="text-xs text-danger">{liveNamingWarning}</p>
      ) : null}

      <Field name={`${idPrefix}-display-name`}>
        <FieldLabel htmlFor={`${idPrefix}-display-name`}>
          Your display name (optional)
        </FieldLabel>
        <Input
          id={`${idPrefix}-display-name`}
          name="displayName"
          autoComplete="name"
          maxLength={120}
          placeholder="Workspace Owner"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          disabled={submitting}
        />
      </Field>

      <Button
        type="submit"
        variant="primary"
        disabled={submitting || name.trim() === "" || slug.trim() === ""}
        className="w-full"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>{submitting ? "Creating workspace..." : "Create workspace"}</span>
      </Button>
    </form>
  );
}
