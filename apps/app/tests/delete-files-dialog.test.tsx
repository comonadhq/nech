import { describe, expect, test } from "bun:test";
import type { WorkspaceShellResponseDto } from "@nech/contracts";
import { AlertDialog, AlertDialogContent } from "@nech/ui";
import {
  DeleteFilesQuestion,
  type DeleteFilesQuestionProps,
} from "../src/components/feed/delete-files-dialog";
import type { FileToDelete } from "../src/lib/message-deletion";
import { parseListMessagesResponse } from "../src/lib/m5-client-model";
import { renderPage } from "./render-page";

const MAYA = "10000000-0000-4000-8000-000000000001";
const DANA = "10000000-0000-4000-8000-000000000002";
const OFFER = "20000000-0000-4000-8000-000000000001";
const PLAN = "20000000-0000-4000-8000-000000000002";

const viewer = {
  participantId: MAYA,
  displayName: "Maya Ortiz",
  handle: "maya",
  kind: "human",
  role: "member",
  canCreateChannel: true,
  canCreateDm: true,
  canManageWorkspace: false,
  canSend: true,
  capabilities: [],
  description: null,
  knowledgeDomains: [],
  profileRevision: 1,
} as const satisfies WorkspaceShellResponseDto["viewer"];

function messageOf(senderParticipantId: string, senderDisplayName: string) {
  const message = parseListMessagesResponse({
    messages: [
      {
        status: "live",
        id: "60000000-0000-4000-8000-000000000001",
        conversationId: "50000000-0000-4000-8000-000000000001",
        senderParticipantId,
        senderDisplayName,
        senderHandle: null,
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
        blocks: [{ type: "text", text: "The offer for the roof" }],
      },
    ],
    hasMore: false,
    nextBeforeSequence: null,
  })?.messages[0];
  if (message === undefined) throw new Error("the page refused the message");
  return message;
}

const goes: FileToDelete = {
  artefactId: OFFER,
  filename: "offer.pdf",
  staysBecause: null,
  uploadedByParticipantId: null,
};
const usedByTask: FileToDelete = {
  ...goes,
  artefactId: PLAN,
  filename: "plan.pdf",
  staysBecause: "task",
};
const ofDana: FileToDelete = {
  ...goes,
  staysBecause: "other_person",
  uploadedByParticipantId: DANA,
};

function draw(change: Partial<DeleteFilesQuestionProps>): string {
  return renderPage(
    <AlertDialog open>
      <AlertDialogContent>
        <DeleteFilesQuestion
          workspaceSlug="northwind"
          view={{ viewer, participants: [] }}
          message={messageOf(MAYA, "Maya Ortiz")}
          fileCount={2}
          step={{ kind: "answered", files: [goes, usedByTask] }}
          running={null}
          error={null}
          isReady
          onPress={() => {}}
          onLookAgain={() => {}}
          onCancel={() => {}}
          {...change}
        />
      </AlertDialogContent>
    </AlertDialog>,
  );
}

const textsOf = (html: string, tag: string) =>
  [...html.matchAll(new RegExp(`<${tag}[ >].*?</${tag}>`, "g"))].map(([part]) =>
    part
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );

const buttonsOf = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(
    ([, attributes = "", label = ""]) =>
      attributes.includes('aria-disabled="true"') ? `(${label})` : label,
  );

describe("[control:message-deletion-dialog] the question about the files of a message", () => {
  test("it says what happens to each file, and the first button takes the file too", () => {
    const html = draw({});
    expect(textsOf(html, "li")).toEqual([
      "offer.pdf goes away too, for everybody.",
      "plan.pdf stays, because a task uses it.",
    ]);
    expect(buttonsOf(html)).toEqual([
      "Delete the file too",
      "Keep the file",
      "Cancel",
    ]);
  });

  test("while Nech looks, it holds a row for each file, and no button deletes files", () => {
    const html = draw({ step: { kind: "looking" }, fileCount: 3 });
    expect(html).toContain('aria-busy="true"');
    expect(textsOf(html, "p")).toContain(
      "Nech looks up what happens to the files.",
    );
    expect(html.match(/min-h-12/g)).toHaveLength(3);
    expect(buttonsOf(html)).toEqual([
      "(Delete the files too)",
      "Keep the files",
      "Cancel",
    ]);
  });

  test("when the look fails, the person can try again or delete only the message", () => {
    const html = draw({ step: { kind: "lookup_failed" } });
    expect(textsOf(html, "span")).toContain(
      "Nech could not look up the files.",
    );
    expect(buttonsOf(html)).toEqual([
      "Try again",
      "Delete the message and keep the files",
      "Cancel",
    ]);
  });

  test("while the deletion runs, no button works", () => {
    expect(buttonsOf(draw({ running: "message_only" }))).toEqual([
      "(Delete the file too)",
      "(Deleting...)",
      "(Cancel)",
    ]);
  });

  test("[control:message-deletion-first-moment] in the first moment, no deleting button works, a screen reader hears why, and Cancel works", () => {
    const html = draw({ isReady: false });
    expect(buttonsOf(html)).toEqual([
      "(Delete the file too)",
      "(Keep the file)",
      "Cancel",
    ]);
    const reasonOf = (page: string) => {
      const [, id, words] =
        page.match(
          /<p id="([^"]*)"[^>]*data-testid="deletion-readiness"[^>]*>(.*?)<\/p>/,
        ) ?? [];
      return {
        words: words?.replace(/<[^>]*>/g, ""),
        buttons: page.split(`aria-describedby="${id}"`).length - 1,
      };
    };
    expect(reasonOf(html)).toEqual({
      words: "The buttons work in a moment.",
      buttons: 2,
    });
    expect(reasonOf(draw({}))).toEqual({
      words: "The buttons work now.",
      buttons: 2,
    });
    const end = draw({
      isReady: false,
      step: {
        kind: "some_stayed",
        files: [{ artefactId: OFFER, filename: "offer.pdf", result: "task" }],
      },
    });
    expect(buttonsOf(end)).toEqual(["Close"]);
  });

  test("a refused deletion shows the reason and keeps the buttons", () => {
    const html = draw({ error: "You cannot delete this message." });
    expect(html).toContain("You cannot delete this message.");
    expect(buttonsOf(html)).toEqual([
      "Delete the file too",
      "Keep the file",
      "Cancel",
    ]);
  });

  test("after the deletion, only the file that stayed shows, with one button", () => {
    const html = draw({
      step: {
        kind: "some_stayed",
        files: [
          { artefactId: OFFER, filename: "offer.pdf", result: "message" },
        ],
      },
      error: "an earlier error",
    });
    expect(textsOf(html, "li")).toEqual([
      "offer.pdf stays, because a different message has it too.",
    ]);
    expect(html).not.toContain("an earlier error");
    expect(buttonsOf(html)).toEqual(["Close"]);
  });
});

describe("[control:message-deletion-dialog-moderator] the message of a different person", () => {
  const step = { kind: "answered", files: [ofDana, usedByTask] } as const;
  const message = messageOf(DANA, "Dana Reed");

  test("an owner or an admin gets the way to the file in the Library", () => {
    const html = draw({
      step,
      message,
      view: {
        viewer: { ...viewer, canManageWorkspace: true },
        participants: [],
      },
    });
    expect(textsOf(html, "li")).toEqual([
      "offer.pdf stays, because Dana Reed uploaded it. Take it back in the Library offer.pdf",
      "plan.pdf stays, because a task uses it.",
    ]);
    expect(html).toContain(`href="/w/northwind/artefacts?artefactId=${OFFER}"`);
    expect(html).not.toContain(PLAN);
    expect(buttonsOf(html)).toEqual(["Delete the message", "Cancel"]);
  });

  test("[control:message-deletion-library-words] a channel owner reads who has this action in the Library, and gets no link", () => {
    const html = draw({ step, message });
    expect(textsOf(html, "p")).toContain(
      "A workspace owner or an admin can take it back in the Library.",
    );
    expect(html).not.toContain("href=");
  });
});
