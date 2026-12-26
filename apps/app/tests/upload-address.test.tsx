import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { ArtefactDetailCard } from "../src/components/artefacts/artefact-detail-card";
import { ArtefactsListCard } from "../src/components/artefacts/artefacts-list-card";
import { UploadAddressContent } from "../src/components/upload/upload-address-view";
import {
  parseUploadAddress,
  sentFilename,
  stateAfterLook,
  stateAfterUpload,
  uploadProblem,
  uploadTokenOf,
  type UploadAnswer,
  type UploadPageState,
} from "../src/lib/upload-address";
import { parseArtefactListItem } from "../src/lib/m4-client-model";
import { renderPage } from "./render-page";

const TOKEN = `nech_upl_${"aB3-_".repeat(13)}`;
const BODY = {
  senderName: "Codex",
  senderKind: "ai",
  workspaceName: "Northwind",
  conversationKind: "private_channel",
  conversationName: "Partners",
  filename: "offer.pdf",
  state: "open",
  expiresAt: "2026-12-25T14:15:00.000Z",
  maxBytes: 26_214_400,
};
const answer = (
  status: number,
  body: unknown = undefined,
  retryAfter: string | null = null,
): UploadAnswer => ({ kind: "answer", status, retryAfter, body });
const address = () => {
  const parsed = parseUploadAddress(BODY);
  if (parsed === null) throw new Error("expected an address");
  return parsed;
};
const opened = (mayBeSaved = false) => ({
  kind: "open" as const,
  address: address(),
  problem: null,
  file: null,
  mayBeSaved,
});
const FILE = new File(["chair;240"], "offer.pdf");
const show = (state: UploadPageState) =>
  renderPage(
    createElement(UploadAddressContent, {
      state,
      onSend: () => {},
      onLookAgain: () => {},
    }),
  );

describe("[control:upload-address-page] the page behind an upload link", () => {
  test("only a complete secret behind # is a link", () => {
    expect(uploadTokenOf(`#${TOKEN}`)).toBe(TOKEN);
    for (const hash of ["", "#", `#${TOKEN.slice(1)}`, `#${TOKEN}x`, TOKEN])
      expect(uploadTokenOf(hash)).toBeNull();
  });

  test("the names show no hidden character and no false direction", () => {
    expect(
      parseUploadAddress({
        ...BODY,
        senderName: "Co\u202edex\u200b\n Admin",
        conversationName: "Par\u2066tners",
      }),
    ).toMatchObject({ senderName: "Codex Admin", chatName: "#Partners" });
    for (const [kind, words] of [
      ["dm", "a direct message"],
      ["group_dm", "a group chat"],
    ] as const)
      expect(
        parseUploadAddress({
          ...BODY,
          conversationKind: kind,
          conversationName: null,
        })?.chatName,
      ).toBe(words);
    expect(parseUploadAddress({ ...BODY, state: "gone" })).toBeNull();
  });

  test("each answer leads to one state, and no failure looks like a saved file", () => {
    expect(stateAfterLook(answer(200, BODY)).kind).toBe("open");
    expect(
      stateAfterLook(answer(200, { ...BODY, state: "ready" })),
    ).toMatchObject({ kind: "stored", address: { state: "ready" } });
    expect(stateAfterLook(answer(404)).kind).toBe("ended");
    expect(stateAfterLook(answer(200, "a page of a proxy")).kind).toBe(
      "unreachable",
    );
    expect(stateAfterLook(answer(429, undefined, "300"))).toEqual({
      kind: "unreachable",
      words:
        "Nech takes no more tries at this moment. Try again in 5 minutes, or ask your AI for a new link.",
    });
    expect(stateAfterLook({ kind: "no_answer", afterMs: 10 }).kind).toBe(
      "unreachable",
    );
    expect(
      stateAfterUpload(opened(), FILE, answer(201, { filename: "IMG_1.jpg" })),
    ).toMatchObject({
      kind: "stored",
      address: { filename: "IMG_1.jpg", state: "checking" },
    });
    expect(stateAfterUpload(opened(), FILE, answer(404)).kind).toBe("ended");
    for (const status of [400, 402, 409, 413, 429, 500, 503])
      expect(stateAfterUpload(opened(), FILE, answer(status))).toMatchObject({
        kind: "open",
        problem: expect.stringMatching(/\.$/),
        file: FILE,
      });
  });

  test("only a page that sent the file calls it the file of this person", () => {
    expect(
      stateAfterLook(answer(200, { ...BODY, state: "ready" })),
    ).toMatchObject({ kind: "stored", isSentHere: false });
    expect(stateAfterUpload(opened(), FILE, answer(201))).toMatchObject({
      kind: "stored",
      isSentHere: true,
    });
  });

  test("an ended link says that the file can be there only after a try with no clear answer", () => {
    const after = (answers: readonly UploadAnswer[]) =>
      answers.reduce<UploadPageState>(
        (state, next) =>
          state.kind === "open" ? stateAfterUpload(state, FILE, next) : state,
        opened(),
      );
    const broken: UploadAnswer = { kind: "no_answer", afterMs: 10 };
    expect(after([answer(404)])).toEqual({ kind: "ended", wasSent: false });
    expect(after([answer(400), answer(404)])).toEqual({
      kind: "ended",
      wasSent: false,
    });
    const busy = answer(503, undefined, "5");
    expect(after([busy, answer(404)])).toEqual({
      kind: "ended",
      wasSent: false,
    });
    for (const unclear of [broken, answer(500), answer(503)])
      expect(after([unclear, answer(400), answer(404)])).toEqual({
        kind: "ended",
        wasSent: true,
      });
  });

  test("for a chat with no name, the page says that it cannot show who gets the file", () => {
    const words = (conversationKind: string) => {
      const parsed = parseUploadAddress({ ...BODY, conversationKind });
      if (parsed === null) throw new Error("expected an address");
      return show({ ...opened(), address: parsed }).replace(/<[^>]*>/g, "");
    };
    const hint =
      "This page cannot show who is in this chat. Ask your AI who gets the file.";
    for (const kind of ["dm", "group_dm"]) expect(words(kind)).toContain(hint);
    expect(words("private_channel")).not.toContain(hint);
  });

  test("[control:upload-address-slow-words] a line that ends before 15 seconds is broken, and later it can also be too slow", () => {
    expect(uploadProblem({ kind: "no_answer", afterMs: 15_000 })).toBe(
      "The connection broke, or it is too slow for this file. Use Wi-Fi, or send the file again. Nech never saves it two times.",
    );
    expect(uploadProblem({ kind: "no_answer", afterMs: 14_999 })).toBe(
      "The connection broke. Send the file again. Nech never saves it two times.",
    );
    expect(uploadProblem(answer(503))).toBe(
      "Nech takes no more files at this moment. Send the file again in one minute. Nech never saves it two times.",
    );
    expect(uploadProblem(answer(409))).toBe(
      "This link has a file already. Ask your AI to look at it. Your AI can also give you a new link.",
    );
    expect(
      uploadProblem(
        answer(402, { error: { message: "This Workspace has no space." } }),
      ),
    ).toBe("This Workspace has no space.");
  });

  test("the page says who, where and until when, and who can open the file", () => {
    const page = show(opened());
    for (const words of [
      "Codex",
      "#Partners",
      "Others in this chat can open the file.",
      "Nech does not check these names.",
      "Choose a file",
      "Send the file",
    ])
      expect(page).toContain(words);
    expect(page).not.toContain("offer.pdf");
  });

  test("an AI or a guest with the name of a person does not look like the person", () => {
    const line = (senderKind: string) =>
      show({
        ...opened(),
        address: (() => {
          const parsed = parseUploadAddress({
            ...BODY,
            senderName: "Ada",
            senderKind,
          });
          if (parsed === null) throw new Error("expected an address");
          return parsed;
        })(),
      }).replace(/<[^>]*>/g, "");
    expect(line("person")).toContain(
      "The file goes from Ada to #Partners in Northwind.",
    );
    expect(line("ai")).toContain("from the AI Ada to");
    expect(line("guest")).toContain("from the guest Ada to");
    expect(parseUploadAddress({ ...BODY, senderKind: "robot" })).toBeNull();
  });

  test("after a failure the chosen file is still there, and the person sends it with one press", () => {
    const page = show({
      ...opened(),
      problem: "The connection broke. Send the file again.",
      file: FILE,
    });
    expect(page).toContain("offer.pdf");
    const [button] = /<button[^>]*type="submit"[^>]*>/.exec(page) ?? [];
    expect(button).toBeDefined();
    expect(button).not.toMatch(/\sdisabled(?:=|>|\s)/);
  });

  test("a name that Nech refuses gets a name that it takes, and the page showed the same name", () => {
    expect(sentFilename("offer\u200e.pdf")).toBe("offer.pdf");
    expect(sentFilename("a\\b/c.pdf")).toBe("a-b-c.pdf");
    expect(sentFilename("\u200e")).toBe("file");
  });

  test("each end state gives the next step", () => {
    const stored = (
      state: "checking" | "ready" | "refused" | "removed",
      isSentHere = true,
    ) =>
      show({
        kind: "stored",
        address: { ...address(), state },
        isStillWatched: true,
        isSentHere,
      });
    expect(show({ kind: "no_link" })).toContain("Copy the full link");
    expect(show({ kind: "ended", wasSent: false })).toContain(
      "Ask your AI for a new one",
    );
    expect(show({ kind: "ended", wasSent: true })).toContain(
      "Your file may be in the chat already",
    );
    expect(stored("checking")).toContain("Nech has your file");
    expect(stored("ready")).toContain("Tell your AI that you sent it");
    for (const state of ["checking", "ready"] as const) {
      const words = stored(state, false).replace(/<[^>]*>/g, "");
      expect(words).toContain(
        "offer.pdf came through this link to #Partners. If you did not send it, tell your AI.",
      );
      expect(words).not.toContain("your file");
      expect(words).not.toContain("you sent it");
    }
    expect(stored("refused")).toContain("Ask your AI for a new link");
    expect(stored("removed")).toContain("Somebody took this file back");
    expect(show({ kind: "sent_before" })).toContain(
      "Ask your AI if it is there",
    );
  });
});

test("[control:upload-address-list] the list of files names a file that nobody uses in the chats of the reader, and an older API says nothing", () => {
  const item = (isInUse?: boolean) =>
    parseArtefactListItem({
      id: "10000000-0000-4000-8000-000000000001",
      conversationId: "20000000-0000-4000-8000-000000000001",
      requestId: null,
      sourceMessageId: null,
      createdByParticipantId: "30000000-0000-4000-8000-000000000001",
      title: "Offer",
      description: null,
      latestVersionNumber: 1,
      revokedAt: null,
      revokedByParticipantId: null,
      revokeReason: null,
      isRestricted: false,
      createdAt: "2026-12-25T14:00:00.000Z",
      updatedAt: "2026-12-25T14:00:00.000Z",
      latestVersion: null,
      ...(isInUse === undefined ? {} : { isInUse }),
    });
  expect(item(false)?.isInUse).toBe(false);
  expect(item(true)?.isInUse).toBe(true);
  expect(item()).not.toHaveProperty("isInUse");
});

test("[control:upload-address-list-words] the list and the page of a file show the two words only when they are true", () => {
  const file = (more: object) => {
    const parsed = parseArtefactListItem({
      id: "10000000-0000-4000-8000-000000000001",
      conversationId: "20000000-0000-4000-8000-000000000001",
      requestId: null,
      sourceMessageId: null,
      createdByParticipantId: "30000000-0000-4000-8000-000000000001",
      title: "Offer",
      description: null,
      latestVersionNumber: 1,
      revokedAt: null,
      revokedByParticipantId: null,
      revokeReason: null,
      isRestricted: false,
      createdAt: "2026-12-25T14:00:00.000Z",
      updatedAt: "2026-12-25T14:00:00.000Z",
      latestVersion: {
        id: "40000000-0000-4000-8000-000000000001",
        artefactId: "10000000-0000-4000-8000-000000000001",
        versionNumber: 1,
        uploadedByParticipantId: "30000000-0000-4000-8000-000000000001",
        filename: "offer.pdf",
        declaredMimeType: "application/pdf",
        detectedMimeType: "application/pdf",
        sizeBytes: 1_000,
        sha256: "a".repeat(64),
        scanStatus: "clean",
        scanVerdict: null,
        scanEngine: null,
        scannedAt: "2026-12-25T14:00:00.000Z",
        revokedAt: null,
        revokedByParticipantId: null,
        revokeReason: null,
        createdAt: "2026-12-25T14:00:00.000Z",
        updatedAt: "2026-12-25T14:00:00.000Z",
      },
      ...more,
    });
    if (parsed === undefined) throw new Error("expected a file");
    return parsed;
  };
  const list = (item: ReturnType<typeof file>) =>
    renderPage(
      <ArtefactsListCard
        conversations={[]}
        artefacts={[item]}
        selectedId={null}
        filter={{ conversationId: "all", includeRevoked: false }}
        loadingList={false}
        loadingMore={false}
        hasMore={false}
        listError={null}
        onApplyFilter={() => undefined}
        onRefresh={() => undefined}
        onSelect={() => undefined}
        onLoadMore={() => undefined}
      />,
    );
  expect(list(file({ isInUse: false }))).toContain("not used in your chats");
  for (const more of [{}, { isInUse: true }])
    expect(list(file(more))).not.toContain("not used in your chats");

  const detail = (artefact: ReturnType<typeof file>) =>
    renderPage(
      <ArtefactDetailCard
        workspaceSlug="northwind"
        viewerParticipantId={artefact.createdByParticipantId}
        canManageWorkspace={false}
        activeDetail={{
          artefact,
          versions: [],
          content: null,
          contentEncoding: null,
          contentTruncated: false,
          contentVersionNumber: null,
          previewUnavailableReason: null,
        }}
        loadingDetail={false}
        actionError={null}
        actionNotice={null}
        busyAction={false}
        revokeReason=""
        onRevokeReasonChange={() => undefined}
        onRevoke={() => undefined}
      />,
    ).replace(/<[^>]*>/g, "");
  for (const [kind, words] of [
    ["ai", "the AI Codex"],
    ["guest", "the guest Codex"],
    ["person", "Codex"],
    [null, "Codex"],
  ] as const)
    expect(
      detail(file({ uploadAddressOwner: { name: "Cod\u202eex", kind } })),
    ).toContain(`This file came through an upload link of ${words}.`);
  expect(detail(file({}))).not.toContain("upload link");
});
