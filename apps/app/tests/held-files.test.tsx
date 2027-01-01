import { beforeEach, describe, expect, test } from "bun:test";
import type { ListHeldFilesResponseDto } from "@nech/contracts";
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import { NextRequest } from "next/server";
import * as React from "react";
import { GET as readFilesRoute } from "../src/app/api/workspaces/[workspaceSlug]/knowledge/pending-answers/files/route";
import { GET as downloadRoute } from "../src/app/api/workspaces/[workspaceSlug]/artefacts/[artefactId]/download/route";
import { PendingAnswerCard } from "../src/components/knowledge/pending-answer-card";
import type {
  PendingItem,
  PendingMessage,
} from "../src/components/knowledge/pending-item";
import {
  closedFileWords,
  lookAtFiles,
  maySendAfter,
  parseListHeldFilesResponse,
} from "../src/lib/held-files";
import { EMPTY_HELD_DRAFT, type HeldDraft } from "../src/lib/held-draft";
import { createItemMemory, type ItemMemory } from "../src/lib/item-memory";
import { fileAddressesOf } from "../src/lib/shared-files";
import {
  listNodes,
  makeEvent,
  startSmallDom,
  type DomNode,
} from "./support/small-dom";
import { act } from "./support/watched-step";

const openRoot = startSmallDom();

const id = (part: number) =>
  `70000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [HELD, CHAT, CLAUDE, DANA] = [id(1), id(2), id(3), id(4)];

const PDF = {
  type: "artefact_ref",
  artefactId: id(10),
  versionId: id(11),
  versionNumber: 2,
  filename: "offer.pdf",
  detectedMimeType: "application/pdf",
  sizeBytes: 40_000,
  sha256: "a".repeat(64),
  state: "ready",
} as const;
const photo = (part: number) => ({
  ...PDF,
  artefactId: id(part),
  versionId: id(part + 1),
  versionNumber: 1,
  filename: `chair-${part}.png`,
  detectedMimeType: "image/png",
  picture: { width: 800, height: 600 },
});
const OTHER_CHAT = {
  type: "closed_file",
  versionId: id(30),
  filename: "price.pdf",
  reason: "other_chat",
} as const;

const PARTY = {
  kind: "agent",
  primaryProvider: "claude",
  ownerDisplayName: "Alice Morgan",
} as const;
const MESSAGE: PendingMessage = {
  id: HELD,
  chat: {
    conversationId: CHAT,
    kind: "private_channel",
    channelSlug: "acme-order",
    channelName: "acme-order",
  },
  agent: { ...PARTY, participantId: CLAUDE, displayName: "Claude" },
  asker: {
    participantId: DANA,
    displayName: "Dana Reed",
    kind: "external_contact",
    primaryProvider: null,
    ownerDisplayName: null,
    side: "outside",
  },
  reason: "next",
  askerText: "Can you send the offer?",
  askerTextAt: "2026-12-26T08:36:00.000Z",
  mayPermitWorkspace: false,
  answer: "Here is the offer.",
  filenames: ["offer.pdf"],
  newerTextAt: null,
  readers: [],
  expiresAt: "2027-01-01T08:36:00.000Z",
  blockedBy: null,
  seenKey: "a".repeat(64),
  waitsSince: "2026-12-26T08:37:00.000Z",
};
const held = (item: Partial<PendingMessage> = {}): PendingItem => ({
  kind: "message",
  item: { ...MESSAGE, ...item },
});

type Watched = {
  readonly place: unknown;
  readonly tell: (isIn: boolean) => void;
};
let watched: readonly Watched[] = [];

beforeEach(() => {
  watched = [];
  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    writable: true,
    value: class {
      constructor(
        readonly report: (
          entries: readonly { readonly isIntersecting: boolean }[],
        ) => void,
      ) {}
      observe(place: unknown) {
        watched = [
          ...watched,
          {
            place,
            tell: (isIntersecting) => this.report([{ isIntersecting }]),
          },
        ];
      }
      disconnect() {}
    },
  });
});

const LONG_NAME = `offer-for-the-forty-chairs-${"of-the-large-room-".repeat(8)}2026.png`;

const seeAll = () =>
  act(async () => {
    for (const { tell } of watched) tell(true);
  });

function answerReads(
  ...answers: readonly (() => Response | Promise<Response>)[]
) {
  const addresses: string[] = [];
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: async (input: string | URL | Request) => {
      addresses.push(String(input instanceof Request ? input.url : input));
      const next = answers[addresses.length - 1] ?? answers.at(-1);
      if (next === undefined) throw new Error("No answer is ready.");
      return next();
    },
  });
  return addresses;
}

const list = (...files: ListHeldFilesResponseDto["files"]) =>
  Response.json({ files });
const refuse = () =>
  Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 });

function Pane({
  client,
  pending = held(),
  isInPane = true,
  isWaiting = true,
  address = "",
  memory,
}: {
  readonly client: QueryClient;
  readonly pending?: PendingItem;
  readonly isInPane?: boolean;
  readonly isWaiting?: boolean;
  readonly address?: string;
  readonly memory?: ItemMemory<HeldDraft>;
}) {
  return (
    <NuqsTestingAdapter searchParams={address}>
      <QueryClientProvider client={client}>
        <PendingAnswerCard
          pending={pending}
          isWaiting={isWaiting}
          workspace={{ slug: "northwind", name: "Northwind Studio" }}
          isChatOfPerson={() => false}
          memory={memory}
          {...(isInPane
            ? {
                pane: {
                  title: "Offer",
                  isReadOnly: false,
                  render: (body: React.ReactNode, foot: React.ReactNode) => (
                    <div>
                      {body}
                      {foot}
                    </div>
                  ),
                },
              }
            : {})}
          onDecided={() => {}}
          onStale={() => {}}
        />
      </QueryClientProvider>
    </NuqsTestingAdapter>
  );
}

const nodesOf = (tag: string): readonly DomNode[] => {
  const body: unknown = Reflect.get(globalThis, "document");
  if (typeof body !== "object" || body === null) return [];
  const root: DomNode = Reflect.get(body, "body");
  return listNodes(root).filter(({ tagName }) => tagName === tag);
};

const ANSWER: Extract<PendingItem, { readonly kind: "answer" }> = {
  kind: "answer",
  item: {
    id: HELD,
    knowledgeRequestId: id(5),
    chat: MESSAGE.chat,
    agent: MESSAGE.agent,
    asker: MESSAGE.asker,
    question: "Can you send the offer?",
    purpose: "We plan the room.",
    askedAt: "2026-12-26T08:36:00.000Z",
    expiresAt: MESSAGE.expiresAt,
    outcome: "answered",
    answer: "It stands in the file.",
    note: null,
    uncertainties: [],
    asOfAt: "2026-12-26T08:37:00.000Z",
    sources: [
      {
        kind: "artefact_version",
        artefactVersionId: PDF.versionId,
        filename: PDF.filename,
        isHiddenFromReaders: false,
      },
    ],
    readers: [],
    mayPermitWorkspace: false,
    blockedBy: null,
    seenKey: MESSAGE.seenKey,
    waitsSince: MESSAGE.waitsSince,
  },
};

const waitForButtons = () => act(() => Bun.sleep(750));

describe("[control:held-pane-one-read] one opening of a waiting text is one read of its files", () => {
  test("a change of the window reads nothing again, and the next opening reads again", async () => {
    const reads = answerReads(() => list(PDF));
    const client = new QueryClient();
    const page = await openRoot(
      <Pane client={client} />,
      () => client.isFetching() > 0,
    );
    const address = `/api/workspaces/northwind/knowledge/pending-answers/files?pendingAnswerId=${HELD}`;
    expect(reads).toEqual([address]);
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    });
    await page.show(<Pane client={client} pending={held()} />);
    await page.settle();
    expect(reads).toHaveLength(1);
    await page.show(<div />);
    await page.show(<Pane client={client} />);
    expect(reads).toEqual([address, address]);
    focusManager.setFocused(undefined);
  });

  test("the same text on a different page is a new opening, also when one page takes the place of the other at once", async () => {
    const reads = answerReads(() => list(PDF));
    const client = new QueryClient();
    const page = await openRoot(
      <Pane key="home" client={client} />,
      () => client.isFetching() > 0,
    );
    expect(reads).toHaveLength(1);
    await page.show(<Pane key="knowledge" client={client} />);
    expect(reads).toHaveLength(2);
  });

  test("the read goes out when the browser says that it is offline", async () => {
    const reads = answerReads(() => list(PDF));
    const client = new QueryClient();
    onlineManager.setOnline(false);
    try {
      const page = await openRoot(
        <Pane client={client} />,
        () => client.isFetching() > 0,
      );
      expect(reads).toHaveLength(1);
      expect(page.textOf("held-files")).toContain("press to download");
    } finally {
      onlineManager.setOnline(true);
    }
  });

  test("a card of the list with its large picture in the address is open at once", async () => {
    const reads = answerReads(() => list(photo(20)));
    const client = new QueryClient();
    const page = await openRoot(
      <Pane
        client={client}
        isInPane={false}
        address={`?heldPicture=${HELD}:0`}
      />,
      () => client.isFetching() > 0,
    );
    expect(reads).toHaveLength(1);
    expect(page.text()).toContain("Download");
  });

  test("a card of the list reads its files when it comes into view, and a text with no files reads nothing", async () => {
    const reads = answerReads(() => list(PDF));
    const client = new QueryClient();
    const page = await openRoot(
      <Pane client={client} isInPane={false} />,
      () => client.isFetching() > 0,
    );
    expect(reads).toEqual([]);
    expect(page.text()).toContain("offer.pdf");
    await seeAll();
    await page.settle();
    expect(reads).toHaveLength(1);
    await page.show(
      <Pane client={client} pending={held({ id: id(8), filenames: [] })} />,
    );
    expect(reads).toHaveLength(1);
  });
});

describe("[control:held-pane-look] the person sends after a look at the files", () => {
  const SEND = "Send message";
  const openPane = async (
    pending: PendingItem,
    ...answers: readonly (() => Response | Promise<Response>)[]
  ) => openPaneWith(undefined, pending, ...answers);
  const openPaneWith = async (
    memory: ItemMemory<HeldDraft> | undefined,
    pending: PendingItem,
    ...answers: readonly (() => Response | Promise<Response>)[]
  ) => {
    const reads = answerReads(...answers);
    const client = new QueryClient();
    const page = await openRoot(
      <Pane
        client={client}
        pending={pending}
        {...(memory === undefined ? {} : { memory })}
      />,
      () => client.isFetching() > 0,
    );
    await seeAll();
    await waitForButtons();
    return { page, reads, client };
  };
  const finish = (picture: DomNode | undefined, type: "load" | "error") =>
    act(async () => {
      picture?.dispatchEvent({ ...makeEvent(type), bubbles: false });
    });

  test("the button waits for each picture, and a picture that fails does not block it", async () => {
    const { page } = await openPane(
      held({ filenames: ["chair-20.png", "chair-22.png"] }),
      () => list(photo(20), photo(22)),
    );
    const [first, second] = nodesOf("IMG");
    expect(first?.getAttribute("loading")).toBe("eager");
    expect(first?.getAttribute("src")).toBe(
      `/api/workspaces/northwind/artefacts/${id(20)}/picture?version=1&size=chat&pendingAnswerId=${HELD}`,
    );
    expect(page.isOff(SEND)).toBe(true);
    expect(page.isOff("Do not send")).toBe(false);
    expect(page.textOf("answer-readiness")).toBe(
      "The pictures are loading. You can send when they are here.",
    );
    await finish(first, "load");
    expect(page.isOff(SEND)).toBe(true);
    await finish(second, "error");
    expect(page.text()).toContain("This picture did not load");
    expect(page.isOff(SEND)).toBe(false);
  });

  test("a list that does not load says so, sending stays possible, and only a press reads again", async () => {
    const { page, reads } = await openPane(held(), refuse, () => list(PDF));
    expect(page.textOf("held-file-names")).toBe("offer.pdf");
    expect(page.textOf("held-files")).toContain(
      "Nech could not show the file.",
    );
    expect(page.textOf("answer-readiness")).toBe(
      "Nech could not show the file. You send it without a look.",
    );
    expect(page.isOff(SEND)).toBe(false);
    expect(reads).toHaveLength(1);
    await page.press("Try again");
    await seeAll();
    expect(reads).toHaveLength(2);
    expect(page.text()).not.toContain("Nech could not show");
    expect(nodesOf("A").map((link) => link.getAttribute("href"))).toEqual([
      `/api/workspaces/northwind/artefacts/${id(10)}/download?version=2&pendingAnswerId=${HELD}`,
    ]);
    expect(page.isOff(SEND)).toBe(false);
  });

  test("the full name of each file of a message stands there in each state", async () => {
    const pending = held({ filenames: [LONG_NAME] });
    const { page, client } = await openPane(pending, refuse, () =>
      list({ ...photo(20), filename: LONG_NAME }),
    );
    expect(page.textOf("held-file-names")).toBe(LONG_NAME);
    await page.press("Try again");
    await page.settle();
    expect(nodesOf("IMG")).toHaveLength(1);
    expect(page.textOf("held-file-names")).toBe(LONG_NAME);
    await page.show(
      <Pane client={client} pending={pending} isWaiting={false} />,
    );
    expect(page.textOf("held-file-names")).toBe(LONG_NAME);
  });

  test("the names have the order of the files", async () => {
    await openPane(
      held({ filenames: ["chair-22.png", "offer.pdf", "chair-20.png"] }),
      () => list(photo(20), PDF, photo(22)),
    );
    expect(
      nodesOf("LI").flatMap(({ textContent }) =>
        textContent.includes(".") ? [textContent] : [],
      ),
    ).toEqual(["chair-20.png", "offer.pdf", "chair-22.png"]);
  });

  test("a file that is gone has no name and no wrong reason", async () => {
    const { page } = await openPane(ANSWER, () =>
      list({ type: "closed_file", versionId: id(32), reason: "gone" }),
    );
    expect(page.textOf("held-files")).toBe("This file is no longer here.");
  });

  test("an empty list shows the names, and says that nothing opened", async () => {
    const { page } = await openPane(held(), () => list());
    expect(page.textOf("held-file-names")).toBe("offer.pdf");
    expect(page.textOf("held-files")).toBe(
      "Nech could not show the file. Try again",
    );
  });

  test("the files of an answer keep their place while they load, and a changed answer waits for no file", async () => {
    const answers = Promise.withResolvers<Response>();
    const { page } = await openPane(ANSWER, refuse, () => answers.promise);
    expect(page.textOf("answer-readiness")).toBe(
      "Nech could not show the file of this answer. You send it without a look at it.",
    );
    await page.press("Try again");
    await seeAll();
    expect(page.textOf("held-files")).toBe("Loading the file");
    expect(page.isOff("Send answer")).toBe(true);
    await page.press("Change it");
    await seeAll();
    expect(page.isOff("Send answer")).toBe(false);
    await act(async () => {
      answers.resolve(list(PDF));
    });
    await page.settle();
    expect(page.textOf("held-files")).toContain("press to download");
  });

  test("a newer answer brings its own files, and the text that the person began waits for no file", async () => {
    const memory = createItemMemory<HeldDraft>();
    memory.write(id(6), {
      ...EMPTY_HELD_DRAFT,
      text: "Dana, I send it on Monday.",
      questionId: ANSWER.item.knowledgeRequestId,
    });
    const { page, reads } = await openPaneWith(memory, ANSWER, () =>
      list(photo(20)),
    );
    expect(reads).toEqual([expect.stringContaining(HELD)]);
    expect(page.text()).toContain("Your text is below it.");
    const [picture] = nodesOf("IMG");
    expect(picture?.getAttribute("src")).toContain(`pendingAnswerId=${HELD}`);
    expect(page.isOff("Send answer")).toBe(false);
    await page.press("Undo the change");
    await seeAll();
    expect(page.isOff("Send answer")).toBe(true);
    await finish(picture, "load");
    expect(page.isOff("Send answer")).toBe(false);
  });

  test("no large picture opens while the decision is on its way", async () => {
    let steps = 0;
    const never = new Promise<Response>(() => undefined);
    const { page } = await openPane(
      held({ filenames: ["chair-20.png"] }),
      () => list(photo(20)),
      () => never,
    );
    Reflect.set(window, "history", {
      pushState: () => {
        steps += 1;
      },
    });
    await finish(nodesOf("IMG")[0], "load");
    await page.press("Send message");
    expect(page.textOf("answer-readiness")).toBe(
      "Your decision is on its way.",
    );
    await page.press("Open chair-20.png");
    expect(steps).toBe(0);
  });

  test("a closed file has its name and the reason, and no address", async () => {
    const { page } = await openPane(
      held({ filenames: ["price.pdf", "salary\u202E.pdf"] }),
      () =>
        list(OTHER_CHAT, {
          ...OTHER_CHAT,
          versionId: id(31),
          filename: "salary\u202E.pdf",
          reason: "one_person",
        }),
    );
    const words = page.textOf("held-files");
    expect(words).toContain(
      "price.pdfThis file is from a different chat, so it does not open here. Ask Claude what is in it.",
    );
    expect(words).toContain(
      "Only Claude can open this file. Ask Claude what is in it.",
    );
    expect(words).toContain("salary[U+202E].pdf");
    expect(words).not.toContain("\u202E");
    expect(nodesOf("A")).toEqual([]);
    expect(page.isOff(SEND)).toBe(false);
  });

  test("a text that no longer waits shows only the names", async () => {
    const pending = held({ filenames: ["chair-20.png"] });
    const { page, reads, client } = await openPane(pending, () =>
      list(photo(20)),
    );
    expect(nodesOf("IMG")).toHaveLength(1);
    await page.show(
      <Pane client={client} pending={pending} isWaiting={false} />,
    );
    expect(nodesOf("IMG")).toEqual([]);
    expect(page.textOf("held-files")).toBe("");
    expect(page.textOf("held-file-names")).toBe("chair-20.png");
    expect(reads).toHaveLength(1);
  });
});

describe("[control:held-files-words] what the page says about the files", () => {
  const look = (
    state: Parameters<typeof lookAtFiles>[0]["state"],
    fileCount: number,
    form: "answer" | "message" = "message",
  ) =>
    lookAtFiles({
      state,
      form,
      fileCount,
      pictureKeys: [],
      settledKeys: new Set(),
    });

  test("one file and many files have their own words", () => {
    expect(look({ kind: "failed" }, 2)).toEqual({
      kind: "blind",
      words: "Nech could not show the files. You send them without a look.",
    });
    expect(look({ kind: "failed" }, 1, "answer")).toEqual({
      kind: "blind",
      words:
        "Nech could not show the file of this answer. You send it without a look at it.",
    });
    expect(look({ kind: "loading" }, 1)).toEqual({
      kind: "list",
      words: "The file is loading. You can send when it is here.",
    });
    expect(
      (["none", "loading", "failed"] as const).map((kind) =>
        maySendAfter(look({ kind }, 1)),
      ),
    ).toEqual([true, false, true]);
  });

  test("no reason names a chat", () => {
    for (const reason of ["other_chat", "one_person"] as const)
      expect(closedFileWords({ reason }, "Claude")).not.toContain("#");
  });
});

describe("[control:held-files-parse] the app takes only an answer that it knows", () => {
  test("a file, a closed file and nothing else", () => {
    const files = [PDF, photo(20), OTHER_CHAT];
    expect(parseListHeldFilesResponse({ files })).toEqual({ files });
    for (const wrong of [
      null,
      {},
      { files: [{ ...OTHER_CHAT, reason: "secret" }] },
      { files: [{ type: "text", text: "Hello" }] },
      { files: [{ ...PDF, versionNumber: 0 }] },
    ])
      expect(parseListHeldFilesResponse(wrong)).toBeUndefined();
  });
});

describe("[control:held-files-addresses] the addresses of a file name the waiting text", () => {
  test("only a member of the chat gets the page of the file", () => {
    const surface = {
      kind: "held",
      workspaceSlug: "north wind",
      pendingAnswerId: HELD,
    } as const;
    const root = `/api/workspaces/north%20wind/artefacts/${PDF.artefactId}`;
    expect(fileAddressesOf(PDF, { ...surface, isInChat: false })).toEqual({
      chatPicture: `${root}/picture?version=2&size=chat&pendingAnswerId=${HELD}`,
      fullPicture: `${root}/picture?version=2&size=full&pendingAnswerId=${HELD}`,
      download: `${root}/download?version=2&pendingAnswerId=${HELD}`,
      page: null,
    });
    expect(fileAddressesOf(PDF, { ...surface, isInChat: true }).page).toBe(
      `/w/north%20wind/artefacts?artefactId=${PDF.artefactId}`,
    );
  });
});

describe("[control:held-files-routes] a wrong address of the app asks the API nothing", () => {
  test("the read of the files needs one ID, and the download takes one at most", async () => {
    const reads = answerReads(refuse);
    const workspace = { workspaceSlug: "northwind" };
    const ask = (query: string) =>
      new NextRequest(`https://app.nech.ai/api/x${query}`);
    const files = (query: string) =>
      readFilesRoute(ask(query), { params: Promise.resolve(workspace) });
    const download = (query: string) =>
      downloadRoute(ask(query), {
        params: Promise.resolve({ ...workspace, artefactId: PDF.artefactId }),
      });
    for (const response of [
      await files(""),
      await files("?pendingAnswerId=abc"),
      await files(`?pendingAnswerId=${HELD}&pendingAnswerId=${HELD}`),
      await download("?pendingAnswerId=abc"),
      await download("?pendingAnswerId="),
      await download(`?pendingAnswerId=${HELD}&pendingAnswerId=${HELD}`),
      await download("?contactId=x"),
    ])
      expect(response.status).toBe(400);
    expect(reads).toEqual([]);
  });
});
