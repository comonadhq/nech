import type { Browser, Page } from "@playwright/test";
import { field, randomClientAddress, type Board } from "./harness";

export const makeBrowserLink = async (
  board: Board,
  {
    requireApproval = false,
    scopes = ["messages:read", "messages:send"],
  }: {
    readonly requireApproval?: boolean;
    readonly scopes?: readonly string[];
  } = {},
): Promise<string> =>
  field(
    await board.alice.api("invitations", {
      conversationId: board.general,
      accessMode: "web_view",
      historyMode: "authorised",
      requireApproval,
      scopes,
      credentialTtlSeconds: 604_800,
    }),
    "url",
  );

export async function openBrowserOfGuest(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    extraHTTPHeaders: { "x-real-ip": randomClientAddress() },
  });
  return { context, tab: await context.newPage() };
}

export async function joinChat(tab: Page, link: string): Promise<void> {
  await tab.goto(link);
  await tab.getByLabel("Your name").fill("Dana Reed");
  await tab.getByRole("button", { name: "Join the chat" }).click();
  await tab.waitForURL(({ pathname }) => pathname === "/guest");
}

export async function installPageTools(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const tools = new Map<
      string,
      {
        readonly name: string;
        readonly annotations?: Readonly<Record<string, unknown>>;
        readonly execute: (
          input: Readonly<Record<string, unknown>>,
        ) => Promise<unknown>;
      }
    >();
    const modelContext = {
      registerTool: (
        tool: {
          readonly name: string;
          readonly annotations?: Readonly<Record<string, unknown>>;
          readonly execute: (
            input: Readonly<Record<string, unknown>>,
          ) => Promise<unknown>;
        },
        options?: { readonly signal?: AbortSignal },
      ) => {
        tools.set(tool.name, tool);
        options?.signal?.addEventListener("abort", () => {
          tools.delete(tool.name);
        });
      },
      unregisterTool: (name: string) => {
        tools.delete(name);
      },
    };
    Object.defineProperty(document, "modelContext", {
      configurable: true,
      value: modelContext,
    });
    Reflect.set(window, "__nechWebMcpTools", tools);
  });
}
