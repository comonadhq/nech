export type BreakerState =
  | { readonly _tag: "closed"; readonly failures: number }
  | { readonly _tag: "open"; readonly openedAtMs: number }
  | { readonly _tag: "half_open"; readonly probing: boolean };
export type BreakerEvent =
  | { readonly _tag: "success" }
  | { readonly _tag: "failure"; readonly nowMs: number }
  | { readonly _tag: "tick"; readonly nowMs: number }
  | { readonly _tag: "probe_start" };
export interface BreakerHistory {
  readonly state: BreakerState;
  readonly events: readonly BreakerEvent[];
}
export function nextBreakerState(
  state: BreakerState,
  event: BreakerEvent,
): BreakerState {
  switch (event._tag) {
    case "tick":
      return state._tag === "open" && event.nowMs - state.openedAtMs >= 30000
        ? { _tag: "half_open", probing: false }
        : state;
    case "probe_start":
      return state._tag === "half_open" && !state.probing
        ? { _tag: "half_open", probing: true }
        : state;
    case "success":
    case "failure":
      if (
        state._tag === "open" ||
        (state._tag === "half_open" && !state.probing)
      )
        return state;
      if (event._tag === "success") return { _tag: "closed", failures: 0 };
      if (state._tag === "half_open" || state.failures >= 4)
        return { _tag: "open", openedAtMs: event.nowMs };
      return { _tag: "closed", failures: state.failures + 1 };
    default:
      return event satisfies never;
  }
}
export function replayBreaker(history: BreakerHistory): BreakerHistory {
  return {
    state: history.events.reduce(nextBreakerState, history.state),
    events: [],
  };
}
export type RateWindow =
  | { readonly _tag: "allowed" }
  | { readonly _tag: "limited"; readonly retryAfterSeconds: number };
export function decideRateWindow(
  count: number,
  ttlMs: number,
  budget: { readonly maxRequests: number },
): RateWindow {
  return count <= budget.maxRequests
    ? { _tag: "allowed" }
    : {
        _tag: "limited",
        retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      };
}
interface Row {
  readonly workspaceId: string;
  readonly id: string;
}
type Scope =
  | { readonly _tag: "workspace"; readonly workspaceId: string }
  | { readonly _tag: "cluster" };
interface Version extends Row {
  readonly status:
    "pending" | "scanning" | "clean" | "quarantined" | "scan_failed";
  readonly key: string;
  readonly deleted: boolean;
  readonly revoked?: boolean | undefined;
  readonly nextScanAtMs: number;
  readonly leaseExpiresAtMs: number | null;
}
export interface RestoreSnapshot {
  readonly scope: Scope;
  readonly nowMs: number;
  readonly graceMs: number;
  readonly versions: readonly Version[];
  readonly blobs: readonly (Row & { readonly createdAtMs: number })[];
  readonly leases: readonly (Row & {
    readonly kind: "delivery" | "workspace_export" | "handoff_export";
    readonly leaseExpiresAtMs: number;
  })[];
  readonly exports: readonly (Row & {
    readonly key: string;
    readonly ready: boolean;
    readonly expired: boolean;
  })[];
  readonly counters: readonly (Row & {
    readonly kind: "reconcile_storage" | "reconcile_counters";
    readonly stored: number;
    readonly actual: number;
  })[];
}
type FixKind =
  | "fail_missing_version"
  | "reclaim_scan"
  | "reclaim_handoff_export"
  | "reclaim_workspace_export"
  | "reconcile_storage"
  | "reconcile_counters"
  | "delete_orphan";
export type RestoreFix = Row & { readonly _tag: FixKind };
type Deferred = Row & {
  readonly reason:
    | "not_due"
    | "leased"
    | "delivery_sweep"
    | "unscoped_claim"
    | "existing_object";
};
type Unrecoverable = Row & { readonly kind: "clean_version" | "ready_export" };
export interface RestorePlan {
  readonly fixes: readonly RestoreFix[];
  readonly deferred: readonly Deferred[];
  readonly unrecoverable: readonly Unrecoverable[];
}
function rowKey(row: Row) {
  return JSON.stringify([row.workspaceId, row.id]);
}
export function planRestoreReconcile(
  snapshot: RestoreSnapshot,
  scope = snapshot.scope,
  nowMs = snapshot.nowMs,
  graceMs = snapshot.graceMs,
): RestorePlan {
  const inScope = (row: Row) =>
    scope._tag === "cluster" || scope.workspaceId === row.workspaceId;
  const blobs = new Set(snapshot.blobs.map(rowKey));
  const references = new Set<string>();
  const fixes: RestoreFix[] = [];
  const deferred: Deferred[] = [];
  const unrecoverable: Unrecoverable[] = [];
  for (const version of snapshot.versions.filter(inScope)) {
    if (version.deleted) continue;
    const { id, workspaceId } = version;
    const key = rowKey({ workspaceId, id: version.key });
    references.add(key);
    const expired =
      version.leaseExpiresAtMs !== null && version.leaseExpiresAtMs <= nowMs;
    if (version.status === "pending" || version.status === "scanning") {
      if (blobs.has(key)) {
        if (expired) fixes.push({ _tag: "reclaim_scan", id, workspaceId });
      } else if (version.leaseExpiresAtMs !== null && !expired)
        deferred.push({ reason: "leased", id, workspaceId });
      else if (version.nextScanAtMs > nowMs)
        deferred.push({ reason: "not_due", id, workspaceId });
      else fixes.push({ _tag: "fail_missing_version", id, workspaceId });
    } else if (
      version.status === "clean" &&
      version.revoked !== true &&
      !blobs.has(key)
    )
      unrecoverable.push({ kind: "clean_version", id, workspaceId });
  }
  for (const row of snapshot.exports.filter(inScope)) {
    if (row.expired) continue;
    const key = rowKey({ workspaceId: row.workspaceId, id: row.key });
    references.add(key);
    if (row.ready && !blobs.has(key))
      unrecoverable.push({
        kind: "ready_export",
        id: row.id,
        workspaceId: row.workspaceId,
      });
  }
  for (const {
    kind,
    id,
    workspaceId,
    leaseExpiresAtMs,
  } of snapshot.leases.filter(inScope)) {
    if (leaseExpiresAtMs > nowMs) continue;
    switch (kind) {
      case "delivery":
        deferred.push({ reason: "delivery_sweep", id, workspaceId });
        break;
      case "workspace_export":
        if (scope._tag === "workspace")
          deferred.push({ reason: "unscoped_claim", id, workspaceId });
        else fixes.push({ _tag: "reclaim_workspace_export", id, workspaceId });
        break;
      case "handoff_export":
        fixes.push({ _tag: "reclaim_handoff_export", id, workspaceId });
        break;
      default:
        kind satisfies never;
    }
  }
  for (const {
    stored,
    actual,
    kind,
    id,
    workspaceId,
  } of snapshot.counters.filter(inScope)) {
    if (stored !== actual) fixes.push({ _tag: kind, id, workspaceId });
  }
  for (const blob of snapshot.blobs.filter(inScope)) {
    if (!references.has(rowKey(blob)) && nowMs - blob.createdAtMs >= graceMs)
      fixes.push({
        _tag: "delete_orphan",
        id: blob.id,
        workspaceId: blob.workspaceId,
      });
  }
  return { fixes, deferred, unrecoverable };
}
export function settleSnapshot(snapshot: RestoreSnapshot): RestoreSnapshot {
  const fixes = new Set(
    planRestoreReconcile(snapshot).fixes.map((fix) => fix._tag + rowKey(fix)),
  );
  const has = (kind: FixKind, row: Row) => fixes.has(kind + rowKey(row));
  return {
    ...snapshot,
    versions: snapshot.versions.map((row) =>
      has("fail_missing_version", row)
        ? { ...row, status: "scan_failed", leaseExpiresAtMs: null }
        : has("reclaim_scan", row)
          ? { ...row, leaseExpiresAtMs: null }
          : row,
    ),
    leases: snapshot.leases.filter(
      (row) =>
        row.kind === "delivery" ||
        !has(
          row.kind === "workspace_export"
            ? "reclaim_workspace_export"
            : "reclaim_handoff_export",
          row,
        ),
    ),
    counters: snapshot.counters.map((row) =>
      has(row.kind, row) ? { ...row, stored: row.actual } : row,
    ),
    blobs: snapshot.blobs.filter((row) => !has("delete_orphan", row)),
  };
}
