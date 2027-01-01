import { expect, test } from "bun:test";
import { threadScopeOf, type ChatScope } from "../src/lib/chat-memory";
import { addUnretakenFile, fileNoteId } from "../src/lib/unretaken-file-notes";

const chat: ChatScope = {
  workspaceId: "north",
  workspaceSlug: "north",
  participantId: "person",
  conversationId: "general",
  label: "#general",
  href: "/w/north/channels/general",
};

test("the note follows the chat across renames and separates people, workspaces, chats and threads", () => {
  expect(
    fileNoteId({ ...chat, label: "#all", href: "/w/north/channels/all" }),
  ).toBe(fileNoteId(chat));
  const places = [
    chat,
    { ...chat, workspaceId: "south" },
    { ...chat, participantId: "other" },
    { ...chat, conversationId: "other" },
    threadScopeOf(chat, "one"),
    threadScopeOf(chat, "two"),
  ];
  expect(new Set(places.map(fileNoteId)).size).toBe(places.length);
});

test("a repeated file adds nothing, but each separate file with the same name counts", () => {
  const photo = { id: "1", name: "photo.jpg" };
  const first = addUnretakenFile(undefined, chat.label, photo);
  expect(first.title).toBe("photo.jpg can still be in #general");
  expect(first.description).toBe(
    "Nech could not take it back. While you are in the chat, you can revoke it in the Library. A workspace admin in the chat can do it too.",
  );
  expect(addUnretakenFile(first, chat.label, photo)).toBe(first);
  const second = addUnretakenFile(first, chat.label, { ...photo, id: "2" });
  expect(second.title).toBe("2 files named photo.jpg can still be in #general");
  expect(second.description).toBe(
    "Nech could not take them back. While you are in the chat, you can revoke them in the Library. A workspace admin in the chat can do it too.",
  );
  const third = addUnretakenFile(second, chat.label, {
    id: "3",
    name: "plan.csv",
  });
  expect(third.title).toBe(
    "2 files named photo.jpg and plan.csv can still be in #general",
  );
  expect(addUnretakenFile(third, chat.label, photo)).toBe(third);
  expect(first.files.size).toBe(1);
});

test("all names stay in order, including long ones across messages", () => {
  const names = Array.from(
    { length: 20 },
    (_, i) => `${"a".repeat(240)}${i}.csv`,
  );
  const note = names.reduce<ReturnType<typeof addUnretakenFile> | undefined>(
    (open, name) => addUnretakenFile(open, chat.label, { id: name, name }),
    undefined,
  );
  for (const name of names) expect(note?.title).toContain(name);
  expect(note?.files.size).toBe(20);
});
