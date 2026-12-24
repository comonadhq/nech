import { expect, test } from "bun:test";
import type { Metadata } from "next";
import { metadata } from "../src/app/(marketing)/page";
import { pageMetadata } from "../src/lib/public-page/page";

function shownTitle({ title }: Metadata): string | undefined {
  if (typeof title === "string") return `${title} | Nech`;
  return title && "absolute" in title
    ? (title.absolute ?? undefined)
    : undefined;
}

const searchResult = (metadata: Metadata) => ({
  title: shownTitle(metadata),
  description: metadata.description,
  canonical: metadata.alternates?.canonical,
});

test("[control:public-one-record] the home page has the title, the description and the address of its record", () => {
  expect(searchResult(metadata)).toEqual(searchResult(pageMetadata("/")));
});
