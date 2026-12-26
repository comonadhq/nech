import { describe, expect, test } from "bun:test";
import type {
  DeleteMessageResponseDto,
  PreviewMessageDeletionResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  askAboutDeletion,
  describeDeletedFile,
  describeFileToDelete,
  endOfDeletion,
  parseMessageDeletionPreview,
  whoTakesFilesBack,
  type DeletionStep,
  type FileToDelete,
} from "../src/lib/message-deletion";
import { parseDeleteMessageResponse } from "../src/lib/workspace-shell-model";

const MAYA = "10000000-0000-4000-8000-000000000001";
const DANA = "10000000-0000-4000-8000-000000000002";
const CLAUDE = "10000000-0000-4000-8000-000000000003";
const CODEX = "10000000-0000-4000-8000-000000000004";
const OFFER = "20000000-0000-4000-8000-000000000001";
const PLAN = "20000000-0000-4000-8000-000000000002";

const DIRECTORY = {
  capabilities: [],
  description: null,
  guest: null,
  lastMessageAt: null,
  openRequestCount: null,
  providers: [],
};

function person(
  participantId: string,
  displayName: string,
): WorkspaceShellParticipantDto {
  return {
    participantId,
    displayName,
    handle: displayName.toLowerCase(),
    kind: "human",
    role: "member",
  };
}

function aiOf(
  participantId: string,
  displayName: string,
  ownerParticipantId: string,
  ownerDisplayName: string,
): WorkspaceShellParticipantDto {
  return {
    ...person(participantId, displayName),
    kind: "agent",
    directory: { ...DIRECTORY, ownerParticipantId, ownerDisplayName },
  };
}

const PAGE = {
  viewerParticipantId: MAYA,
  participants: [
    person(MAYA, "Maya Ortiz"),
    person(DANA, "Dana Reed"),
    aiOf(CLAUDE, "Claude", MAYA, "Maya Ortiz"),
    aiOf(CODEX, "Codex", DANA, "Dana Reed"),
  ],
  sender: {
    senderParticipantId: MAYA,
    senderDisplayName: "Maya Ortiz",
    senderKind: "human" as const,
  },
};

function file(
  staysBecause: FileToDelete["staysBecause"],
  change: Partial<FileToDelete> = {},
): FileToDelete {
  return {
    artefactId: OFFER,
    filename: "offer.pdf",
    staysBecause,
    uploadedByParticipantId: null,
    ...change,
  };
}

const sentenceOf = (one: FileToDelete, page = PAGE) => {
  const { name, fate } = describeFileToDelete(one, page);
  return `${name} ${fate}`;
};

describe("[control:message-deletion-words] what the dialog says about each file", () => {
  test.each([
    [null, "offer.pdf goes away too, for everybody."],
    [
      "closed",
      "offer.pdf is not here any more, because somebody took it back already.",
    ],
    ["other_person", "offer.pdf stays, because somebody else uploaded it."],
    ["task", "offer.pdf stays, because a task uses it."],
    ["message", "offer.pdf stays, because a different message has it too."],
    ["approval", "offer.pdf stays, because an open approval uses it."],
    ["elsewhere", "offer.pdf stays, because something else in Nech uses it."],
    ["no_right", "offer.pdf stays, because you cannot take files back."],
    ["unknown", "offer.pdf stays."],
  ] as const)("the reason %p reads: %p", (reason, sentence) => {
    expect(sentenceOf(file(reason))).toBe(sentence);
  });

  test("the uploader has the name of a sender, and an own AI has only its name", () => {
    const uploadedBy = (uploadedByParticipantId: string) =>
      sentenceOf(file("other_person", { uploadedByParticipantId }));
    expect([DANA, CODEX, CLAUDE, PLAN].map(uploadedBy)).toEqual([
      "offer.pdf stays, because Dana Reed uploaded it.",
      "offer.pdf stays, because Codex, Dana Reed uploaded it.",
      "offer.pdf stays, because Claude uploaded it.",
      "offer.pdf stays, because somebody else uploaded it.",
    ]);
  });

  test("a sender who is not in the list of people any more keeps the name of the message", () => {
    expect(
      sentenceOf(file("other_person", { uploadedByParticipantId: PLAN }), {
        ...PAGE,
        sender: {
          senderParticipantId: PLAN,
          senderDisplayName: "Omar Haddad",
          senderKind: "human",
        },
      }),
    ).toBe("offer.pdf stays, because Omar Haddad uploaded it.");
  });

  test("a mark that turns the text around does not reach the sentence", () => {
    expect(sentenceOf(file("task", { filename: "of\u202efer.pdf" }))).toBe(
      "offer.pdf stays, because a task uses it.",
    );
  });

  test("after the deletion, a file that stayed has the same reason", () => {
    expect(
      describeDeletedFile({
        artefactId: OFFER,
        filename: "offer.pdf",
        result: "message",
      }),
    ).toEqual({
      name: "offer.pdf",
      fate: "stays, because a different message has it too.",
    });
  });
});

const asked = (
  step: DeletionStep,
  { fileCount = 2, isOwnMessage = true } = {},
) => askAboutDeletion(step, { fileCount, isOwnMessage });

describe("[control:message-deletion-choices] the buttons of the dialog", () => {
  test("one file that can go gives the words for one file", () => {
    expect(
      asked({ kind: "answered", files: [file(null), file("task")] }),
    ).toEqual({
      title: "Delete this message?",
      text: "The message goes away for everybody, also when you keep the file. You cannot undo it.",
      first: { label: "Delete the file too", press: "with_files" },
      second: { label: "Keep the file", press: "message_only" },
    });
  });

  test("two files that can go give the words for many files", () => {
    expect(
      asked({ kind: "answered", files: [file(null), file(null)] }),
    ).toEqual({
      title: "Delete this message?",
      text: "The message goes away for everybody, also when you keep the files. You cannot undo it.",
      first: { label: "Delete the files too", press: "with_files" },
      second: { label: "Keep the files", press: "message_only" },
    });
  });

  test.each([
    ["each file stays", [file("task"), file("unknown")]],
    ["Nech found no file", []],
  ] as const)("when %s, one button deletes the message", (_, files) => {
    expect(asked({ kind: "answered", files })).toEqual({
      title: "Delete this message?",
      text: "The message goes away for everybody. You cannot undo it.",
      first: { label: "Delete the message", press: "message_only" },
      second: null,
    });
  });

  test("before the answer, no first button works, and the person can keep the files", () => {
    expect(asked({ kind: "looking" }, { fileCount: 1 })).toMatchObject({
      first: { label: "Delete the file too", press: null },
      second: { label: "Keep the file", press: "message_only" },
    });
    expect(asked({ kind: "looking" }, { isOwnMessage: false })).toMatchObject({
      first: { label: "Delete the message", press: null },
      second: null,
    });
  });

  test("when Nech could not look up the files, the message can go without them", () => {
    const labelFor = (fileCount: number) =>
      asked({ kind: "lookup_failed" }, { fileCount }).first;
    expect([labelFor(1), labelFor(3)]).toEqual([
      {
        label: "Delete the message and keep the file",
        press: "message_only",
      },
      {
        label: "Delete the message and keep the files",
        press: "message_only",
      },
    ]);
  });
});

const ANSWER = {
  id: "60000000-0000-4000-8000-000000000001",
  conversationId: "50000000-0000-4000-8000-000000000001",
  sequence: "1",
  deletedAt: "2026-12-26T08:20:00.000Z",
  deletedByParticipantId: MAYA,
  alreadyDeleted: false,
} satisfies DeleteMessageResponseDto;

describe("[control:message-deletion-end] what the dialog says after the deletion", () => {
  const offer = { artefactId: OFFER, filename: "offer.pdf" };
  const plan = { artefactId: PLAN, filename: "plan.pdf" };

  test("it closes when each file that the dialog called gone is gone", () => {
    expect(
      endOfDeletion(
        {
          ...ANSWER,
          files: [
            { ...offer, result: "gone" },
            { ...plan, result: "task" },
          ],
        },
        [offer],
      ),
    ).toBeNull();
    expect(
      endOfDeletion({ ...ANSWER, files: [{ ...offer, result: "closed" }] }, [
        offer,
      ]),
    ).toBeNull();
    expect(endOfDeletion(ANSWER, [])).toBeNull();
  });

  test("it names the file that stayed against the words of the dialog", () => {
    const end = endOfDeletion(
      {
        ...ANSWER,
        files: [
          { ...offer, result: "message" },
          { ...plan, result: "task" },
        ],
      },
      [offer],
    );
    expect(end).toEqual({
      kind: "some_stayed",
      files: [{ ...offer, result: "message" }],
    });
    if (end === null) throw new Error("the dialog closed");
    expect(asked(end)).toEqual({
      title: "The message is deleted",
      text: "Something changed while this question was open, so 1 file stays.",
      first: { label: "Close", press: "close" },
      second: null,
    });
  });

  test("it does not guess the files of a message that was deleted before", () => {
    const end = endOfDeletion({ ...ANSWER, alreadyDeleted: true }, [offer]);
    expect(end).toEqual({ kind: "deleted_before" });
    if (end === null) throw new Error("the dialog closed");
    expect(asked(end)).toEqual({
      title: "This message is deleted already",
      text: "Nech does not know what happened to its files. The Library shows each file that stays.",
      first: { label: "Close", press: "close" },
      second: null,
    });
  });

  test("[control:message-deletion-dropped-field] a server that did not take the word about the files keeps them, and the message is deleted", () => {
    const end = endOfDeletion(ANSWER, [offer]);
    expect(end).toEqual({
      kind: "some_stayed",
      files: [{ ...offer, result: "unknown" }],
    });
    if (end?.kind !== "some_stayed") throw new Error("no file stayed");
    expect(asked(end)).toEqual({
      title: "The message is deleted",
      text: "Something changed while this question was open, so 1 file stays.",
      first: { label: "Close", press: "close" },
      second: null,
    });
    expect(end.files.map(describeDeletedFile)).toEqual([
      { name: "offer.pdf", fate: "stays." },
    ]);
  });
});

describe("[control:message-deletion-moderator] who can take back the file of a different person", () => {
  const hers = file("other_person", { uploadedByParticipantId: DANA });

  test("an owner or an admin does it, a channel owner asks, and the own message says nothing", () => {
    const answer = (isOwnMessage: boolean, canManageWorkspace: boolean) =>
      whoTakesFilesBack([hers, file("task")], {
        isOwnMessage,
        canManageWorkspace,
      });
    expect([
      answer(false, true),
      answer(false, false),
      answer(true, true),
      answer(true, false),
    ]).toEqual(["you", "somebody_else", null, null]);
  });

  test("a file that stays for a different reason needs no such words", () => {
    expect(
      whoTakesFilesBack([file("task"), file(null)], {
        isOwnMessage: false,
        canManageWorkspace: true,
      }),
    ).toBeNull();
  });
});

describe("[control:message-deletion-parser] the answers of the API", () => {
  const preview = {
    files: [
      {
        artefactId: OFFER,
        filename: "offer.pdf",
        staysBecause: null,
        uploadedByParticipantId: null,
      },
      {
        artefactId: PLAN,
        filename: "plan.pdf",
        staysBecause: "other_person",
        uploadedByParticipantId: DANA,
      },
    ],
  } satisfies PreviewMessageDeletionResponseDto;

  test("reads the look before the deletion, and a new reason means that the file stays", () => {
    expect(parseMessageDeletionPreview(preview)).toEqual(preview);
    expect(parseMessageDeletionPreview({ files: [] })).toEqual({ files: [] });
    expect(
      parseMessageDeletionPreview({
        files: [{ ...preview.files[0], staysBecause: "legal_hold" }],
      }),
    ).toEqual({ files: [file("unknown")] });
  });

  test.each([
    ["no list", {}],
    ["a file with no name", { files: [{ ...preview.files[0], filename: 4 }] }],
    [
      "a file with no word about its fate",
      { files: [{ artefactId: OFFER, filename: "offer.pdf" }] },
    ],
  ])("refuses a look with %s", (_, raw) => {
    expect(parseMessageDeletionPreview(raw)).toBeUndefined();
  });

  test("reads a deletion with files, without files and with a new reason", () => {
    const withFiles = {
      ...ANSWER,
      files: (
        [
          "gone",
          "kept",
          "closed",
          "other_person",
          "task",
          "message",
          "approval",
          "elsewhere",
          "no_right",
        ] as const
      ).map((result) => ({ artefactId: OFFER, filename: "offer.pdf", result })),
    } satisfies DeleteMessageResponseDto;
    expect(parseDeleteMessageResponse(withFiles)).toEqual(withFiles);
    expect(parseDeleteMessageResponse(ANSWER)).toEqual(ANSWER);
    expect(
      parseDeleteMessageResponse({
        ...ANSWER,
        files: [
          { artefactId: OFFER, filename: "offer.pdf", result: "legal_hold" },
        ],
      })?.files,
    ).toEqual([
      { artefactId: OFFER, filename: "offer.pdf", result: "unknown" },
    ]);
    expect(
      parseDeleteMessageResponse({ ...ANSWER, files: "offer.pdf" }),
    ).toBeUndefined();
  });
});

test("[control:message-deletion-newer-version] a file with a newer version stays, before and after the deletion", () => {
  const newer = { artefactId: OFFER, filename: "offer.pdf" };
  const look = {
    files: [
      {
        ...newer,
        staysBecause: "newer_version",
        uploadedByParticipantId: null,
      },
    ],
  } satisfies PreviewMessageDeletionResponseDto;
  const answer = {
    ...ANSWER,
    files: [{ ...newer, result: "newer_version" }],
  } satisfies DeleteMessageResponseDto;
  const sentence = {
    name: "offer.pdf",
    fate: "stays, because it has a newer version.",
  };
  expect(
    parseMessageDeletionPreview(look)?.files.map((one) =>
      describeFileToDelete(one, PAGE),
    ),
  ).toEqual([sentence]);
  expect(
    parseDeleteMessageResponse(answer)?.files?.map(describeDeletedFile),
  ).toEqual([sentence]);
});
