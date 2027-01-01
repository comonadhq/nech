import { mapQuotaError, type DbFailure } from "./billing";
import { randomBytes } from "node:crypto";
import {
  hashBearerToken,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  parseWorkspaceInviteId,
  type ConversationId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type UserId,
  type WorkspaceId,
  type WorkspaceInviteId,
} from "@nech/auth";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  describeWriteFailure,
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import { participants, workspaceInvites } from "./schema/workspaces";

export type WorkspaceInviteRole = "admin" | "member";

export type WorkspaceInviteStatus =
  "active" | "redeemed" | "revoked" | "expired" | "issuer_invalid";

export interface CreateWorkspaceInput {
  readonly billingMode?: "beta" | "paid";
  readonly userId: UserId;
  readonly slug: string;
  readonly name: string;
  readonly displayName: string;
  readonly idempotencyKey?: string | undefined;
  readonly maxOwned?: number | undefined;
}

export interface WorkspaceRecord {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: ParticipantId;
  readonly defaultConversationId: ConversationId;
  readonly replayed: boolean;
}

export type WorkspaceCreateFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "SlugConflict"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "LimitReached"; readonly reason: string };

export interface RenameWorkspaceInput {
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}

export interface RenamedWorkspaceRecord {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly unchanged: boolean;
}

export type WorkspaceRenameFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "SlugConflict"; readonly reason: string };

export interface WorkspaceInvitePreview {
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly role: WorkspaceInviteRole;
  readonly expiresAt: Date;
}

export interface RedeemInviteInput {
  readonly userId: UserId;
  readonly rawToken: string;
  readonly displayName: string;
}

export interface WorkspaceMembership {
  readonly workspaceId: WorkspaceId;
  readonly workspaceSlug: string;
  readonly workspaceName: string;
  readonly participantId: ParticipantId;
  readonly role: WorkspaceInviteRole;
  readonly defaultConversationId: ConversationId | null;
}

export type InviteRedeemFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "InviteUnavailable"; readonly reason: string }
  | { readonly _tag: "AlreadyMember"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string };

export interface IssueInviteInput {
  readonly role: WorkspaceInviteRole;
  readonly expiresInHours: number;
}

export interface WorkspaceInviteSummary {
  readonly id: WorkspaceInviteId;
  readonly role: WorkspaceInviteRole;
  readonly createdByParticipantId: ParticipantId;
  readonly redeemedByParticipantId: ParticipantId | null;
  readonly redeemedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly status: WorkspaceInviteStatus;
}

export interface InviteTokenRecord {
  readonly invite: WorkspaceInviteSummary;
  readonly rawToken: string;
}

export type InviteManageFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InviteUnavailable"; readonly reason: string };

function isInviteRole(value: unknown): value is WorkspaceInviteRole {
  return value === "admin" || value === "member";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isIssuerValidForRole(
  inviteRole: WorkspaceInviteRole,
  issuerKind: string,
  issuerRole: string,
  issuerRevokedAt: Date | null,
): boolean {
  if (issuerKind !== "human" || issuerRevokedAt !== null) {
    return false;
  }
  if (inviteRole === "member") {
    return issuerRole === "owner" || issuerRole === "admin";
  }
  return issuerRole === "owner";
}

function computeInviteStatus(
  invite: {
    readonly role: WorkspaceInviteRole;
    readonly redeemedAt: Date | null;
    readonly revokedAt: Date | null;
    readonly expiresAt: Date;
  },
  issuer: {
    readonly kind: string;
    readonly role: string;
    readonly revokedAt: Date | null;
  },
  now: Date,
): WorkspaceInviteStatus {
  if (invite.redeemedAt !== null) return "redeemed";
  if (invite.revokedAt !== null) return "revoked";
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  if (
    !isIssuerValidForRole(
      invite.role,
      issuer.kind,
      issuer.role,
      issuer.revokedAt,
    )
  ) {
    return "issuer_invalid";
  }
  return "active";
}

export async function createWorkspaceWithGeneral(
  rlsDb: RlsDb,
  input: CreateWorkspaceInput,
): Promise<Result<WorkspaceRecord, WorkspaceCreateFailure | StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    };
  }

  try {
    const rows = await client.begin(async (tx) => {
      await tx`select set_config('nech.billing_mode',${input.billingMode ?? "beta"}, true)`;
      return tx`select
      outcome,
      workspace_id,
      workspace_slug,
      workspace_name,
      participant_id,
      default_conversation_id
    from private.create_workspace_for_human(
      ${input.userId}::uuid,
      ${input.slug},
      ${input.name},
      ${input.displayName},
      ${input.idempotencyKey ?? null},
      ${input.maxOwned ?? 10}
    )`;
    });

    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "workspace creation returned empty result",
        },
      };
    }

    switch (row.outcome) {
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "invalid workspace slug, name, or display name",
          },
        };
      case "slug_taken":
        return {
          ok: false,
          error: {
            _tag: "SlugConflict",
            reason: "workspace slug is already taken",
          },
        };
      case "idempotency_conflict":
        return {
          ok: false,
          error: {
            _tag: "IdempotencyConflict",
            reason: "idempotency key reused with different workspace details",
          },
        };
      case "limit_reached":
        return {
          ok: false,
          error: {
            _tag: "LimitReached",
            reason: "workspace creation limit reached",
          },
        };
      case "created":
      case "replayed": {
        if (
          typeof row.workspace_id !== "string" ||
          typeof row.workspace_slug !== "string" ||
          typeof row.workspace_name !== "string" ||
          typeof row.participant_id !== "string" ||
          typeof row.default_conversation_id !== "string"
        ) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt workspace creation row",
            },
          };
        }
        const wsId = parseWorkspaceId(row.workspace_id);
        const partId = parseParticipantId(row.participant_id);
        const convId = parseConversationId(row.default_conversation_id);
        if (!wsId.ok || !partId.ok || !convId.ok) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "invalid identifiers returned by workspace creation",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId.value,
            workspaceSlug: row.workspace_slug,
            workspaceName: row.workspace_name,
            participantId: partId.value,
            defaultConversationId: convId.value,
            replayed: row.outcome === "replayed",
          },
        };
      }
      default:
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: `unexpected workspace creation outcome "${row.outcome}"`,
          },
        };
    }
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: describeWriteFailure(error),
      },
    };
  }
}

export async function renameWorkspaceInTx(
  tx: RlsTx,
  input: RenameWorkspaceInput,
): Promise<Result<RenamedWorkspaceRecord, WorkspaceRenameFailure | DbFailure>> {
  try {
    const result = await tx.execute(sql`
      select outcome, workspace_id, workspace_slug, workspace_name
        from private.rename_workspace_in_tx(
          ${input.slug ?? null}::text,
          ${input.name ?? null}::text
        )
    `);
    const row = result[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "workspace rename returned empty result",
        },
      };
    }

    switch (row.outcome) {
      case "forbidden":
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "only an active workspace owner can rename the workspace",
          },
        };
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "workspace slug or name is not allowed",
          },
        };
      case "slug_taken":
        return {
          ok: false,
          error: {
            _tag: "SlugConflict",
            reason: "workspace slug is already taken",
          },
        };
      case "renamed":
      case "unchanged": {
        if (
          typeof row.workspace_id !== "string" ||
          typeof row.workspace_slug !== "string" ||
          typeof row.workspace_name !== "string"
        ) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt workspace rename row",
            },
          };
        }
        const wsId = parseWorkspaceId(row.workspace_id);
        if (!wsId.ok) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "invalid workspace identifier returned by rename",
            },
          };
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId.value,
            workspaceSlug: row.workspace_slug,
            workspaceName: row.workspace_name,
            unchanged: row.outcome === "unchanged",
          },
        };
      }
      default:
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: `unexpected workspace rename outcome "${row.outcome}"`,
          },
        };
    }
  } catch (error) {
    const quota = mapQuotaError(error);
    if (quota !== undefined) {
      return { ok: false, error: quota };
    }
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: errorMessage(error),
      },
    };
  }
}

export async function previewWorkspaceInvite(
  rlsDb: RlsDb,
  rawToken: string,
): Promise<Result<WorkspaceInvitePreview | undefined, StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    };
  }
  const trimmed = rawToken.trim();
  if (trimmed === "") {
    return { ok: true, value: undefined };
  }

  try {
    const tokenHash = hashBearerToken(trimmed);
    const rows = await client`select
      workspace_slug,
      workspace_name,
      role,
      expires_at
    from private.preview_workspace_invite(${tokenHash})`;

    const row = rows[0];
    if (row === undefined) {
      return { ok: true, value: undefined };
    }
    if (
      !isRecord(row) ||
      typeof row.workspace_slug !== "string" ||
      typeof row.workspace_name !== "string" ||
      !isInviteRole(row.role)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt workspace invite preview row",
        },
      };
    }
    const expiresAt = parseOptionalDate(row.expires_at);
    if (!expiresAt.ok || expiresAt.value === null) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "invalid invite preview expiry",
        },
      };
    }
    return {
      ok: true,
      value: {
        workspaceSlug: row.workspace_slug,
        workspaceName: row.workspace_name,
        role: row.role,
        expiresAt: expiresAt.value,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: errorMessage(error),
      },
    };
  }
}

export async function redeemWorkspaceInvite(
  rlsDb: RlsDb,
  input: RedeemInviteInput,
): Promise<Result<WorkspaceMembership, InviteRedeemFailure | StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "unrecognized database handle rejected at boundary",
      },
    };
  }
  const trimmedToken = input.rawToken.trim();
  if (trimmedToken === "") {
    return {
      ok: false,
      error: {
        _tag: "InviteUnavailable",
        reason: "workspace invite is unavailable",
      },
    };
  }

  try {
    const tokenHash = hashBearerToken(trimmedToken);
    const rows = await client`select
      outcome,
      workspace_id,
      workspace_slug,
      workspace_name,
      participant_id,
      role,
      default_conversation_id
    from private.redeem_workspace_invite(
      ${input.userId}::uuid,
      ${tokenHash},
      ${input.displayName}
    )`;

    const row = rows[0];
    if (!isRecord(row) || typeof row.outcome !== "string") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "invite redemption returned empty result",
        },
      };
    }

    switch (row.outcome) {
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "invalid display name or invite input",
          },
        };
      case "unavailable":
        return {
          ok: false,
          error: {
            _tag: "InviteUnavailable",
            reason: "workspace invite is unavailable",
          },
        };
      case "already_member":
        return {
          ok: false,
          error: {
            _tag: "AlreadyMember",
            reason: "already an active member of this workspace",
          },
        };
      case "revoked_member":
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "membership in this workspace was revoked",
          },
        };
      case "redeemed": {
        if (
          typeof row.workspace_id !== "string" ||
          typeof row.workspace_slug !== "string" ||
          typeof row.workspace_name !== "string" ||
          typeof row.participant_id !== "string" ||
          !isInviteRole(row.role)
        ) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "corrupt invite redemption row",
            },
          };
        }
        const wsId = parseWorkspaceId(row.workspace_id);
        const partId = parseParticipantId(row.participant_id);
        if (!wsId.ok || !partId.ok) {
          return {
            ok: false,
            error: {
              _tag: "StorageUnavailable",
              reason: "invalid identifiers returned by invite redemption",
            },
          };
        }
        let defaultConvId: ConversationId | null = null;
        if (typeof row.default_conversation_id === "string") {
          const parsedConv = parseConversationId(row.default_conversation_id);
          if (!parsedConv.ok) {
            return {
              ok: false,
              error: {
                _tag: "StorageUnavailable",
                reason: "invalid default channel returned by invite redemption",
              },
            };
          }
          defaultConvId = parsedConv.value;
        }
        return {
          ok: true,
          value: {
            workspaceId: wsId.value,
            workspaceSlug: row.workspace_slug,
            workspaceName: row.workspace_name,
            participantId: partId.value,
            role: row.role,
            defaultConversationId: defaultConvId,
          },
        };
      }
      default:
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: `unexpected invite redemption outcome "${row.outcome}"`,
          },
        };
    }
  } catch (error) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: describeWriteFailure(error),
      },
    };
  }
}

export async function issueWorkspaceInviteInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: IssueInviteInput,
  now: Date = new Date(),
): Promise<Result<InviteTokenRecord, InviteManageFailure | StorageFailure>> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "only workspace human owners or admins can issue invites",
      },
    };
  }

  const lockedParticipant = await tx.execute(
    sql`select private.lock_active_participant(${principal.workspaceId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  const firstLock = lockedParticipant[0];
  if (!isRecord(firstLock) || firstLock.active !== true) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "participant revoked" },
    };
  }

  const authorityRows = await tx.execute(
    sql`select private.can_issue_workspace_invite_role(${input.role}) as allowed`,
  );
  const firstAuth = authorityRows[0];
  if (!isRecord(firstAuth) || firstAuth.allowed !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "insufficient workspace role to issue this invite",
      },
    };
  }

  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = hashBearerToken(rawToken);
  const expiresAt = new Date(
    now.getTime() + input.expiresInHours * 60 * 60 * 1000,
  );

  try {
    const inserted = await tx
      .insert(workspaceInvites)
      .values({
        workspaceId: principal.workspaceId,
        tokenHash,
        role: input.role,
        createdByParticipantId: principal.participantId,
        expiresAt,
      })
      .returning({
        id: workspaceInvites.id,
        role: workspaceInvites.role,
        createdByParticipantId: workspaceInvites.createdByParticipantId,
        redeemedByParticipantId: workspaceInvites.redeemedByParticipantId,
        redeemedAt: workspaceInvites.redeemedAt,
        revokedAt: workspaceInvites.revokedAt,
        expiresAt: workspaceInvites.expiresAt,
        createdAt: workspaceInvites.createdAt,
      });

    const row = inserted[0];
    if (row === undefined || !isInviteRole(row.role)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "workspace invite insert returned no row",
        },
      };
    }
    const parsedId = parseWorkspaceInviteId(row.id);
    const parsedCreator = parseParticipantId(row.createdByParticipantId);
    if (!parsedId.ok || !parsedCreator.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt workspace invite identifiers",
        },
      };
    }
    return {
      ok: true,
      value: {
        invite: {
          id: parsedId.value,
          role: row.role,
          createdByParticipantId: parsedCreator.value,
          redeemedByParticipantId: null,
          redeemedAt: row.redeemedAt,
          revokedAt: row.revokedAt,
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
          status: "active",
        },
        rawToken,
      },
    };
  } catch (error) {
    if (readPgErrorCode(error) === "42501") {
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "insufficient workspace role to issue this invite",
        },
      };
    }
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: errorMessage(error),
      },
    };
  }
}

export async function issueWorkspaceInvite(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: IssueInviteInput,
  now?: Date,
): Promise<Result<InviteTokenRecord, InviteManageFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    issueWorkspaceInviteInTx(tx, principal, input, now),
  );
}

export async function listWorkspaceInvitesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  now: Date = new Date(),
): Promise<
  Result<
    readonly WorkspaceInviteSummary[],
    InviteManageFailure | StorageFailure
  >
> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "only workspace human owners or admins can list invites",
      },
    };
  }

  const adminRows = await tx.execute(
    sql`select private.is_workspace_admin() as is_admin`,
  );
  const firstAdmin = adminRows[0];
  if (!isRecord(firstAdmin) || firstAdmin.is_admin !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "workspace admin authority required to list invites",
      },
    };
  }

  const rows = await tx
    .select({
      id: workspaceInvites.id,
      role: workspaceInvites.role,
      createdByParticipantId: workspaceInvites.createdByParticipantId,
      redeemedByParticipantId: workspaceInvites.redeemedByParticipantId,
      redeemedAt: workspaceInvites.redeemedAt,
      revokedAt: workspaceInvites.revokedAt,
      expiresAt: workspaceInvites.expiresAt,
      createdAt: workspaceInvites.createdAt,
      issuerKind: participants.kind,
      issuerRole: participants.role,
      issuerRevokedAt: participants.revokedAt,
    })
    .from(workspaceInvites)
    .innerJoin(
      participants,
      and(
        eq(participants.workspaceId, workspaceInvites.workspaceId),
        eq(participants.id, workspaceInvites.createdByParticipantId),
      ),
    )
    .where(eq(workspaceInvites.workspaceId, principal.workspaceId))
    .orderBy(desc(workspaceInvites.createdAt), desc(workspaceInvites.id));

  const summaries: WorkspaceInviteSummary[] = [];
  for (const row of rows) {
    const parsedId = parseWorkspaceInviteId(row.id);
    const parsedCreator = parseParticipantId(row.createdByParticipantId);
    if (!parsedId.ok || !parsedCreator.ok || !isInviteRole(row.role)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt workspace invite row",
        },
      };
    }
    let parsedRedeemer: ParticipantId | null = null;
    if (row.redeemedByParticipantId !== null) {
      const checked = parseParticipantId(row.redeemedByParticipantId);
      if (!checked.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt invite redeemer participant id",
          },
        };
      }
      parsedRedeemer = checked.value;
    }
    summaries.push({
      id: parsedId.value,
      role: row.role,
      createdByParticipantId: parsedCreator.value,
      redeemedByParticipantId: parsedRedeemer,
      redeemedAt: row.redeemedAt,
      revokedAt: row.revokedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      status: computeInviteStatus(
        {
          role: row.role,
          redeemedAt: row.redeemedAt,
          revokedAt: row.revokedAt,
          expiresAt: row.expiresAt,
        },
        {
          kind: row.issuerKind,
          role: row.issuerRole,
          revokedAt: row.issuerRevokedAt,
        },
        now,
      ),
    });
  }
  return { ok: true, value: summaries };
}

export async function revokeWorkspaceInviteInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  inviteId: WorkspaceInviteId,
  now: Date = new Date(),
): Promise<
  Result<WorkspaceInviteSummary, InviteManageFailure | StorageFailure>
> {
  if (principal.kind !== "human") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "only workspace human owners or admins can revoke invites",
      },
    };
  }

  const lockedParticipant = await tx.execute(
    sql`select private.lock_active_participant(${principal.workspaceId}::uuid, ${principal.participantId}::uuid) as active`,
  );
  const firstLock = lockedParticipant[0];
  if (!isRecord(firstLock) || firstLock.active !== true) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "participant revoked" },
    };
  }

  const adminRows = await tx.execute(
    sql`select private.is_workspace_admin() as is_admin`,
  );
  const firstAdmin = adminRows[0];
  if (!isRecord(firstAdmin) || firstAdmin.is_admin !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "workspace admin authority required to revoke invites",
      },
    };
  }

  const updated = await tx
    .update(workspaceInvites)
    .set({ revokedAt: now })
    .where(
      and(
        eq(workspaceInvites.workspaceId, principal.workspaceId),
        eq(workspaceInvites.id, inviteId),
        isNull(workspaceInvites.redeemedAt),
        isNull(workspaceInvites.revokedAt),
      ),
    )
    .returning({
      id: workspaceInvites.id,
      role: workspaceInvites.role,
      createdByParticipantId: workspaceInvites.createdByParticipantId,
      redeemedByParticipantId: workspaceInvites.redeemedByParticipantId,
      redeemedAt: workspaceInvites.redeemedAt,
      revokedAt: workspaceInvites.revokedAt,
      expiresAt: workspaceInvites.expiresAt,
      createdAt: workspaceInvites.createdAt,
    });

  const row = updated[0];
  if (row === undefined) {
    return {
      ok: false,
      error: {
        _tag: "InviteUnavailable",
        reason: "workspace invite is unavailable or already resolved",
      },
    };
  }
  const parsedId = parseWorkspaceInviteId(row.id);
  const parsedCreator = parseParticipantId(row.createdByParticipantId);
  if (!parsedId.ok || !parsedCreator.ok || !isInviteRole(row.role)) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt revoked workspace invite row",
      },
    };
  }
  return {
    ok: true,
    value: {
      id: parsedId.value,
      role: row.role,
      createdByParticipantId: parsedCreator.value,
      redeemedByParticipantId: null,
      redeemedAt: row.redeemedAt,
      revokedAt: row.revokedAt,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      status: "revoked",
    },
  };
}
