import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { API_ERROR_CODES } from "@nech/contracts";
import { createAppRouter, listProjectedDoors } from "../src/router";
const doors = listProjectedDoors(createAppRouter());
test("[control:b22-door-counts] door totals and billing migration", () => {
  expect(doors).toHaveLength(167);
  expect(doors.filter((d) => "mcp" in d.meta)).toHaveLength(93);
  expect(doors.filter((d) => d.meta.access === "human")).toHaveLength(47);
  expect(doors.filter((d) => d.meta.access === "workspace-admin")).toHaveLength(
    27,
  );
  expect(API_ERROR_CODES).toHaveLength(43);
  const migrations = readdirSync(
    resolve(import.meta.dir, "../../../packages/supabase/supabase/migrations"),
  )
    .filter((name) => name.endsWith(".sql"))
    .sort();
  expect(migrations).toHaveLength(49);
  expect(migrations.at(-1)).toBe(
    "20270115000200_artefact_picture_shape_validate.sql",
  );
  expect(migrations.filter((name) => name.includes("_b21_"))).toEqual([]);
});
