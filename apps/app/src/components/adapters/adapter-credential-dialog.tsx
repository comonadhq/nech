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
import { useState } from "react";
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
  const queryClient = useOptionalQueryClient();
  const purposes =
    CREDENTIAL_PURPOSES[adapter.kind === "email" ? "email" : "telegram"];
  const [purpose, setPurpose] = useState<string>(purposes[0]);
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<CredentialForm>({ kind: "idle" });

  const mutation = useMutation(
    {
      mutationFn: (input: {
        readonly purpose: string;
        readonly secret: string;
      }) =>
        saveAdapterCredential(
          workspaceSlug,
          adapter.adapterId,
          input.purpose,
          input.secret,
        ),
    },
    queryClient,
  );

  async function save() {
    const rawSecret = secret;
    setSecret("");
    setForm({ kind: "saving", purpose });
    const outcome = await mutation.mutateAsync({ purpose, secret: rawSecret });
    if (outcome.kind === "saved") {
      setForm({ kind: "saved", purpose, outcome: outcome.outcome });
    } else {
      setForm({ kind: "error", purpose, message: outcome.message });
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
