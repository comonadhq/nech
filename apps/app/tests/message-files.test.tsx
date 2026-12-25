import { describe, expect, test } from "bun:test";
import type { ArtefactRefBlockDto } from "@nech/contracts";
import { MessageCardBody } from "../src/components/feed/message-block-renderer";
import { MessageFiles } from "../src/components/files/message-files";
import { PictureGallery } from "../src/components/files/picture-gallery";
import { DEFAULT_CLIENT_TIME_CONTEXT } from "../src/lib/message-feed-model";
import type { FileSurface } from "../src/lib/shared-files";
import type { WebConversationMessage } from "../src/lib/workspace-shell-model";
import { renderPage } from "./render-page";

const MEMBER: FileSurface = { kind: "workspace", workspaceSlug: "northwind" };
const GUEST: FileSurface = { kind: "guest", contactId: "contact-1" };
const FILE: ArtefactRefBlockDto = {
  type: "artefact_ref",
  artefactId: "20000000-0000-4000-8000-000000000001",
  versionId: "30000000-0000-4000-8000-000000000001",
  versionNumber: 1,
  filename: "window.jpg",
  detectedMimeType: "image/jpeg",
  sizeBytes: 2_100_000,
  sha256: "a".repeat(64),
  state: "ready",
};
const WIDE = { width: 1536, height: 1024 };
const PICTURE: ArtefactRefBlockDto = { ...FILE, picture: WIDE };

function show(
  files: readonly ArtefactRefBlockDto[],
  surface: FileSurface = MEMBER,
): string {
  return renderPage(
    <PictureGallery
      messages={[]}
      hasMoreMessages={false}
      surface={surface}
      timeContext={DEFAULT_CLIENT_TIME_CONTEXT}
    >
      <MessageFiles
        messageId="message-1"
        files={files.map((block, index) => ({ block, index }))}
        surface={surface}
      />
    </PictureGallery>,
  );
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("[control:files-message-picture] a picture inside its message", () => {
  test("the box has the size of the picture before the picture arrives", () => {
    const html = show([PICTURE]);
    expect(html).toContain(
      "width:min(100%, 600px);aspect-ratio:600 / 400;max-height:max(3rem, 400px)",
    );
    const image = /<img[^>]*>/.exec(html)?.[0] ?? "";
    for (const attribute of [
      'width="1536"',
      'height="1024"',
      'alt="window.jpg"',
      'loading="lazy"',
      'decoding="async"',
      `src="/api/workspaces/northwind/artefacts/${FILE.artefactId}/picture?version=1&amp;size=chat"`,
    ])
      expect(image).toContain(attribute);
    expect(html).toContain('aria-label="Open window.jpg"');
    expect(html).toContain(`data-artefact-id="${FILE.artefactId}"`);
    expect(html).toContain('data-testid="artefact-card"');
  });

  test("a picture in the virus check has the same box and asks for no bytes", () => {
    const html = show([{ ...PICTURE, state: "checking" }]);
    expect(html).toContain("width:min(100%, 600px)");
    expect(html).toContain("aspect-ratio:600 / 400");
    expect(visibleText(html)).toBe("Shows here after the virus check");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("/api/");
  });

  test("two pictures get smaller boxes, and a document beside one picture does not change it", () => {
    expect(show([PICTURE, PICTURE])).toContain(
      "width:min(50% - 4px, 336px);aspect-ratio:336 / 224",
    );
    expect(
      show([PICTURE, { ...FILE, detectedMimeType: "application/pdf" }]),
    ).toContain("600px");
  });

  test("the check and the picture have the same box for a wide strip, a tall strip and an icon", () => {
    for (const picture of [
      { width: 1920, height: 200 },
      { width: 1000, height: 10_000 },
      { width: 16, height: 16 },
    ]) {
      const [checked, ready] = (["checking", "ready"] as const).map((state) => {
        const html = show([{ ...PICTURE, picture, state }]);
        return {
          ratio: /aspect-ratio:([^;"]+)/.exec(html)?.[1],
          height: /max-height:([^;"]+)/.exec(html)?.[1],
        };
      });
      expect(checked).toEqual(ready);
      expect(ready?.ratio).toBeDefined();
    }
  });

  test("a guest gets each address of the guest door", () => {
    const html = show([PICTURE, FILE], GUEST);
    const addresses = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(
      ([, address]) => address,
    );
    expect(addresses).toEqual([
      `/api/guest/artefacts/${FILE.artefactId}/picture?version=1&amp;size=chat&amp;contactId=contact-1`,
      `/api/guest/artefacts/${FILE.artefactId}/download?version=1&amp;contactId=contact-1`,
    ]);
  });
});

describe("[control:files-message-card] each other file inside its message", () => {
  test("a document says its name, its kind and its size, and one press downloads it", () => {
    const html = show([
      {
        ...FILE,
        filename: "stand-lisbon.pdf",
        detectedMimeType: "application/pdf",
      },
    ]);
    expect(visibleText(html)).toBe(
      "stand-lisbon.pdf PDF, 2.1 MB, press to download Inspect stand-lisbon.pdf",
    );
    expect(html).toContain(
      `href="/api/workspaces/northwind/artefacts/${FILE.artefactId}/download?version=1"`,
    );
    expect(html).toContain(
      `href="/w/northwind/artefacts?artefactId=${FILE.artefactId}"`,
    );
    expect(html).toContain('data-testid="artefact-badge"');
  });

  test("a file says its version only when it has more than one", () => {
    expect(visibleText(show([FILE]))).not.toContain("version");
    expect(visibleText(show([{ ...FILE, versionNumber: 3 }]))).toContain(
      "Picture, 2.1 MB, version 3, press to download",
    );
  });

  test("a refused file says why, and nobody can download it", () => {
    const sentences = {
      wrong_type:
        "The content did not match the type of the file, so Nech deleted it",
      program:
        "This file is a program for Windows, macOS or Linux, so Nech deleted it",
      virus: "Nech found a virus and deleted the file",
      check_failed:
        "Nech could not check this file for viruses, so nobody can open it",
      revoked: "Somebody took this file back, so nobody can open it",
    } as const;
    for (const state of [
      "wrong_type",
      "program",
      "virus",
      "check_failed",
      "revoked",
    ] as const) {
      const html = show([{ ...PICTURE, state }]);
      expect(visibleText(html)).toBe(
        `window.jpg ${sentences[state]} Inspect window.jpg`,
      );
      expect(html).not.toContain("/api/");
    }
  });

  test("a file that the reader may not open says so and offers nothing", () => {
    const { state: _, ...stored } = PICTURE;
    const html = show([stored]);
    expect(visibleText(html)).toBe("window.jpg You cannot open this file");
    expect(html).not.toContain("href");
    expect(html).not.toContain("<img");
  });

  test("a name cannot hide its ending with marks that turn the direction", () => {
    const html = show([{ ...FILE, filename: "invoice\u202egpj.exe" }]);
    expect(visibleText(html)).toContain("invoicegpj.exe");
    expect(visibleText(html)).not.toContain("\u202e");
  });

  test("a document in the virus check cannot open yet", () => {
    const html = show([{ ...FILE, state: "checking" }], GUEST);
    expect(visibleText(html)).toBe("window.jpg Opens after the virus check");
    expect(html).not.toContain("href");
  });

  test("no file on the screen has the word artefact or a type of the machine", () => {
    for (const state of [undefined, "ready", "checking", "revoked"] as const) {
      const { state: _, ...stored } = FILE;
      const text = visibleText(
        show([state === undefined ? stored : { ...stored, state }]),
      );
      expect(text).not.toMatch(/artefact|image\/|application\/|MiB/i);
    }
  });
});

test("[control:files-message-row] files that follow each other stand in one row below the text", () => {
  const message: WebConversationMessage = {
    status: "live",
    id: "60000000-0000-4000-8000-000000000001",
    conversationId: "50000000-0000-4000-8000-000000000001",
    senderParticipantId: "10000000-0000-4000-8000-000000000001",
    senderDisplayName: "Lena Fox",
    senderHandle: "lena",
    sequence: "1",
    postedAt: "2026-12-25T08:20:00.000Z",
    threadRootMessageId: null,
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    kind: "message",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    correlationId: null,
    causationId: null,
    latestReply: null,
    mentions: [],
    blocks: [
      { type: "text", text: "Two of them" },
      PICTURE,
      { ...PICTURE, filename: "table.jpg" },
      { type: "text", text: "And one more" },
      { ...PICTURE, filename: "evening.jpg" },
    ],
  };
  const html = renderPage(
    <PictureGallery
      messages={[message]}
      hasMoreMessages={false}
      surface={MEMBER}
      timeContext={DEFAULT_CLIENT_TIME_CONTEXT}
    >
      <MessageCardBody
        workspaceSlug="northwind"
        viewerParticipantId="10000000-0000-4000-8000-000000000001"
        message={message}
        inThreadView={false}
        isRedacted={false}
      />
    </PictureGallery>,
  );
  const rows = html
    .split('class="mt-1.5 flex flex-wrap')
    .slice(1)
    .map((row) => [...row.matchAll(/alt="([^"]+)"/g)].map(([, name]) => name));
  expect(rows).toEqual([["window.jpg", "table.jpg"], ["evening.jpg"]]);
  expect(html.indexOf("Two of them")).toBeLessThan(html.indexOf("table.jpg"));
});
