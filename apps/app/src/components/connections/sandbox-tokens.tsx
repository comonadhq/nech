"use client";
import { groupChannels } from "../../lib/channel-groups";
import type {
  ConnectionSummaryDto,
  CredentialSummaryDto,
  CreateSandboxTokenInputDto,
  WorkspaceShellChannelDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
} from "@nech/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  parseSandboxList,
  parseSandboxReceipt,
  parseSandboxRevoked,
  sandboxPermissions,
} from "../../lib/sandbox-tokens";
import { eligible, read } from "./sandbox-channels";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { readJsonSafe } from "../../lib/shared";
import { connectionsBase } from "./connections-api";

type Scope = CreateSandboxTokenInputDto["scopes"][number];
interface Props {
  readonly workspaceSlug: string;
  readonly connection: ConnectionSummaryDto;
  readonly channels: readonly WorkspaceShellChannelDto[];
  readonly credentials: readonly CredentialSummaryDto[];
  readonly apiOrigin: string;
}
function toggle<T>(values: readonly T[], item: T) {
  return values.includes(item)
    ? values.filter((v) => v !== item)
    : [...values, item];
}
const durations = [
  [900, "15 minutes"],
  [3600, "1 hour"],
  [14400, "4 hours"],
  [86400, "24 hours"],
] as const;

export function SandboxTokens(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        Sandbox tokens
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open ? (
          <>
            <DialogBackdrop />
            <DialogContent>
              <SandboxPanel {...props} close={() => setOpen(false)} />
            </DialogContent>
          </>
        ) : null}
      </Dialog>
    </>
  );
}

function SandboxPanel(props: Props & { close: () => void }) {
  const { connection, workspaceSlug, credentials, apiOrigin, close } = props;
  const base =
    connectionsBase(workspaceSlug) + "/" + connection.connectionId + "/sandbox";
  const [creating, setCreating] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [scopes, setScopes] = useState<Scope[]>([
    "messages:read",
    "messages:send",
  ]);
  const [ttl, setTtl] = useState(3600);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const key = ["sandbox", connection.workspaceId, connection.connectionId];
  const list = useQuery({
    queryKey: [...key, "tokens"],
    queryFn: async ({ signal }) => {
      const parsed = parseSandboxList(await read(base, signal));
      if (!parsed) throw Error("Invalid list");
      return parsed.items;
    },
  });
  const rooms = useQuery({
    queryKey: [...key, "channels"],
    queryFn: ({ signal }) => eligible(props, signal),
  });
  const live = credentials.filter(
    (k) =>
      !k.revokedAt && (!k.expiresAt || Date.parse(k.expiresAt) > Date.now()),
  );
  const allowed = (s: Scope) =>
    live.some((k) => k.scopes.some((scope) => scope === s));
  const selected = scopes.filter(allowed);
  const valid =
    selected.length > 0 &&
    ids.length > 0 &&
    live.some((k) =>
      selected.every((s) => k.scopes.some((scope) => scope === s)),
    );
  async function save(id?: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetchWorkspaceApi(
        id ? base + "?credentialId=" + id : base,
        id
          ? { method: "DELETE" }
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                allowedConversationIds: ids,
                scopes: selected,
                ttlSeconds: ttl,
                ...(label.trim() ? { label: label.trim() } : {}),
              }),
            },
      );
      const value = await readJsonSafe(res);
      if (!res.ok) throw Error();
      if (id) {
        if (!parseSandboxRevoked(value)) throw Error();
      } else {
        const receipt = parseSandboxReceipt(value);
        if (!receipt) throw Error();
        setToken(receipt.token);
      }
      await list.refetch();
    } catch {
      setError(
        id
          ? "Nech could not revoke this token. Try again."
          : "Nech could not create this token. Check the channels and permissions, then try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        "NECH_URL=" + apiOrigin + "\nNECH_TOKEN=" + token + "\n",
      );
      setCopied(true);
      setError("");
    } catch {
      setError(
        "Your browser blocked the clipboard. Select the token and copy it.",
      );
    }
  }
  return (
    <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]">
      <DialogTitle>
        {token
          ? "Your sandbox token is ready"
          : creating
            ? "Create sandbox token"
            : "Sandbox tokens"}
      </DialogTitle>
      <DialogDescription>
        {token
          ? "Nech shows this token only once. Copy it before you close this window."
          : creating
            ? "Choose what " +
              connection.participantDisplayName +
              " can do in this sandbox."
            : connection.participantDisplayName}
      </DialogDescription>
      {error ? (
        <Alert tone="danger">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {token ? (
        <>
          <code className="block select-all rounded-md border border-edge bg-surface-subtle p-3 text-sm">
            {token}
          </code>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close}>
              Done
            </Button>
            <Button onClick={() => void copy()}>
              {copied ? "Copied" : "Copy .env snippet"}
            </Button>
          </div>
        </>
      ) : list.isError || rooms.isError ? (
        <>
          <Alert tone="danger">
            <AlertDescription>
              Nech could not load the tokens or channels.
            </AlertDescription>
          </Alert>
          <Button
            onClick={() => {
              void list.refetch();
              void rooms.refetch();
            }}
          >
            Try again
          </Button>
        </>
      ) : !list.data || !rooms.data ? (
        <p>Loading tokens and channels...</p>
      ) : creating ? (
        <>
          <div className="space-y-1">
            <Label htmlFor="sandbox-label">Label (optional)</Label>
            <Input
              id="sandbox-label"
              maxLength={80}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Channels</legend>
            {groupChannels(rooms.data).groups.map(({ path, items }) => {
              const next = [
                ...new Set([...ids, ...items.map((c) => c.conversationId)]),
              ];
              const selected = next.length === ids.length;
              return (
                <Button
                  key={path}
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-11 max-w-full"
                  aria-pressed={selected}
                  disabled={next.length > 20}
                  onClick={() =>
                    setIds(
                      selected
                        ? ids.filter(
                            (id) => !items.some((c) => c.conversationId === id),
                          )
                        : next,
                    )
                  }
                >
                  <span className="truncate">{path}</span>
                </Button>
              );
            })}
            <div className="grid max-h-36 gap-2 overflow-y-auto sm:grid-cols-2">
              {rooms.data.map(({ conversationId: id, name, groupPath }) => (
                <div key={id} className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    id={id}
                    checked={ids.includes(id)}
                    disabled={ids.length >= 20 && !ids.includes(id)}
                    onCheckedChange={() => setIds(toggle(ids, id))}
                  />
                  <Label
                    htmlFor={id}
                    className="flex min-h-11 min-w-0 flex-wrap items-center gap-1"
                  >
                    #{name}
                    {groupPath ? (
                      <span className="text-xs text-ink-muted">
                        {groupPath}
                      </span>
                    ) : null}
                  </Label>
                </div>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Permissions</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {sandboxPermissions
                .filter(([s]) => allowed(s))
                .map(([s, text]) => (
                  <div key={s} className="flex items-center gap-2">
                    <Checkbox
                      id={"sandbox-" + s}
                      checked={selected.includes(s)}
                      onCheckedChange={() => setScopes(toggle(scopes, s))}
                    />
                    <Label htmlFor={"sandbox-" + s}>{text}</Label>
                  </div>
                ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">
              Access ends after
            </legend>
            <div className="flex flex-wrap gap-1">
              {durations.map(([seconds, text]) => (
                <Button
                  key={seconds}
                  type="button"
                  size="sm"
                  aria-pressed={seconds === ttl}
                  variant={ttl === seconds ? "primary" : "secondary"}
                  onClick={() => setTtl(seconds)}
                >
                  {text}
                </Button>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setCreating(false)}
            >
              Back
            </Button>
            <Button disabled={busy || !valid} onClick={() => void save()}>
              Create sandbox token
            </Button>
          </div>
        </>
      ) : (
        <>
          {list.data.length === 0 ? (
            <p className="text-sm text-ink-muted">No active sandbox tokens.</p>
          ) : null}
          {list.data.map((item) => (
            <div
              key={item.credentialId}
              className="flex items-center justify-between gap-3 border-b border-edge pb-3 text-sm"
            >
              <div className="min-w-0 space-y-1">
                <strong>{item.label ?? "Sandbox"}</strong>
                <p>
                  {item.allowedConversationIds
                    .map(
                      (id) =>
                        rooms.data.find((room) => room.conversationId === id)
                          ?.name ?? "Unavailable channel",
                    )
                    .join(", ")}
                </p>
                <p className="text-ink-muted">
                  {sandboxPermissions
                    .filter(([s]) => item.scopes.includes(s))
                    .map(([, name]) => name)
                    .join(", ")}
                </p>
                <p>Expires {new Date(item.expiresAt).toLocaleString()}</p>
              </div>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void save(item.credentialId)}
              >
                Revoke
              </Button>
            </div>
          ))}
          {!rooms.data.length ? (
            <p>Add this AI to a channel first.</p>
          ) : !live.length ? (
            <p>Give this connection an active token first.</p>
          ) : (
            <Button onClick={() => setCreating(true)}>
              Create sandbox token
            </Button>
          )}
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
        </>
      )}
    </div>
  );
}
