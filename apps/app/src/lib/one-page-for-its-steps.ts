export const ROUTER_TREE_OF_A_STEP = "__PRIVATE_NEXTJS_INTERNALS_TREE";

const CHAT = /^\/w\/[^/]+\/(?:channels|dm)\/[^/]+$/;

export function forgetRouterTree(step: unknown): void {
  if (typeof step === "object" && step !== null)
    Reflect.deleteProperty(step, ROUTER_TREE_OF_A_STEP);
}

export interface RouterPage {
  readonly goTo: (path: string) => void;
  readonly write: (path: string) => void;
  readonly isSameChat: (path: string) => boolean;
}

export function followRouterPage(firstPath: string): RouterPage {
  let known: string | null = firstPath;
  return {
    goTo: (path) => {
      known = path;
    },
    write: (path) => {
      if (path !== known) known = null;
    },
    isSameChat: (path) => path === known && CHAT.test(path),
  };
}

function readFirstPath(): string {
  const loaded = window.navigation?.activation?.entry?.url;
  return new URL(loaded ?? window.location.href).pathname;
}

export function watchSteps(): (address: string) => void {
  const page = followRouterPage(readFirstPath());
  for (const kind of ["pushState", "replaceState"] as const) {
    const write = window.history[kind].bind(window.history);
    window.history[kind] = (step, unused, address) => {
      write(step, unused, address);
      page.write(window.location.pathname);
    };
  }
  window.addEventListener(
    "popstate",
    ({ state }) => {
      if (page.isSameChat(window.location.pathname)) forgetRouterTree(state);
    },
    { capture: true },
  );
  return (address) =>
    page.goTo(new URL(address, window.location.href).pathname);
}
