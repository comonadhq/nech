import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ScrollArea, ScrollRegion } from "../src";

const partsOf = (html: string) =>
  [...html.matchAll(/data-slot="([^"]+)"/g)].map(([, slot]) => slot);

test("[control:draw-once-parts] the server draws each part of a scroll area that the browser needs", () => {
  const parts = [
    "scroll-area",
    "scroll-area-viewport",
    "scroll-area-content",
    "scroll-area-scrollbar",
    "scroll-area-thumb",
  ];
  expect(
    partsOf(renderToStaticMarkup(<ScrollArea>Messages</ScrollArea>)),
  ).toEqual(parts);
  expect(
    partsOf(
      renderToStaticMarkup(<ScrollRegion label="Prices">Table</ScrollRegion>),
    ),
  ).toEqual(parts);
});
