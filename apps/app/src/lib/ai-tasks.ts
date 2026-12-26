import type { WorkGroupId, WorkPageDto, WorkRowDto } from "./work-words";

export interface AiTasks {
  readonly count: number;
  readonly first: WorkRowDto | null;
}

const FIRST_GROUPS = [
  "needs_you",
  "in_progress",
  "waits_for_others",
  "silent",
  "not_started",
] as const satisfies readonly WorkGroupId[];

export function groupTasksByHolder(
  page: Pick<WorkPageDto, "groups" | "openCounts">,
): ReadonlyMap<string, AiTasks> {
  const tasks = new Map<string, AiTasks>();
  for (const id of FIRST_GROUPS) {
    const rows = page.groups.find(({ group }) => group === id)?.rows ?? [];
    for (const row of rows) {
      if (row.holder === null) continue;
      const { participantId } = row.holder;
      const known = tasks.get(participantId);
      tasks.set(participantId, {
        count: (known?.count ?? 0) + 1,
        first: known?.first ?? row,
      });
    }
  }
  for (const { id, count } of page.openCounts?.holders ?? []) {
    const known = tasks.get(id);
    tasks.set(id, {
      count: Math.max(count, known?.count ?? 0),
      first: known?.first ?? null,
    });
  }
  return tasks;
}
