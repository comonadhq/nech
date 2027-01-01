"use client";

import type { ListAdaptersResponseDto } from "@nech/contracts";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { usePageRefresh } from "../chrome/page-refresh";
import {
  CREDENTIAL_PURPOSES,
  type CredentialForm,
} from "../../lib/adapters-model";
import { useOptionalQueryClient } from "../providers";
import { Choice } from "../workspace-chrome";
import { saveAdapterCredential } from "./adapters-api";

type Adapter = ListAdaptersResponseDto["adapters"][number];

export function AdapterCredentialDialog({
  workspaceSlug,
  adapter,
}: {
  readonly workspaceSlug: string;
  readonly adapter: Adapter;
}) {
  const refreshPage = usePageRefresh();
  const queryClient = useOptionalQueryClient();
  const purposes =
    CREDENTIAL_PURPOSES[adapter.kind === "email" ? "email" : "telegram"];
  const [purpose, setPurpose] = useState<string>(purposes[0]);
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CredentialForm>({ kind: "idle" });
  const pendingSecretRef = useRef<{
    readonly purpose: string;
    readonly secret: string;
  } | null>(null);

  const mutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingSecretRef.current;
        pendingSecretRef.current = null;
        if (pending === null) {
          return {
            kind: "error" as const,
            message: "Credential input unavailable.",
          };
        }
        return saveAdapterCredential(
          workspaceSlug,
          adapter.adapterId,
          pending.purpose,
          pending.secret,
        );
      },
    },
    queryClient,
  );

  async function save() {
    pendingSecretRef.current = { purpose, secret };
    setSecret("");
    setForm({ kind: "saving", purpose });
    try {
      const outcome = await mutation.mutateAsync();
      if (outcome.kind === "saved") {
        setForm({ kind: "saved", purpose, outcome: outcome.outcome });
        refreshPage();
      } else {
        setForm({ kind: "error", purpose, message: outcome.message });
      }
    } finally {
      pendingSecretRef.current = null;
      mutation.reset();
    }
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
