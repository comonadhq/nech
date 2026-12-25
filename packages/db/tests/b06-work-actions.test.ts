import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  parseHandoffId,
  parseIdempotencyKey,
  parseRequestId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  adminCancelHandoffInTx,
  adminCancelRequestInTx,
  createRlsDb,
  readWorkItemInTx,
  renewRequestLeaseInTx,
  transitionHandoffInTx,
  transitionRequestInTx,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
} from "@nech/db";
import {
  HANDOFF_WORK_ACTIONS,
  openWorkItem,
  REQUEST_WORK_ACTIONS,
  type HandoffWorkAction,
  type RequestWorkAction,
} from "@nech/domain";
import postgres from "postgres";
import { ADMIN_URL, RUNTIME_URL } from "./test-env";
import {
  buildWorkWorld,
  LEASE_TOKEN,
  MINUTE,
  must,
  type NewItem,
  type WorkWorld,
} from "./work-world";

const TAKES_LEASE_TOKEN: readonly string[] = [
  "ask_input",
  "respond",
  "fail",
  "release",
];
const TAKES_NO_NOTE: readonly string[] = ["accept", "respond", "claim"];
const REFUSALS: readonly string[] = [
  "Forbidden",
  "InvalidTransition",
  "ClaimLeaseStale",
  "ClaimCapabilityMissing",
  "Conflict",
  "ConversationUnavailable",
  "Expired",
  "QuotaExceeded",
];
type Refused = {
  readonly ok: false;
  readonly error: { readonly _tag: string };
};
type RequestOutcome =
  | { readonly _tag: "Rejected"; readonly error: { readonly _tag: string } }
  | { readonly _tag: "Expired" | "Transitioned" | "Renewed" | "Cancelled" };

function refusalOfRequest(
  result: { readonly ok: true; readonly value: RequestOutcome } | Refused,
): string | null {
  if (!result.ok) return result.error._tag;
  const { value } = result;
  if (value._tag === "Rejected") return value.error._tag;
  return value._tag === "Expired" ? "Expired" : null;
}

async function askForRequest(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  itemId: string,
  action: RequestWorkAction,
  leaseToken: number | null,
): Promise<string | null> {
  const requestId = must(parseRequestId(itemId));
  const idempotencyKey = must(parseIdempotencyKey(randomUUID()));
  if (action === "admin_cancel")
    return refusalOfRequest(
      await adminCancelRequestInTx(tx, principal, {
        requestId,
        idempotencyKey,
        reason: null,
      }),
    );
  if (action === "renew_lease")
    return refusalOfRequest(
      await renewRequestLeaseInTx(tx, principal, {
        requestId,
        leaseToken: LEASE_TOKEN,
        leaseSeconds: null,
      }),
    );
  return refusalOfRequest(
    await transitionRequestInTx(tx, principal, {
      requestId,
      action,
      idempotencyKey,
      note: TAKES_NO_NOTE.includes(action) ? null : "Because",
      responseText: action === "respond" ? "The result" : null,
      responseData: null,
      expiresInSeconds: action === "return" ? 259_200 : null,
      leaseToken: TAKES_LEASE_TOKEN.includes(action) ? leaseToken : null,
      leaseSeconds: null,
    }),
  );
}

async function askForHandoff(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  itemId: string,
  action: HandoffWorkAction,
): Promise<string | null> {
  const handoffId = must(parseHandoffId(itemId));
  const idempotencyKey = must(parseIdempotencyKey(randomUUID()));
  const result =
    action === "admin_cancel"
      ? await adminCancelHandoffInTx(tx, principal, {
          handoffId,
          idempotencyKey,
          reason: null,
        })
      : await transitionHandoffInTx(tx, principal, {
          handoffId,
          idempotencyKey,
          action,
          note: "Because",
          resultSummary: action === "return_result" ? "The result" : null,
        });
  return result.ok ? null : result.error._tag;
}

const CONNECTIONS = 4;

describe("the permitted actions of a Request and a Handoff", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  let db: RlsDb;
  let world: WorkWorld;
  const items: {
    readonly kind: "request" | "handoff";
    readonly name: string;
    readonly itemId: string;
    readonly isArchived: boolean;
    readonly isUsual: boolean;
    readonly claimant: string | null;
  }[] = [];

  async function add(kind: "request" | "handoff", item: NewItem) {
    const { holder } = item;
    if (kind === "handoff" && holder === null) throw new Error("no holder");
    const itemId =
      kind === "request" || holder === null
        ? await world.addRequest(item)
        : await world.addHandoff({ ...item, holder });
    items.push({
      kind,
      itemId,
      name: `${kind}: ${item.title}`,
      isArchived: item.chat === "archived",
      isUsual: item.title.endsWith("as usual"),
      claimant: item.isPool === true ? holder : null,
    });
  }

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: CONNECTIONS });
    const everyone = ["asker", "doer", "member", "owner", "gone"];
    world = await buildWorkWorld(admin, db, {
      people: [
        ["asker", "member"],
        ["doer", "member"],
        ["member", "member"],
        ["owner", "owner"],
      ],
      ais: [["gone", "asker"]],
      chats: [
        ["open", "public_channel", everyone],
        ["archived", "public_channel", everyone],
        ["asker-gone", "dm", ["asker", "gone"]],
        ["doer-gone", "dm", ["doer", "gone"]],
      ],
    });
    const live = new Date(Date.now() + 20 * MINUTE);
    const lapsed = new Date(Date.now() - MINUTE);
    const base = { starter: "asker", holder: "doer", chat: "open" } as const;
    const pool = { ...base, isPool: true, needs: ["sql"] } as const;
    const open: readonly (Partial<NewItem> & {
      readonly status: string;
      readonly holder: string | null;
    })[] = [
      { ...base, status: "requested" },
      { ...base, status: "accepted" },
      { ...base, status: "needs_input", awaiting: "requester" },
      { ...base, status: "needs_input", awaiting: "assignee" },
      { ...base, status: "submitted" },
      { ...pool, status: "requested", holder: null },
      { ...pool, status: "accepted", leaseExpiresAt: live },
      { ...pool, status: "accepted", leaseExpiresAt: lapsed },
      { ...pool, status: "needs_input", awaiting: "requester" },
      {
        ...pool,
        status: "needs_input",
        awaiting: "assignee",
        leaseExpiresAt: live,
      },
      {
        ...pool,
        status: "needs_input",
        awaiting: "assignee",
        leaseExpiresAt: lapsed,
      },
      { ...pool, status: "submitted" },
    ];
    const facts: Readonly<Record<string, Partial<NewItem>>> = {
      "as usual": {},
      "in an archived chat": { chat: "archived" },
      "after its deadline": { expiresAt: lapsed },
      "with no review": { requiresReview: false },
      "with a different Capability": { needs: ["cobol"] },
      "from the owner": { starter: "owner" },
      "from an AI that is gone": { starter: "gone" },
      "with an AI that is gone": { holder: "gone" },
    };
    for (const state of open)
      for (const [fact, change] of Object.entries(facts)) {
        const isPool = state.isPool === true;
        if (change.needs !== undefined && !isPool) continue;
        if (change.requiresReview === false && state.status === "submitted")
          continue;
        if (change.holder !== undefined && state.holder === null) continue;
        const lease =
          state.leaseExpiresAt === undefined
            ? ""
            : state.leaseExpiresAt === live
              ? ", live lease"
              : ", lapsed lease";
        await add("request", {
          ...base,
          ...state,
          ...change,
          title: `${isPool ? "pool " : ""}${state.status} ${state.awaiting ?? ""}${lease}, ${fact}`,
        });
      }
    for (const status of [
      "completed",
      "declined",
      "failed",
      "cancelled",
      "expired",
    ])
      await add("request", { ...base, title: status, status });
    for (const status of [
      "open",
      "accepted",
      "needs_clarification",
      "returned",
      "completed",
      "declined",
      "cancelled",
    ])
      for (const [fact, change] of Object.entries({
        "as usual": {},
        "in an archived chat": { chat: "archived" },
        "from the owner": { starter: "owner" },
        "from an AI that is gone": { starter: "gone" },
        "with an AI that is gone": { holder: "gone" },
        "in a direct chat from an AI that is gone": {
          starter: "gone",
          chat: "doer-gone",
        },
        "in a direct chat with an AI that is gone": {
          holder: "gone",
          chat: "asker-gone",
        },
      }))
        await add("handoff", {
          ...base,
          status,
          ...change,
          title: `${status}, ${fact}`,
        });
    await admin`update public.conversations set archived_at = now() where id = ${world.chat("archived")}`;
    await admin`update public.participants set revoked_at = now() where id = ${world.person("gone")}`;
  }, 120_000);

  afterAll(async () => {
    await world.endEachItem();
    await db.close();
    await admin.end({ timeout: 5 });
  });

  async function compareAs(name: string, compared: typeof items) {
    const principal = world.principalOf(name);
    const differences: string[] = [];
    const unknownRefusals: string[] = [];
    let accepted = 0;
    const undone = await withRlsTransaction(db, principal, async (tx) => {
      const inTrial = async (run: (trial: RlsTx) => Promise<string | null>) => {
        let refusal: string | null = null;
        const undo = new Error("undo");
        await tx
          .transaction(async (trial) => {
            refusal = await run(trial);
            throw undo;
          })
          .catch((error: unknown) => {
            if (error !== undo) throw error;
          });
        return refusal;
      };
      for (const entry of compared) {
        const { kind, itemId, name: item, isArchived, claimant } = entry;
        const detail = await readWorkItemInTx(tx, principal, { kind, itemId });
        if (!detail.ok) continue;
        const { actions } = openWorkItem(detail.value, {
          participantId: principal.participantId,
          observedAt: new Date(),
        });
        const compare = (
          action: string,
          refusal: string | null | undefined,
          stored: string | null,
        ) => {
          if (stored === null) accepted += 1;
          else if (!REFUSALS.includes(stored))
            unknownRefusals.push(`${item}, ${action}: ${stored}`);
          const isOneCancel = refusal === "cancel_as_side" && stored === null;
          const isRenewalInArchive =
            action === "renew_lease" &&
            isArchived &&
            refusal === "archived" &&
            stored === null;
          if (isOneCancel || isRenewalInArchive) return;
          if ((refusal === null) !== (stored === null))
            differences.push(
              `${name}, ${item}, ${action}: ${refusal} and ${stored}`,
            );
        };
        const refusalOf = (action: string) =>
          actions.find((entry) => entry.action === action)?.refusal;
        if (kind === "request")
          for (const action of REQUEST_WORK_ACTIONS)
            compare(
              action,
              refusalOf(action),
              await inTrial((trial) =>
                askForRequest(
                  trial,
                  principal,
                  itemId,
                  action,
                  claimant === name ? LEASE_TOKEN : null,
                ),
              ),
            );
        else
          for (const action of HANDOFF_WORK_ACTIONS)
            compare(
              action,
              refusalOf(action),
              await inTrial((trial) =>
                askForHandoff(trial, principal, itemId, action),
              ),
            );
      }
      return { ok: false, error: { _tag: "Undone" as const } };
    });
    expect(undone).toEqual({ ok: false, error: { _tag: "Undone" } });
    return { differences, unknownRefusals, accepted };
  }

  for (const isReadOnly of [false, true])
    test.each(["asker", "doer", "member", "owner"])(
      `[control:b06-actions-equal-sql] %s can do what the pane offers${isReadOnly ? " under the Read-Only Lock" : ""}`,
      async (name) => {
        if (isReadOnly)
          await admin`insert into public.billing_subscriptions ${admin({ workspace_id: world.ws, plan: "team", status: "canceled", canceled_at: new Date() })}
            on conflict (workspace_id) do update set plan = 'team', status = 'canceled', canceled_at = now()`;
        const compared = items.filter(({ isUsual }) => isUsual || !isReadOnly);
        const parts = await Promise.all(
          Array.from({ length: CONNECTIONS }, (_, part) =>
            compareAs(
              name,
              compared.filter((_item, n) => n % CONNECTIONS === part),
            ),
          ),
        );
        expect(parts.flatMap(({ differences }) => differences)).toEqual([]);
        expect(parts.flatMap(({ unknownRefusals }) => unknownRefusals)).toEqual(
          [],
        );
        if (name !== "member" || !isReadOnly)
          expect(parts.some(({ accepted }) => accepted > 0)).toBe(true);
      },
      120_000,
    );
});
