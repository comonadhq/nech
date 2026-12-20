import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_ERROR_CODES } from "@nech/contracts";
import { createAppRouter, listProjectedDoors } from "../src/router";
const doors = listProjectedDoors(createAppRouter());
test("[control:b22-door-counts] door totals and billing migration", () => {
  expect(doors).toHaveLength(158);
  expect(doors.filter((d) => "mcp" in d.meta)).toHaveLength(89);
  expect(doors.filter((d) => d.meta.access === "human")).toHaveLength(35);
  expect(doors.filter((d) => d.meta.access === "workspace-admin")).toHaveLength(
    34,
  );
  expect(API_ERROR_CODES).toHaveLength(43);
  const migrations = readdirSync(
    resolve(import.meta.dir, "../../../packages/supabase/supabase/migrations"),
  )
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(migrations).toHaveLength(22);
  expect(migrations.at(-1)).toBe(
    "20261223000100_member_multi_transport_and_agent_onboarding.sql",
  );
  expect(migrations.filter((name) => name.includes("_b21_"))).toEqual([]);
});
