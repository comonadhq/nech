import type { WorkGroupDto, WorkRowDto } from "./work-words";

export interface HeldRow {
  readonly itemId: string;
  readonly group: string;
  readonly changedAt: string;
}

export interface GroupOf<Row> {
  readonly rows: readonly Row[];
}

export interface HeldWork<Group> {
  readonly groups: readonly Group[];
  readonly changes: number;
}

export function holdWorkOrder<Row extends HeldRow, Group extends GroupOf<Row>>(
  held: readonly (Group & GroupOf<Row>)[],
  latest: readonly (Group & GroupOf<Row>)[],
): HeldWork<Group> {
  const latestRows = latest.flatMap(({ rows }) => rows);
  const latestById = new Map(latestRows.map((row) => [row.itemId, row]));
  const heldById = new Map(
    held.flatMap(({ rows }) => rows).map((row) => [row.itemId, row]),
  );
  const hasNews = (row: Row) => {
    const before = heldById.get(row.itemId);
    return (
      before === undefined ||
      before.group !== row.group ||
      before.changedAt !== row.changedAt
    );
  };
  const goneCount = [...heldById.keys()].filter(
    (itemId) => !latestById.has(itemId),
  ).length;
  return {
    groups: held.map((group) => ({
      ...group,
      rows: group.rows.map((row) => latestById.get(row.itemId) ?? row),
    })),
    changes: latestRows.filter(hasNews).length + goneCount,
  };
}

export function findWorkRow(
  groups: readonly WorkGroupDto[],
  itemId: string | null,
): WorkRowDto | undefined {
  return groups
    .flatMap(({ rows }) => rows)
    .find((row) => row.itemId === itemId);
}

export function findNextWorkEndMs(
  groups: readonly WorkGroupDto[],
  nowMs: number,
): number | null {
  const ends = groups
    .flatMap(({ rows }) => rows)
    .filter(({ group }) => group !== "finished" && group !== "closed")
    .flatMap(({ request }) =>
      request === null ? [] : [request.expiresAt, request.leaseExpiresAt],
    )
    .flatMap((at) => (at === null ? [] : [Date.parse(at)]))
    .filter((atMs) => atMs > nowMs);
  return ends.length === 0 ? null : Math.min(...ends);
}
