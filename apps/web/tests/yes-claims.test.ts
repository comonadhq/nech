import { describe, expect, test } from "bun:test";
import { PUBLIC_PATHS } from "../src/content/registry";
import { llmsIndex } from "../src/lib/public-page/site-files";
import { publicPage } from "../src/lib/public-page/page";
import { pageMarkdown } from "../src/lib/public-page/page-markdown";

const TEXTS = [
  ...PUBLIC_PATHS.map((path) => [path, pageMarkdown(publicPage(path))]),
  ["/llms.txt", llmsIndex()],
] as const;

const PROMISES_TOO_MUCH = {
  "a yes for each text of an AI":
    /approve what your AI sends|decide what your AI sends(?! to guests)/i,
  "a look at each thread": /see every thread/i,
  "a list of all that waits":
    /(?:every|each) item that waits|everything that waits/i,
  "a yes for the words of a guest": /\bguest replies\b|\ba guest reply\b/i,
  "a look at all work": /(?:lists|for|see) (?:each|every) request/i,
};

describe("[control:public-yes-claims] what waits for a yes on the public pages", () => {
  test.each(Object.entries(PROMISES_TOO_MUCH))(
    "no page promises %s",
    (_claim, pattern) => {
      expect(
        TEXTS.flatMap(([path, text = ""]) => {
          const found = pattern.exec(text)?.[0];
          return found === undefined ? [] : [`${path}: ${found}`];
        }),
      ).toEqual([]);
    },
  );
});
