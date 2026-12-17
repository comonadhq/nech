import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseUserId,
  parseWorkspaceId,
  parseParticipantId,
  type HumanPrincipal,
} from "@nech/auth";
import { Effect } from "effect";
import {
  ParticipantInvocation,
  ParticipantAdminStore,
  revokeAgent,
} from "../src";
function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const wsId = must(parseWorkspaceId(randomUUID()));

const humanPartId = must(parseParticipantId(randomUUID()));

const humanUserId = must(parseUserId(randomUUID()));

export async function makeHumanPrincipal(): Promise<HumanPrincipal> {
  const res = await authenticateHumanJwt(
    {
      async verify() {
        return {
          ok: true,
          value: { userId: humanUserId },
        };
      },
    },
    {
      async consumeContactBudget() {
        return { ok: true, value: { _tag: "Allowed" } };
      },
      async lookupCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupOAuthAccessCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupHumanParticipant() {
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            participantId: humanPartId,
            userId: humanUserId,
            role: "owner",
            revokedAt: null,
          },
        };
      },
      async listHumanWorkspaces() {
        return { ok: true, value: [] };
      },
      async lookupOutboxForWorker() {
        return { ok: true, value: undefined };
      },
      async consumeStreamTicket() {
        return { ok: true, value: undefined };
      },
    },
    "test-human-jwt",
    wsId,
  );
  if (!res.ok) throw new Error(res.error.reason);
  return res.value;
}

test("[control:b22-agent-revoke-app] translates refusals and preserves the original revocation time", async () => {
  const actor = await makeHumanPrincipal(),
    participantId = randomUUID(),
    revokedAt = new Date().toISOString();
  for (const outcome of [
    "forbidden",
    "not_agent",
    "not_found",
    "invalid_input",
    "revoked",
    "already_revoked",
  ] as const) {
    const result = await Effect.runPromise(
      revokeAgent({ participantId }).pipe(
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(actor),
        }),
        Effect.provideService(ParticipantAdminStore, {
          revokeAgent: (principal, input) => {
            expect(principal).toBe(actor);
            expect(input).toEqual({ participantId });
            return Effect.succeed({ outcome, participantId, revokedAt });
          },
        }),
        Effect.result,
      ),
    );
    if (outcome === "revoked" || outcome === "already_revoked")
      expect(result).toMatchObject({
        _tag: "Success",
        success: { outcome, participantId, revokedAt },
      });
    else
      expect(result).toMatchObject({
        _tag: "Failure",
        failure: {
          _tag:
            outcome === "not_found" ? "ParticipantUnavailable" : "Forbidden",
        },
      });
  }
});
