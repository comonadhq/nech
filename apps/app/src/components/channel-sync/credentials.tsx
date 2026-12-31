"use client";
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  announce,
} from "@nech/ui";
import { useId, useRef, useState } from "react";
import {
  beginEphemeralMutation,
  consumeEphemeralMutation,
  initialEphemeralMutationState,
  settleEphemeralMutation,
} from "../../lib/ephemeral-mutation";
import { saveSync, type Sync } from "./sync-context";

function Secret({
  url,
  kind,
}: {
  url: string;
  kind: "api_token" | "webhook_secret";
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const run = useRef(initialEphemeralMutationState<string>());
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">(
    "idle",
  );
  const token = kind === "api_token";
  const label = token ? "API token" : "Webhook signing secret";
  async function submit() {
    if (!field.current) return;
    const value = field.current.value;
    field.current.value = "";
    const start = beginEphemeralMutation(run.current, value);
    if (!start.accepted) return;
    const consumed = consumeEphemeralMutation(start.state, start.runId);
    run.current = consumed.state;
    setState("saving");
    try {
      await saveSync(url, { credentialKind: kind, secret: consumed.payload });
      setState("saved");
      announce(label + " saved.");
    } catch {
      setState("failed");
    } finally {
      run.current = settleEphemeralMutation(run.current, start.runId).state;
    }
  }
  return (
    <form
      method="post"
      data-testid={kind}
      autoComplete="off"
      className="space-y-1"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        ref={field}
        type="password"
        autoComplete="off"
        required
        pattern="[!-~]{16,512}"
        minLength={16}
        maxLength={512}
        disabled={state === "saving"}
        onChange={() => setState("idle")}
      />
      <Button
        type="submit"
        size="sm"
        variant="secondary"
        disabled={state === "saving"}
      >
        {token ? "Save API token" : "Save webhook signing secret"}
      </Button>
      {state === "saved" ? (
        <span className="ml-2 text-xs text-ink-secondary">Saved</span>
      ) : null}
      {state === "failed" ? (
        <Alert tone="danger">
          <AlertDescription>
            Nech could not save the {label}. Enter it again and try again.
          </AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
export function Credentials({
  sync,
  id,
}: {
  sync: Pick<Sync, "base" | "apiOrigin">;
  id: string;
}) {
  const url = sync.apiOrigin + "/v1/channel-syncs/" + id + "/webhook";
  const save = sync.base + "/" + id + "/credentials";
  const [copy, setCopy] = useState("");
  return (
    <div className="min-w-0 space-y-3 text-sm">
      <p>Saving a new value replaces the old one. Nech never shows it again.</p>
      <Secret url={save} kind="api_token" />
      <Secret url={save} kind="webhook_secret" />
      <p>Use this URL for signed webhooks.</p>
      <p className="select-all text-xs text-ink-secondary [overflow-wrap:anywhere]">
        {url}
      </p>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopy("Copied.");
          } catch {
            setCopy("Select the URL and copy it.");
          }
        }}
      >
        Copy webhook URL
      </Button>
      <span aria-live="polite" className="ml-2 text-xs">
        {copy}
      </span>
    </div>
  );
}
