import { afterEach, expect, test } from "bun:test";
import { fetchGuestKnowledgeRequests } from "../src/components/guest/guest-api";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const questionsWith = async (body: Readonly<Record<string, unknown>>) => {
  globalThis.fetch = Object.assign(async () => Response.json(body), {
    preconnect: realFetch.preconnect,
  });
  return fetchGuestKnowledgeRequests("10000000-0000-4000-8000-000000000001");
};

test("[control:guest-next-step] the next step for an AI in the browser of a guest names the tool of the page", async () => {
  const list = { requests: [], hasMore: false, nextCursor: null };
  expect(
    await questionsWith({
      ...list,
      nextStep: "Answer an open question with answer_knowledge_request.",
    }),
  ).toMatchObject({
    ok: true,
    data: {
      ...list,
      nextStep: "Answer an open question with nech_answer_knowledge.",
    },
  });
  expect(await questionsWith(list)).toMatchObject({ ok: true, data: list });
});
