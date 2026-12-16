"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import type {
  ListAdaptersResponseDto,
  ListAvailableAdaptersResponseDto,
  ListAdapterBindingsResponseDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  Input,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  Label,
} from "@nech/ui";
import { Choice, ConfirmAction, TextField, Check } from "./workspace-chrome";
import { useCopyOnce } from "./copy-once-dialog";
import {
  CREDENTIAL_PURPOSES,
  type CredentialForm,
} from "../lib/adapters-model";
import { governanceResponses, workspaceRequest } from "../lib/governance-model";
type Adapter = ListAdaptersResponseDto["adapters"][number];
type Bindings = ListAdapterBindingsResponseDto["bindings"];
type Props = {
  workspaceSlug: string;
  available: ListAvailableAdaptersResponseDto["adapters"];
  mine: Bindings;
  adapters: readonly Adapter[] | null;
  bindings: Bindings;
};
function Credential({
  workspaceSlug,
  adapter,
}: {
  workspaceSlug: string;
  adapter: Adapter;
}) {
  const purposes =
    CREDENTIAL_PURPOSES[adapter.kind === "email" ? "email" : "telegram"];
  const [purpose, setPurpose] = useState<string>(purposes[0]),
    [secret, setSecret] = useState(""),
    [open, setOpen] = useState(false);
  const [form, setForm] = useState<CredentialForm>({ kind: "idle" });
  async function save() {
    setSecret("");
    setForm({ kind: "saving", purpose });
    const { data, status } = await workspaceRequest(
      workspaceSlug,
      "adapters/" + adapter.adapterId + "/credentials",
      { purpose, secret },
    );
    if (status === 200 && governanceResponses.setAdapterCredential(data))
      setForm({ kind: "saved", purpose, outcome: data.outcome });
    else
      setForm({ kind: "error", purpose, message: "Credential update failed." });
  }
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Set credential
      </Button>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          setSecret("");
          setForm({ kind: "idle" });
        }}
      >
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Set credential</DialogTitle>
          <DialogDescription>{adapter.displayName}</DialogDescription>
          <Choice
            label="Purpose"
            value={purpose}
            options={purposes}
            onChange={(v) => {
              setPurpose(v);
              setSecret("");
            }}
          />
          <Label htmlFor={"secret-" + adapter.adapterId}>Secret</Label>
          <Input
            id={"secret-" + adapter.adapterId}
            type="password"
            autoComplete="off"
            value={secret}
            disabled={form.kind === "saving"}
            onChange={(e) => setSecret(e.target.value)}
          />
          <p aria-live="polite">
            {form.kind === "saved"
              ? form.outcome
              : form.kind === "error"
                ? form.message
                : ""}
          </p>
          <Button
            disabled={!secret || form.kind === "saving"}
            onClick={() => void save()}
          >
            Save credential
          </Button>
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}
function AdapterForm({
  workspaceSlug,
  adapter,
}: {
  workspaceSlug: string;
  adapter?: Adapter;
}) {
  const router = useRouter();
  const [kind, setKind] = useState(adapter?.kind ?? "email"),
    [displayName, setName] = useState(adapter?.displayName ?? ""),
    [emailFrom, setFrom] = useState(adapter?.emailFrom ?? ""),
    [emailReplyDomain, setDomain] = useState(adapter?.emailReplyDomain ?? ""),
    [telegramBotUsername, setUsername] = useState(
      adapter?.telegramBotUsername ?? "",
    ),
    [active, setActive] = useState(adapter?.status !== "disabled");
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const settings = {
      displayName,
      status: active ? "active" : "disabled",
      ...(kind === "email"
        ? { emailFrom, emailReplyDomain }
        : { telegramBotUsername }),
    };
    const { status, data } = await workspaceRequest(workspaceSlug, "adapters", {
      adapterId: adapter?.adapterId ?? null,
      expectedVersion: adapter?.version ?? 0,
      kind,
      settings,
    });
    setBusy(false);
    if (status === 200 && governanceResponses.setAdapter(data)) {
      setMessage("Adapter saved.");
      router.refresh();
    } else
      setMessage(
        status === 409
          ? "Adapter changed. Reload before saving."
          : "Check the adapter settings.",
      );
  }
  return (
    <div className="space-y-3">
      {adapter ? null : (
        <Choice
          label="Adapter kind"
          options={["email", "telegram"]}
          value={kind}
          onChange={setKind}
        />
      )}
      <TextField label="Display name" value={displayName} onChange={setName} />
      {kind === "email" ? (
        <>
          <TextField label="Email from" value={emailFrom} onChange={setFrom} />
          <TextField
            label="Email reply domain"
            value={emailReplyDomain}
            onChange={setDomain}
          />
        </>
      ) : (
        <TextField
          label="Telegram bot username"
          value={telegramBotUsername}
          onChange={setUsername}
        />
      )}
      <Check label="Active" checked={active} onChange={setActive} />
      <Button disabled={busy || !displayName} onClick={() => void save()}>
        {adapter ? "Save adapter" : "Create adapter"}
      </Button>
      <p aria-live="polite">{message}</p>
    </div>
  );
}
export function AdaptersClient({
  workspaceSlug,
  available,
  mine,
  adapters,
  bindings,
}: Props) {
  const router = useRouter(),
    copy = useCopyOnce();
  const [emails, setEmails] = useState<Record<string, string>>({}),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  async function post(path: string, body: unknown) {
    setBusy(true);
    const { status, data } = await workspaceRequest(workspaceSlug, path, body);
    setBusy(false);
    if (status !== 200) {
      setNotice(
        status === 404
          ? "This adapter is not available."
          : "Could not update the binding.",
      );
      return;
    }
    if (governanceResponses.createMyAdapterLinkCode(data))
      copy.enqueue({
        title: "Telegram link code",
        description:
          "Copy this command before closing. Expires " + data.expiresAt,
        value: "/start " + data.code,
      });
    else {
      setNotice("Binding updated.");
      router.refresh();
    }
  }
  function bindingRows(items: Bindings, prefix: string) {
    return items.map((b) => (
      <div
        className="flex flex-wrap items-center justify-between gap-2"
        key={b.bindingId}
      >
        <p>
          {b.emailAddress ?? b.telegramUserId} · {b.status}
        </p>
        {!b.revokedAt ? (
          <ConfirmAction
            label="Revoke"
            disabled={busy}
            onConfirm={() =>
              void post(
                prefix + "adapter-bindings/" + b.bindingId + "/revoke",
                {},
              )
            }
          />
        ) : null}
      </div>
    ));
  }
  return (
    <section className="mx-auto w-full max-w-4xl space-y-5 overflow-y-auto p-6 text-ink">
      <h1 className="text-2xl font-semibold">Adapters</h1>
      {notice ? (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      <h2 className="text-lg font-semibold">My bindings</h2>
      {bindingRows(mine, "me/")}
      {available.length ? (
        available.map(({ adapterId, displayName, kind }) => (
          <Card key={adapterId} className="space-y-3 p-4">
            <h3>{displayName}</h3>
            {kind === "email" ? (
              <>
                <TextField
                  label="Email"
                  value={emails[adapterId] ?? ""}
                  onChange={(email) =>
                    setEmails({ ...emails, [adapterId]: email })
                  }
                />
                <Button
                  disabled={busy || !emails[adapterId]}
                  onClick={() =>
                    void post("me/adapters/" + adapterId + "/email-binding", {
                      email: emails[adapterId],
                    })
                  }
                >
                  Bind email
                </Button>
              </>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  void post("me/adapters/" + adapterId + "/link-code", {})
                }
              >
                Create Telegram link code
              </Button>
            )}
          </Card>
        ))
      ) : (
        <p>No available adapters.</p>
      )}
      {adapters ? (
        <>
          <h2 className="text-lg font-semibold">Workspace adapters</h2>
          <Card className="space-y-3 p-5">
            <h3>New adapter</h3>
            <AdapterForm workspaceSlug={workspaceSlug} />
          </Card>
          {adapters.map((a) => (
            <Card key={a.adapterId} className="space-y-4 p-5">
              <h3>
                {a.displayName} · {a.kind}
              </h3>
              <AdapterForm
                key={a.version}
                workspaceSlug={workspaceSlug}
                adapter={a}
              />
              <Credential workspaceSlug={workspaceSlug} adapter={a} />
              {bindingRows(
                bindings.filter((b) => b.adapterId === a.adapterId),
                "",
              )}
            </Card>
          ))}
        </>
      ) : null}
      {copy.dialog}
    </section>
  );
}
