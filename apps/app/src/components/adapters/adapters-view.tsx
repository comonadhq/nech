"use client";
import { Subpage } from "../chrome/subpage";

import type {
  ListAdapterBindingsResponseDto,
  ListAdaptersResponseDto,
  ListAvailableAdaptersResponseDto,
} from "@nech/contracts";
import { Alert, AlertDescription, Button, Card } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import { LINK_READERS } from "../../lib/adapters-model";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalQueryClient } from "../providers";
import { ConfirmAction, TextField } from "../workspace-chrome";
import { AdapterCredentialDialog } from "./adapter-credential-dialog";
import { AdapterFormCard } from "./adapter-form-card";
import { submitAdapterBindingAction } from "./adapters-api";

type Adapter = ListAdaptersResponseDto["adapters"][number];
type Bindings = ListAdapterBindingsResponseDto["bindings"];

export interface AdaptersClientProps {
  readonly workspaceSlug: string;
  readonly available: ListAvailableAdaptersResponseDto["adapters"];
  readonly mine: Bindings;
  readonly adapters: readonly Adapter[] | null;
  readonly bindings: Bindings;
}

export function AdaptersClient({
  workspaceSlug,
  available,
  mine,
  adapters,
  bindings,
}: AdaptersClientProps) {
  const refreshPage = usePageRefresh();
  const queryClient = useOptionalQueryClient();
  const copy = useCopyOnce();
  const [emails, setEmails] = useState<Readonly<Record<string, string>>>({});
  const [notice, setNotice] = useState("");

  const bindingMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async (input: {
        readonly path: string;
        readonly body: unknown;
      }): Promise<
        | { readonly kind: "link-code" }
        | { readonly kind: "updated" }
        | { readonly kind: "not-found" }
        | { readonly kind: "error" }
      > => {
        const outcome = await submitAdapterBindingAction(
          workspaceSlug,
          input.path,
          input.body,
        );
        if (outcome.kind === "link-code") {
          copy.enqueue({
            title: "Telegram link code",
            description:
              "Copy this command before closing. Expires " + outcome.expiresAt,
            value: "/start " + outcome.code,
          });
          return { kind: "link-code" };
        }
        return outcome;
      },
    },
    queryClient,
  );

  async function post(path: string, body: unknown) {
    if (bindingMutation.isPending) return;
    try {
      const outcome = await bindingMutation.mutateAsync({ path, body });
      switch (outcome.kind) {
        case "link-code":
          return;
        case "updated":
          setNotice("Binding updated.");
          refreshPage();
          return;
        case "not-found":
          setNotice("This adapter is not available.");
          return;
        case "error":
          setNotice("Could not update the binding.");
          return;
        default: {
          const unreachable: never = outcome;
          return unreachable;
        }
      }
    } finally {
      bindingMutation.reset();
    }
  }

  const busy = bindingMutation.isPending;

  function bindingRows(items: Bindings, prefix: string) {
    const isOff = (b: Bindings[number]) =>
      b.status === "active" &&
      !available.some(({ adapterId }) => adapterId === b.adapterId);
    return items.map((b) => (
      <div
        className="flex flex-wrap items-center justify-between gap-2"
        key={b.bindingId}
      >
        <p>
          {b.emailAddress ?? b.telegramUserId} ·{" "}
          {isOff(b) ? "Adapter is off" : b.status}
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
    <main>
      <Subpage title="Adapters" className="max-w-4xl">
        {notice ? (
          <Alert>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}
        <h2 className="text-lg font-semibold">My bindings</h2>
        {bindingRows(mine, "me/")}
        {available.length ? (
          available.map(({ adapterId, displayName, kind, ...bot }) => (
            <Card key={adapterId} className="space-y-3 p-4">
              <h3>{displayName}</h3>
              {bot.telegramBotUsername ? (
                <p>Telegram bot: @{bot.telegramBotUsername}</p>
              ) : null}
              <p>{LINK_READERS[kind]}</p>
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
              <AdapterFormCard workspaceSlug={workspaceSlug} />
            </Card>
            {adapters.map((a) => (
              <Card key={a.adapterId} className="space-y-4 p-5">
                <h3>
                  {a.displayName} · {a.kind}
                </h3>
                <AdapterFormCard
                  key={a.version}
                  workspaceSlug={workspaceSlug}
                  adapter={a}
                />
                <AdapterCredentialDialog
                  workspaceSlug={workspaceSlug}
                  adapter={a}
                />
                {bindingRows(
                  bindings.filter((b) => b.adapterId === a.adapterId),
                  "",
                )}
              </Card>
            ))}
          </>
        ) : null}
        {copy.dialog}
      </Subpage>
    </main>
  );
}
