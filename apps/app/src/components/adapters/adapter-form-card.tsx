"use client";

import type { ListAdaptersResponseDto } from "@nech/contracts";
import { Button } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import { useOptionalQueryClient } from "../providers";
import { Check, Choice, TextField } from "../workspace-chrome";
import { saveAdapterSettings } from "./adapters-api";

type Adapter = ListAdaptersResponseDto["adapters"][number];

export function AdapterFormCard({
  workspaceSlug,
  adapter,
}: {
  readonly workspaceSlug: string;
  readonly adapter?: Adapter;
}) {
  const refreshPage = usePageRefresh();
  const queryClient = useOptionalQueryClient();
  const [kind, setKind] = useState(adapter?.kind ?? "email");
  const [displayName, setName] = useState(adapter?.displayName ?? "");
  const [emailFrom, setFrom] = useState(adapter?.emailFrom ?? "");
  const [emailReplyDomain, setDomain] = useState(
    adapter?.emailReplyDomain ?? "",
  );
  const [telegramBotUsername, setUsername] = useState("");
  const [active, setActive] = useState(adapter?.status !== "disabled");
  const [message, setMessage] = useState("");

  const saveMutation = useMutation(
    {
      mutationFn: (body: Parameters<typeof saveAdapterSettings>[1]) =>
        saveAdapterSettings(workspaceSlug, body),
    },
    queryClient,
  );

  async function save() {
    if (saveMutation.isPending) return;
    const settings = {
      displayName,
      status: active ? "active" : "disabled",
      ...(kind === "email"
        ? { emailFrom, emailReplyDomain }
        : adapter
          ? {}
          : { telegramBotUsername }),
    };
    const outcome = await saveMutation.mutateAsync({
      adapterId: adapter?.adapterId ?? null,
      expectedVersion: adapter?.version ?? 0,
      kind,
      settings,
    });
    if (outcome.kind === "saved") {
      setMessage("Adapter saved.");
      refreshPage();
    } else {
      setMessage(outcome.message);
    }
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
      ) : adapter ? (
        <p>
          Telegram bot: @{adapter.telegramBotUsername}. Telegram gives this name
          when you save the bot token.
        </p>
      ) : (
        <TextField
          label="Telegram bot username"
          value={telegramBotUsername}
          onChange={setUsername}
        />
      )}
      <Check label="Active" checked={active} onChange={setActive} />
      <Button
        disabled={saveMutation.isPending || !displayName}
        onClick={() => void save()}
      >
        {adapter ? "Save adapter" : "Create adapter"}
      </Button>
      <p aria-live="polite">{message}</p>
    </div>
  );
}
