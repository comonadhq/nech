import { expect, test } from "bun:test";
import type { GetConnectLimitsResponseDto } from "@nech/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { GuestLimitsCard } from "../src/components/governance/guest-limits-card";
import { createAppQueryClient } from "../src/components/providers";
import { WorkspaceChromeProvider } from "../src/components/workspace-chrome";
import { startSmallDom } from "./support/small-dom";

const openRoot = startSmallDom();

const CHROME = {
  workspaceSlug: "northwind",
  status: "unavailable",
  outcome: { kind: "not_found" },
} as const;

const limitsOf = (maxContacts: number): GetConnectLimitsResponseDto => ({
  maxContacts,
  maxPendingInvitations: 5,
  contacts: 1,
  pendingInvitations: 0,
  ceilingContacts: 100,
  ceilingPendingInvitations: 100,
});

const FIELD = "Most guests";

async function saveAndLoseAnswer() {
  const secondRead = Promise.withResolvers<Response>();
  const sent: unknown[] = [];
  const serve = async (_input: string | URL | Request, init?: RequestInit) => {
    if (typeof init?.body !== "string") return secondRead.promise;
    sent.push(JSON.parse(init.body));
    throw new TypeError("network");
  };
  globalThis.fetch = Object.assign(serve, {
    preconnect: globalThis.fetch.preconnect,
  });
  const client = createAppQueryClient();
  client.setQueryDefaults(["guest-limits"], { staleTime: Infinity });
  const app = await openRoot(
    <QueryClientProvider client={client}>
      <WorkspaceChromeProvider value={CHROME}>
        <GuestLimitsCard
          workspaceSlug="northwind"
          initialLimits={limitsOf(10)}
        />
      </WorkspaceChromeProvider>
    </QueryClientProvider>,
    () => false,
  );
  await app.type(FIELD, "25");
  await app.submit("guest-limits-form");
  expect(sent).toEqual([{ maxContacts: 25 }]);
  return {
    app,
    isClosed: () =>
      app.get(FIELD).hasAttribute("readOnly") &&
      app.isOff("Save limits") &&
      app.isOff("Discard changes"),
    endSecondRead: async (answer: Response) => {
      secondRead.resolve(answer);
      await app.settle();
      await app.settle();
    },
  };
}

test("[control:guest-limits-second-read] after a lost answer the fields stay closed until Nech read the limits again", async () => {
  const { app, isClosed, endSecondRead } = await saveAndLoseAnswer();
  expect(isClosed()).toBe(true);
  await endSecondRead(Response.json(limitsOf(25)));
  expect(app.get(FIELD).value).toBe("25");
  expect(app.text()).toContain("The limits are saved.");
  expect(app.get(FIELD).hasAttribute("readOnly")).toBe(false);
});

test("[control:guest-limits-read-failed] a failed second read gives the fields back with the numbers of the person", async () => {
  const { app, isClosed, endSecondRead } = await saveAndLoseAnswer();
  await endSecondRead(new Response("{}", { status: 503 }));
  expect(isClosed()).toBe(false);
  expect(app.get(FIELD).value).toBe("25");
  expect(app.text()).toContain("Nech does not know if the limits are saved.");
});

test("[control:guest-limits-read-again] the card reads the number of guests again each minute", async () => {
  const serve = async () => Response.json(limitsOf(10));
  globalThis.fetch = Object.assign(serve, {
    preconnect: globalThis.fetch.preconnect,
  });
  const client = createAppQueryClient();
  await openRoot(
    <QueryClientProvider client={client}>
      <WorkspaceChromeProvider value={CHROME}>
        <GuestLimitsCard
          workspaceSlug="northwind"
          initialLimits={limitsOf(10)}
        />
      </WorkspaceChromeProvider>
    </QueryClientProvider>,
    () => client.isFetching() > 0,
  );
  expect(
    client
      .getQueryCache()
      .findAll({ queryKey: ["guest-limits"] })
      .flatMap(({ observers }) => observers)
      .map(({ options }) => options.refetchInterval),
  ).toEqual([60_000]);
});
