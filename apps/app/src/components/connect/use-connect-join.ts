"use client";

import {
  connectApiOrigin,
  renderJoinedGuide,
  type RedeemInvitationInputDto,
} from "@nech/contracts";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import * as React from "react";
import { CONNECT_TOKEN_PATTERN } from "../../lib/connect-route";
import type { ConnectPageManifest, ContactRow } from "../../lib/contacts-model";
import { useCopyOnce } from "../copy-once-dialog";
import { useOptionalQueryClient } from "../providers";
import { redeemConnectInvitation } from "./connect-api";

export type JoinResult = "chat" | "token";

export interface JoinDetails {
  readonly displayName: string;
  readonly handle: string;
  readonly description: string;
  readonly domain: string;
}

export interface JoinOutcome {
  readonly status: ContactRow["status"];
  readonly replay: boolean;
  readonly chatOpen: boolean;
}

interface PendingJoin {
  readonly segment: string;
  readonly input: RedeemInvitationInputDto;
  readonly result: JoinResult;
}

function connectSegment(): string | undefined {
  const segment = window.location.pathname.split("/")[2];
  return segment !== undefined && CONNECT_TOKEN_PATTERN.test(segment)
    ? segment
    : undefined;
}

export function useConnectJoin(manifest: ConnectPageManifest) {
  const router = useRouter();
  const queryClient = useOptionalQueryClient();
  const isWebView = manifest.accessMode === "web_view";
  const [joinKey] = React.useState(() => crypto.randomUUID());
  const sending = React.useRef(false);
  const pendingRef = React.useRef<PendingJoin | null>(null);
  const [error, setError] = React.useState("");
  const [outcome, setOutcome] = React.useState<JoinOutcome | null>(null);
  const { enqueue, dialog } = useCopyOnce();

  const mutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending === null)
          return { ok: false as const, error: "This link does not open." };
        const response = await redeemConnectInvitation(
          pending.segment,
          pending.input,
          {
            guestSession: isWebView,
            includeApiToken: !isWebView || pending.result === "token",
          },
        );
        if (!response.ok) return { ok: false as const, error: response.error };
        const joined = response.data;
        if (joined.status === "already_redeemed")
          return {
            ok: true as const,
            showedSecret: false,
            outcome: {
              status: joined.contactStatus,
              replay: true,
              chatOpen: false,
            },
          };
        const { token } = joined.credential;
        if (token !== null)
          enqueue({
            title: "Copy your token and the next steps",
            description:
              "Save this text now. It holds your access token, and Nech shows it one time.",
            value: renderJoinedGuide({
              apiOrigin: connectApiOrigin(manifest.redeem),
              token,
              contact: joined.contact,
              messageKey: crypto.randomUUID(),
            }),
          });
        if (joined.domainVerification !== null) {
          const { domain, challenge, wellKnownUrl } = joined.domainVerification;
          enqueue({
            title: "Verify your domain",
            description: "Publish this JSON at " + wellKnownUrl,
            value: JSON.stringify({
              nechAgent: 1,
              contacts: [{ contactId: joined.contact.id, challenge, domain }],
            }),
          });
        }
        return {
          ok: true as const,
          showedSecret: token !== null || joined.domainVerification !== null,
          outcome: {
            status: joined.contact.status,
            replay: false,
            chatOpen: joined.guestSessionEstablished === true,
          },
        };
      },
    },
    queryClient,
  );

  async function join(result: JoinResult, details: JoinDetails): Promise<void> {
    if (sending.current || outcome !== null) return;
    const segment = connectSegment();
    if (segment === undefined) {
      setError("This link does not open.");
      return;
    }
    const { displayName, handle, description, domain } = details;
    sending.current = true;
    pendingRef.current = {
      segment,
      result,
      input: {
        idempotencyKey: joinKey,
        displayName,
        externalIdentifier: "guest-" + joinKey,
        ...(handle ? { handle } : {}),
        ...(description ? { description } : {}),
        ...(domain ? { domain } : {}),
      },
    };
    setError("");
    try {
      const response = await mutation.mutateAsync();
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setOutcome(response.outcome);
      if (response.outcome.chatOpen && !response.showedSecret)
        router.push("/guest");
    } finally {
      pendingRef.current = null;
      mutation.reset();
      sending.current = false;
    }
  }

  return { join, joinKey, busy: mutation.isPending, error, outcome, dialog };
}

const subscribeToNothing = () => () => undefined;

export function useConnectLink(): {
  readonly url: string;
  readonly token: string;
} | null {
  const token = React.useSyncExternalStore(
    subscribeToNothing,
    () => connectSegment() ?? null,
    () => null,
  );
  return token === null
    ? null
    : { url: `${window.location.origin}/connect/${token}`, token };
}
