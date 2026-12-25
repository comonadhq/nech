import { describe, expect, test } from "bun:test";
import type { ArtefactRefBlockDto } from "@nech/contracts";
import { fileKindOf } from "../src/lib/file-kinds";
import { fileSizeWords } from "../src/lib/file-words";
import type { ClientTimeContext } from "../src/lib/message-feed-model";
import { groupMessageBlockRuns } from "../src/lib/rich-message";
import {
  fileAddressesOf,
  fileViewOf,
  listSentPictures,
  pictureBox,
  sentAtWords,
  stepOfKey,
  stepOfSwipe,
} from "../src/lib/shared-files";
import {
  parseListThreadMessagesResponse,
  type WebConversationMessage,
  type WebStoredBlock,
} from "../src/lib/workspace-shell-model";

const FILE: ArtefactRefBlockDto = {
  type: "artefact_ref",
  artefactId: "20000000-0000-4000-8000-000000000001",
  versionId: "30000000-0000-4000-8000-000000000001",
  versionNumber: 2,
  filename: "invoice-hale.jpg",
  detectedMimeType: "image/jpeg",
  sizeBytes: 126_933,
  sha256: "a".repeat(64),
};
const SHAPE = { width: 1200, height: 1600 };
const PICTURE: ArtefactRefBlockDto = {
  ...FILE,
  state: "ready",
  picture: SHAPE,
};

function rawMessage(id: string, blocks: readonly unknown[]) {
  return {
    id,
    conversationId: "50000000-0000-4000-8000-000000000001",
    senderParticipantId: "10000000-0000-4000-8000-000000000001",
    senderDisplayName: "Copilot",
    senderHandle: "copilot",
    senderKind: "agent",
    senderPrimaryProvider: null,
    senderOwnerDisplayName: "Priya Shah",
    sequence: "1",
    postedAt: "2026-12-25T08:13:00.000Z",
    threadRootMessageId: null,
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    status: "live",
    kind: "message",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    approvalId: null,
    correlationId: null,
    causationId: null,
    latestReply: null,
    mentions: [],
    blocks,
  };
}

function readMessage(
  id: string,
  blocks: readonly unknown[],
): WebConversationMessage {
  const parsed = parseListThreadMessagesResponse({
    root: rawMessage(id, blocks),
    replies: [],
    hasMore: false,
    nextAfterSequence: null,
  });
  if (parsed === undefined) throw new Error("the message did not parse");
  return parsed.root;
}

describe("[control:files-state-wire] the state and the shape of a file in a message", () => {
  test("both fields arrive in the page", () => {
    expect(readMessage("m1", [PICTURE]).blocks).toEqual([PICTURE]);
  });

  test("a file from an older server has neither field", () => {
    expect(readMessage("m1", [FILE]).blocks).toEqual([FILE]);
  });

  test("a wrong value drops only its field", () => {
    for (const state of ["clean", "toString", "", 1, null]) {
      expect(readMessage("m1", [{ ...PICTURE, state }]).blocks).toEqual([
        { ...FILE, picture: SHAPE },
      ]);
    }
    for (const picture of [
      { width: 0, height: 10 },
      { width: 10, height: -1 },
      { width: 10.5, height: 10 },
      { width: "10", height: 10 },
      { width: 10 },
      [10, 10],
      null,
    ]) {
      expect(readMessage("m1", [{ ...PICTURE, picture }]).blocks).toEqual([
        { ...FILE, state: "ready" },
      ]);
    }
  });
});

describe("[control:files-view] what a message shows for a file", () => {
  test("only a checked file with a shape shows as a picture", () => {
    expect(fileViewOf({ state: "ready", picture: SHAPE })).toEqual({
      kind: "picture",
      shape: SHAPE,
    });
    expect(fileViewOf({ state: "checking", picture: SHAPE })).toEqual({
      kind: "picture_in_check",
      shape: SHAPE,
    });
  });

  test("a refused picture and each other file show as a card", () => {
    for (const state of [
      "wrong_type",
      "program",
      "virus",
      "check_failed",
      "revoked",
    ] as const) {
      expect(fileViewOf({ state, picture: SHAPE })).toEqual({
        kind: "card",
        state,
      });
    }
    expect(fileViewOf({ picture: SHAPE })).toEqual({
      kind: "card",
      state: "closed",
    });
    expect(fileViewOf({ state: "checking" })).toEqual({
      kind: "card",
      state: "checking",
    });
  });

  test("a picture keeps its shape inside 640 by 400, and a small one keeps its size", () => {
    expect(pictureBox({ width: 1536, height: 1024 }, 1)).toEqual({
      width: 600,
      height: 400,
      sharesItsRow: false,
    });
    expect(pictureBox({ width: 1200, height: 1600 }, 1)).toEqual({
      width: 300,
      height: 400,
      sharesItsRow: false,
    });
    expect(pictureBox({ width: 3000, height: 500 }, 1)).toEqual({
      width: 640,
      height: 107,
      sharesItsRow: false,
    });
    expect(pictureBox({ width: 120, height: 80 }, 1)).toEqual({
      width: 120,
      height: 80,
      sharesItsRow: false,
    });
    expect(pictureBox({ width: 5000, height: 1 }, 1)).toEqual({
      width: 640,
      height: 1,
      sharesItsRow: false,
    });
  });

  test("two pictures fit side by side into the column of the chat", () => {
    expect(pictureBox({ width: 1536, height: 1024 }, 2)).toEqual({
      width: 336,
      height: 224,
      sharesItsRow: true,
    });
    expect(pictureBox({ width: 1200, height: 1600 }, 3)).toEqual({
      width: 180,
      height: 240,
      sharesItsRow: true,
    });
    expect(2 * 336 + 8).toBe(680);
  });

  test("files that follow each other make one run, and a text divides them", () => {
    const text = { type: "text", text: "Two of them" } as const;
    const blocks: readonly WebStoredBlock[] = [
      text,
      PICTURE,
      FILE,
      text,
      PICTURE,
    ];
    const runs = groupMessageBlockRuns(blocks);
    expect(runs.map(({ kind }) => kind)).toEqual([
      "text_run",
      "file_run",
      "text_run",
      "file_run",
    ]);
    expect(
      runs.flatMap((run) =>
        run.kind === "file_run" ? [run.files.map(({ index }) => index)] : [],
      ),
    ).toEqual([[1, 2], [4]]);
  });
});

describe("[control:files-addresses] where the bytes of a file come from", () => {
  test("a member and a guest have their own addresses, and only a member has the page", () => {
    const root = `/api/workspaces/north%20wind/artefacts/${FILE.artefactId}`;
    expect(
      fileAddressesOf(FILE, { kind: "workspace", workspaceSlug: "north wind" }),
    ).toEqual({
      chatPicture: `${root}/picture?version=2&size=chat`,
      fullPicture: `${root}/picture?version=2&size=full`,
      download: `${root}/download?version=2`,
      page: `/w/north%20wind/artefacts?artefactId=${FILE.artefactId}`,
    });
    const guest = `/api/guest/artefacts/${FILE.artefactId}`;
    expect(fileAddressesOf(FILE, { kind: "guest", contactId: "c1" })).toEqual({
      chatPicture: `${guest}/picture?version=2&size=chat&contactId=c1`,
      fullPicture: `${guest}/picture?version=2&size=full&contactId=c1`,
      download: `${guest}/download?version=2&contactId=c1`,
      page: null,
    });
  });
});

describe("[control:files-gallery] the pictures of a chat, one after the other", () => {
  test("the list has each picture that the chat shows, in its order", () => {
    const messages = [
      readMessage("m1", [{ type: "text", text: "Here" }, PICTURE, FILE]),
      readMessage("m2", [{ ...PICTURE, state: "checking" }]),
      readMessage("m3", [{ ...PICTURE, state: "virus" }]),
      readMessage("m4", [
        PICTURE,
        { type: "redacted", reason: "correlated_redaction" },
      ]),
      readMessage("m5", [PICTURE, PICTURE]),
    ];
    expect(
      listSentPictures(messages, "workspace").map(({ key }) => key),
    ).toEqual(["m1:1", "m5:0", "m5:1"]);
  });

  test("a member reads the person of the AI, and a guest reads what the guest page shows", () => {
    const messages = [readMessage("m1", [PICTURE])];
    expect(listSentPictures(messages, "workspace")[0]?.sender).toBe(
      "Copilot, Priya Shah",
    );
    expect(listSentPictures(messages, "guest")[0]?.sender).toBe("Copilot");
  });

  test("the time has its day", () => {
    const time: ClientTimeContext = {
      timeZone: "Europe/London",
      isLocal: true,
      nowIso: "2026-12-25T12:00:00.000Z",
    };
    expect(sentAtWords("2026-12-25T08:24:00.000Z", time)).toBe("today 08:24");
    expect(sentAtWords("2026-12-24T16:40:00.000Z", time)).toBe(
      "yesterday 16:40",
    );
    expect(sentAtWords("2026-12-20T16:40:00.000Z", time)).toBe(
      "20 Dec 2026, 16:40",
    );
    expect(
      sentAtWords("2026-12-25T08:24:00.000Z", {
        timeZone: "UTC",
        isLocal: false,
        nowIso: null,
      }),
    ).toBe("25 Dec 2026, 08:24 UTC");
  });

  test("the arrow keys move, and the shortcuts of the browser stay free", () => {
    const press = { altKey: false, ctrlKey: false, metaKey: false };
    expect(stepOfKey({ ...press, key: "ArrowLeft" })).toBe(-1);
    expect(stepOfKey({ ...press, key: "ArrowRight" })).toBe(1);
    expect(stepOfKey({ ...press, key: "Enter" })).toBe(0);
    for (const held of ["altKey", "ctrlKey", "metaKey"]) {
      expect(stepOfKey({ ...press, [held]: true, key: "ArrowLeft" })).toBe(0);
    }
  });

  test("a swipe to the left shows the next picture, and a scroll shows none", () => {
    expect(stepOfSwipe({ x: -48, y: 10 })).toBe(1);
    expect(stepOfSwipe({ x: 90, y: -20 })).toBe(-1);
    expect(stepOfSwipe({ x: -47, y: 0 })).toBe(0);
    expect(stepOfSwipe({ x: 60, y: 30 })).toBe(0);
    expect(stepOfSwipe({ x: 0, y: 0 })).toBe(0);
  });
});

describe("[control:files-plain-kind] the kind and the size of a file in plain words", () => {
  const kind = (filename: string, detectedMimeType: string) =>
    fileKindOf({ filename, detectedMimeType });

  test("the content decides, and the name helps only when the content is general", () => {
    expect(kind("stand.pdf", "application/pdf").words).toBe("PDF");
    expect(kind("offer.pdf", "image/png").words).toBe("Picture");
    expect(kind("prices.XLSX", "application/zip")).toEqual({
      sign: "table",
      words: "Spreadsheet",
    });
    expect(kind("plan.docx", "application/zip").words).toBe("Document");
    expect(kind("fair.pptx", "application/zip").words).toBe("Slides");
    expect(kind("photos.zip", "application/zip").words).toBe("ZIP file");
    expect(kind("prices.csv", "text/plain").words).toBe("Spreadsheet");
    expect(kind("notes.txt", "text/plain").words).toBe("Text");
    expect(kind("workshop.mov", "video/quicktime").words).toBe("Film");
    expect(kind("call.m4a", "audio/mp4").words).toBe("Sound");
    expect(kind("backup", "application/octet-stream").words).toBe("File");
  });

  test("no kind shows a type of the machine", () => {
    for (const type of ["application/json", "application/x-unknown", ""]) {
      expect(kind("data", type).words).toBe("File");
    }
  });

  test("a size has one unit", () => {
    expect(fileSizeWords(1)).toBe("1 byte");
    expect(fileSizeWords(640)).toBe("640 bytes");
    expect(fileSizeWords(1_000)).toBe("1 KB");
    expect(fileSizeWords(126_933)).toBe("127 KB");
    expect(fileSizeWords(999_600)).toBe("1 MB");
    expect(fileSizeWords(1_200_000)).toBe("1.2 MB");
  });
});
