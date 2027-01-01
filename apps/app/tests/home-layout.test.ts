import { expect, test } from "bun:test";
import { layoutHome } from "../src/lib/home-layout";

test.each([
  ["1440 px with the menu", 1208, false, ["who", "band", "action"], 432],
  ["1440 px with an open item", 1208, true, ["band"], 336],
  ["1024 px with an open item above the list", 760, true, [], 0],
  ["1024 px with the menu", 792, false, ["band", "action"], 264],
  ["a very wide screen", 2000, false, ["who", "band", "action"], 720],
  ["a small window", 560, false, ["action"], 0],
  ["a phone", 390, false, ["action"], 0],
] as const)(
  "[control:b22-home-columns] %s has the columns that fit, and the title keeps its room",
  (_, width, hasPane, columns, bandWidth) => {
    const layout = layoutHome(width, hasPane);
    expect(layout.columns.map(({ id }) => id)).toEqual([...columns]);
    expect(layout.bandWidth).toBe(bandWidth);
  },
);

test.each([
  ["below the width of a phone", 760, false, true, ["action"]],
  ["above the width of a phone", 780, false, false, ["action"]],
  ["on a wide screen", 1812, false, false, ["who", "band", "action"]],
  ["with an open item above the list", 1430, true, false, []],
] as const)(
  "[control:home-layout-large-text] with text of 24 px %s, Home and its styles agree",
  (_, px, hasPane, isPhone, columns) => {
    const layout = layoutHome(px, hasPane, 24);
    expect(layout.isPhone).toBe(isPhone);
    expect(layout.columns.map(({ id }) => id)).toEqual([...columns]);
    const taken = layout.columns.reduce(
      (sum, { width }) => sum + Number.parseFloat(width),
      0,
    );
    const rowWithoutColumns = (2 + 1.75 + 10 + 3.5) * 24;
    if (!isPhone && !hasPane)
      expect(taken + rowWithoutColumns).toBeLessThanOrEqual(px);
  },
);
