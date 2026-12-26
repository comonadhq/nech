export const ROUTER_TREE_OF_A_STEP = "__PRIVATE_NEXTJS_INTERNALS_TREE";

const CHAT = /^\/w\/[^/]+\/(?:channels|dm)\/[^/]+$/;

export function forgetRouterTree(step: unknown): void {
  if (typeof step === "object" && step !== null)
    Reflect.deleteProperty(step, ROUTER_TREE_OF_A_STEP);
}

export interface RouterPage {
  readonly load: (path: string) => void;
  readonly step: (path: string) => void;
  readonly write: (path: string) => void;
  readonly isSameChat: (path: string) => boolean;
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
    isSameChat: (path) => path === known && CHAT.test(path),
  };
}

export type RouterMove = "push" | "replace" | "traverse";

export function watchSteps(): (address: string, move: RouterMove) => void {
  const { history, location, navigation } = window;
  const loaded = navigation?.activation?.entry;
  const page = followRouterPage(new URL(loaded?.url ?? location.href).pathname);
  const dropCopy = (step: unknown): void => {
    if (page.isSameChat(location.pathname)) forgetRouterTree(step);
  };
  for (const kind of ["pushState", "replaceState"] as const) {
    const write = history[kind].bind(history);
    history[kind] = (step, unused, address) => {
      write(step, unused, address);
      page.write(location.pathname);
    };
  }
  window.addEventListener("popstate", ({ state }) => dropCopy(state), {
    capture: true,
  });
  if (loaded?.key !== navigation?.currentEntry?.key) dropCopy(history.state);
  return (address, move) => {
    const { pathname } = new URL(address, location.href);
    if (move === "traverse") page.step(pathname);
    else page.load(pathname);
  };
}
