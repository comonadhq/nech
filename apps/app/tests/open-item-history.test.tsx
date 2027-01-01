import { beforeEach, expect, test } from "bun:test";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import * as React from "react";
import {
  useHomeAddress,
  type HomeAddress,
} from "../src/components/home/use-home-address";
import { useOpenItemHistory } from "../src/components/list-page/use-open-item-history";
import { startSmallDom } from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();
const BASE = "http://nech.test/w/northwind/agents";

const at = (base: string, item: string | null): string => {
  const url = new URL(base);
  if (item === null) url.searchParams.delete("item");
  else url.searchParams.set("item", item);
  return url.href;
};

function makeBrowser() {
  const entries = [BASE];
  let place = 0;
  const popped = new Set<() => void>();
  const watching = new Set<() => void>();
  const tell = () => {
    for (const listener of watching) listener();
  };
  const read = () => entries[place] ?? "";
  return {
    read,
    popped,
    listItems: () =>
      entries.map((href) => new URL(href).searchParams.get("item")),
    push: (href: string) => {
      entries.splice(place + 1, entries.length, href);
      place += 1;
      tell();
    },
    replace: (href: string) => {
      entries.splice(place, 1, href);
      tell();
    },
    back: () => {
      setTimeout(() => {
        place = Math.max(0, place - 1);
        for (const listener of popped) listener();
        tell();
      }, 2);
    },
    subscribe: (listener: () => void) => {
      watching.add(listener);
      return () => void watching.delete(listener);
    },
  };
}
let browser = makeBrowser();

beforeEach(() => {
  browser = makeBrowser();
  const parts: Readonly<Record<string, unknown>> = {
    location: {
      get href() {
        return browser.read();
      },
    },
    history: {
      back: () => browser.back(),
      pushState: (_state: unknown, _title: string, href: string) =>
        browser.push(href),
      replaceState: (_state: unknown, _title: string, href: string) =>
        browser.replace(href),
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === "popstate") browser.popped.add(listener);
    },
  };
  for (const [name, value] of Object.entries(parts))
    Object.defineProperty(window, name, { configurable: true, value });
});

type ListPage = Pick<
  ReturnType<typeof useOpenItemHistory<string>>,
  "open" | "goToList"
>;

async function openList() {
  const latest: { page: ListPage | null } = { page: null };
  function Page() {
    const href = React.useSyncExternalStore(browser.subscribe, browser.read);
    const openKey = new URL(href).searchParams.get("item");
    const history = useOpenItemHistory<string>({
      openKey,
      readKey: (search) => search.get("item"),
      addressOf: at,
      write: (item) => browser.replace(at(browser.read(), item)),
    });
    latest.page = history;
    return <p>{history.isClosing || openKey === null ? "list" : openKey}</p>;
  }
  const app = await openRoot(<Page />, () => false);
  const step = async (run: (page: ListPage) => void) => {
    await act(async () => {
      if (latest.page !== null) run(latest.page);
    });
    await app.settle();
    return app.text();
  };
  return {
    step,
    push: (item: string) => step(() => browser.push(at(BASE, item))),
  };
}

test("[control:list-history-same-address] Close shows the list, also when a different part came back to the address of the page", async () => {
  const { step, push } = await openList();
  expect(await step((page) => page.open("ada"))).toBe("ada");
  expect(await push("bob")).toBe("bob");
  expect(await push("ada")).toBe("ada");
  expect(await step((page) => page.goToList())).toBe("list");
  expect(browser.read()).toBe(BASE);
  expect(await step((page) => page.open("bob"))).toBe("bob");
});

test("[control:list-history-own-step] Close goes one step back only when the page made this step", async () => {
  const { step, push } = await openList();
  await step((page) => page.open("ada"));
  expect(browser.listItems()).toEqual([null, "ada"]);
  await step((page) => page.goToList());
  expect(browser.read()).toBe(BASE);
  await push("bob");
  await step((page) => page.goToList());
  expect(browser.listItems()).toEqual([null, null]);
});

test("[control:list-history-press-while-back] a press during the step back opens its row after it", async () => {
  const { step } = await openList();
  await step((page) => page.open("ada"));
  const shown = await step((page) => {
    page.goToList();
    page.open("bob");
  });
  expect(shown).toBe("bob");
  expect(browser.listItems()).toEqual([null, "bob"]);
});

test("[control:home-late-decision] a decision that ends after a change of the filter keeps the new filter", async () => {
  const [first, second] = [1, 2].map(
    (part) => `60000000-0000-4000-8000-00000000000${part}`,
  );
  if (first === undefined || second === undefined) throw new Error("no IDs");
  const seen: HomeAddress[] = [];
  function Page() {
    const address = useHomeAddress();
    seen.push(address);
    return <p>{`${address.filters.whose} ${address.openId ?? "list"}`}</p>;
  }
  const app = await openRoot(
    <NuqsTestingAdapter hasMemory searchParams={`?report=${first}`}>
      <Page />
    </NuqsTestingAdapter>,
    () => false,
  );
  const atPress = seen.at(-1);
  await act(async () => atPress?.changeFilters({ whose: "all" }));
  await app.settle();
  await act(async () => atPress?.moveOpenTo(second));
  await app.settle();
  expect(app.text()).toBe(`all ${second}`);
});
