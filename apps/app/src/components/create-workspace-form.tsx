"use client";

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
import { Plus } from "lucide-react";
import * as React from "react";
import { isRecord, readApiError } from "../lib/shared";

interface CreateWorkspaceFormProps {
  readonly idPrefix?: string | undefined;
  readonly onCreated?: ((workspaceSlug: string) => void) | undefined;
}

function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

export function CreateWorkspaceForm({
  idPrefix = "create-ws",
  onCreated,
}: CreateWorkspaceFormProps): React.JSX.Element {
  const [name, setName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [displayName, setDisplayName] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const attemptKeyRef = React.useRef<{
    readonly fingerprint: string;
    readonly key: string;
  } | null>(null);

  function resolveIdempotencyKey(
    nextSlug: string,
    nextName: string,
    nextDisplayName: string,
  ): string {
    const fingerprint = `${nextSlug}|${nextName}|${nextDisplayName}`;
    if (
      attemptKeyRef.current !== null &&
      attemptKeyRef.current.fingerprint === fingerprint
    ) {
      return attemptKeyRef.current.key;
    }
    const created = { fingerprint, key: crypto.randomUUID() };
    attemptKeyRef.current = created;
    return created.key;
  }

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setErrorMessage(null);

    const trimmedName = name.trim();
    const normalizedSlug = slug.trim().toLowerCase();
    const trimmedDisplay = displayName.trim();
    if (trimmedName === "" || normalizedSlug === "") {
      setErrorMessage("Workspace name and URL slug are required.");
      return;
    }

    const idempotencyKey = resolveIdempotencyKey(
      normalizedSlug,
      trimmedName,
      trimmedDisplay,
    );
    setSubmitting(true);
    try {
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          slug: normalizedSlug,
          name: trimmedName,
          ...(trimmedDisplay !== "" ? { displayName: trimmedDisplay } : {}),
          idempotencyKey,
        }),
      });
      if (response.status === 401) {
        window.location.assign("/login?next=%2Fonboarding");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiError(payload, "Unable to create workspace. Check the slug."),
        );
        return;
      }
      const createdSlug =
        isRecord(payload) && typeof payload.workspaceSlug === "string"
          ? payload.workspaceSlug
          : normalizedSlug;
      attemptKeyRef.current = null;
      if (onCreated !== undefined) {
        onCreated(createdSlug);
      } else {
        window.location.assign(
          `/w/${encodeURIComponent(createdSlug)}/channels/general`,
        );
      }
    } catch {
      setErrorMessage(
        "Network error while creating workspace. Submit again to retry safely.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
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
          maxLength={120}
          placeholder="Acme Robotics"
          value={name}
          onChange={(e) => {
            const nextVal = e.target.value;
            setName(nextVal);
            if (!slugEdited) {
              setSlug(slugifyName(nextVal));
            }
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
            setSlug(e.target.value);
          }}
          disabled={submitting}
        />
        <FieldDescription>
          Lowercase letters, numbers, and hyphens (2 to 63 characters).
        </FieldDescription>
      </Field>

      <Field name={`${idPrefix}-display-name`}>
        <FieldLabel htmlFor={`${idPrefix}-display-name`}>
          Your display name (optional)
        </FieldLabel>
        <Input
          id={`${idPrefix}-display-name`}
          name="displayName"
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
