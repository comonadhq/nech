import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_ERROR_CODES } from "@nech/contracts";
import { createAppRouter, listProjectedDoors } from "../src/router";
const doors = listProjectedDoors(createAppRouter());
test("[control:b22-door-counts] door totals and billing migration", () => {
  expect(doors).toHaveLength(192);
  expect(doors.filter((d) => "mcp" in d.meta)).toHaveLength(110);
  expect(doors.filter((d) => d.meta.access === "human")).toHaveLength(55);
  expect(doors.filter((d) => d.meta.access === "workspace-admin")).toHaveLength(
    27,
  );
  expect(API_ERROR_CODES).toHaveLength(43);
  const migrations = readdirSync(
    resolve(import.meta.dir, "../../../packages/supabase/supabase/migrations"),
  )
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(migrations).toHaveLength(87);
  expect(migrations.at(-1)).toBe(
    "20270209000200_channel_group_paths_validate.sql",
  );
  expect(migrations.filter((name) => name.includes("_b21_"))).toEqual([]);
});
