import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Credentials } from "../src/components/channel-sync/credentials";
import { startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

const open = startSmallDom();

test("[control:sync-secret] a pending or failed credential save leaves no copy in the field or query cache", async () => {
  const client = new QueryClient();
  const pending = Promise.withResolvers<Response>();
  const secret = crypto.randomUUID();
  const requests: string[] = [];
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: (_url: string, init: RequestInit) => {
      requests.push(String(init.body));
      return pending.promise;
    },
  });
  const page = await open(
    <QueryClientProvider client={client}>
      <Credentials
        sync={{
          apiOrigin: "https://api.nech.test",
          base: "/api/workspaces/orders/channel-syncs",
        }}
        id={crypto.randomUUID()}
      />
    </QueryClientProvider>,
    () => false,
  );
  await page.type("API token", secret);
  await page.submit("api_token");
  expect(requests).toEqual([
    JSON.stringify({ credentialKind: "api_token", secret }),
  ]);
  expect(page.get("API token").value).toBe("");
  expect(client.getMutationCache().getAll()).toHaveLength(0);
  expect(client.getQueryCache().getAll()).toHaveLength(0);
  await act(async () => {
    pending.resolve(Response.json({ message: secret }, { status: 400 }));
    await pending.promise;
  });
  await page.settle();
  expect(page.text()).toContain("Nech could not save");
  expect(page.text()).not.toContain(secret);
  expect(client.getMutationCache().getAll()).toHaveLength(0);
});
