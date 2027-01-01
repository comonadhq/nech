import { keepStepBelow, notePage } from "./step-below";

export const ROUTER_TREE_OF_A_STEP = "__PRIVATE_NEXTJS_INTERNALS_TREE";

const PAGE_WITH_LAYERS =
  /^\/w\/[^/]+(?:\/knowledge|\/(?:channels|dm)\/[^/]+)?$/;

export function forgetRouterTree(step: unknown): void {
  if (typeof step === "object" && step !== null)
    Reflect.deleteProperty(step, ROUTER_TREE_OF_A_STEP);
}

export interface RouterPage {
  readonly load: (path: string) => void;
  readonly step: (path: string) => void;
  readonly write: (path: string) => void;
  readonly isSamePage: (path: string) => boolean;
}

export function followRouterPage(firstPath: string): RouterPage {
  let known: string | null = firstPath;
  let next: string | null = null;
  return {
    load: (path) => {
      known = null;
      next = path;
    },
    step: (path) => {
      known = path;
      next = null;
    },
    write: (path) => {
      known = next === null || next === path ? path : null;
      next = null;
    },
    isSamePage: (path) => path === known && PAGE_WITH_LAYERS.test(path),
  };
}

export type RouterMove = "push" | "replace" | "traverse";

export function watchSteps(): (address: string, move: RouterMove) => void {
  const { history, location, navigation } = window;
  const firstAddress = navigation?.activation?.entry?.url ?? location.href;
  const page = followRouterPage(new URL(firstAddress).pathname);
  for (const kind of ["pushState", "replaceState"] as const) {
    const write = history[kind].bind(history);
    history[kind] = (step, unused, address) => {
      write(
        notePage(
          kind === "replaceState" ? keepStepBelow(step, history.state) : step,
          kind === "pushState",
          address,
        ),
        unused,
        address,
      );
      page.write(location.pathname);
    };
  }
  window.addEventListener(
    "popstate",
    ({ state }) => {
      if (page.isSamePage(location.pathname)) forgetRouterTree(state);
    },
    { capture: true },
  );
  return (address, move) => {
    const { pathname } = new URL(address, location.href);
    if (move === "traverse") page.step(pathname);
    else page.load(pathname);
  };
}
