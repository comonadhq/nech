import { expect, test } from "bun:test";
import { describeDependencies } from "../src/lib/work-dependencies";

test("show only linked tasks as ready and keep hidden prerequisites private", () => {
  const task = {
    dependsOnRequestIds: ["train", "hotel"],
    waitingOnRequestIds: ["train", "hotel"],
    ready: false,
    status: "requested",
  } as const;
  expect(describeDependencies(task)).toEqual({
    label: "Waiting on 2 tasks",
    wait: "Wait for the earlier tasks to finish first.",
  });
  expect(
    describeDependencies({ ...task, waitingOnRequestIds: ["hotel"] }),
  ).toEqual({
    label: "Waiting on 1 task",
    wait: "Wait for the earlier task to finish first.",
  });
  const done = { ...task, waitingOnRequestIds: [], ready: true };
  expect(describeDependencies(done)).toEqual({ label: "Ready", wait: null });
  expect(describeDependencies({ ...done, dependsOnRequestIds: [] })).toBeNull();
  expect(
    describeDependencies({ ...done, dependsOnRequestIds: [], ready: false }),
  ).toEqual({
    label: "Waiting",
    wait: "Wait for the earlier tasks to finish first.",
  });
  expect(
    describeDependencies({ ...done, status: "accepted", ready: false }),
  ).toBeNull();
});
