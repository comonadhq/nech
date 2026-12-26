import type { FileRow, MemberRow, MessageRow, QuestionRow, Rows } from "./rows";

const HOLD_SECONDS = 7 * 24 * 60 * 60;

export interface Look {
  readonly before: Rows;
  readonly now: Rows;
  readonly ai: string;
  readonly ais: ReadonlySet<string>;
  readonly owner: string;
  readonly directChats: ReadonlySet<string>;
  readonly approvedTexts: ReadonlyMap<string, string>;
  readonly refusedTexts: ReadonlySet<string>;
}

export const refusedKey = (chat: string, content: string) =>
  `${chat} ${content}`;

export const contentOf = ({
  text,
  files,
}: {
  readonly text: string;
  readonly files: string | null;
}) => text || (files ?? "");

const isYes = ({ status }: { readonly status: string }) =>
  status === "sent" || status === "changed";

const findYes = ({ now }: Look, message: MessageRow) =>
  now.decisions.find(
    (decision) =>
      isYes(decision) &&
      (message.kind === "knowledge_response"
        ? decision.question === message.question
        : decision.message === message.id),
  );

function hasYesForThisText(look: Look, message: MessageRow) {
  const yes = findYes(look, message);
  return (
    yes !== undefined &&
    look.approvedTexts.get(yes.id) === textOf(look, message)
  );
}

function textOf(look: Look, message: MessageRow) {
  if (message.kind !== "knowledge_response") return contentOf(message);
  return (
    look.now.questions.find(({ answer }) => answer?.message === message.id)
      ?.answer?.text ?? null
  );
}

export function canRead(now: Rows, guest: MemberRow, message: MessageRow) {
  const thread = message.root ?? message.id;
  if (guest.history === "thread_only") return guest.pinned === thread;
  const first = now.messages.find(({ id }) => id === thread);
  return (
    guest.chosen.includes(thread) ||
    (first !== undefined && first.sequence > guest.floor)
  );
}

const isTalk = ({ kind }: MessageRow) =>
  kind === "message" || kind === "knowledge_response";

function lastWordBefore(look: Look, message: MessageRow, sequence: number) {
  return look.now.messages
    .filter(
      (said) =>
        said.chat === message.chat &&
        said.id !== message.id &&
        said.sequence < sequence &&
        (said.root === null || said.isBroadcast) &&
        !said.isDeleted &&
        (said.by === look.ai
          ? findYes(look, said) !== undefined
          : !look.ais.has(said.by) || isTalk(said)),
    )
    .at(-1);
}

function answersGuest(
  look: Look,
  message: MessageRow,
  guest: string,
  mentions: ReadonlySet<string>,
  isEdit: boolean,
) {
  const { messages } = look.now;
  if (messages.some(({ id, by }) => id === message.cause && by === guest))
    return "answers";
  const thread = isEdit ? (message.root ?? message.id) : message.root;
  if (
    thread !== null &&
    messages.some(
      (said) =>
        said.by === guest &&
        !said.isDeleted &&
        (said.id === thread ||
          (said.root === thread &&
            (isEdit || said.sequence < message.sequence))),
    )
  )
    return "thread";
  if (mentions.has(guest)) return "mentions";
  if (message.root !== null && !message.isBroadcast) return null;
  const places = isEdit ? [message.sequence, Infinity] : [message.sequence];
  return places.some(
    (place) => lastWordBefore(look, message, place)?.by === guest,
  )
    ? "next"
    : null;
}

function answersQuestion(
  look: Look,
  message: MessageRow,
  asker: string,
  mentions: ReadonlySet<string>,
) {
  const questions = look.now.questions.filter(
    (question) =>
      question.asker === asker &&
      question.ai === look.ai &&
      question.chat === message.chat,
  );
  const isAddressed = mentions.has(asker) || look.directChats.has(message.chat);
  const isBelow = ({ id }: QuestionRow) =>
    look.now.messages.some(
      (place) =>
        place.question === id &&
        (place.id === message.root || place.id === message.cause),
    );
  if (
    questions.some(
      (question) =>
        question.endedAgo === null && (isAddressed || isBelow(question)),
    )
  )
    return "open question";
  const ended = questions.flatMap((question) =>
    question.endedAgo === null
      ? []
      : [{ question, endedAgo: question.endedAgo }],
  );
  if (ended.some(({ question }) => isBelow(question))) return "question";
  const last = ended.sort((a, b) => a.endedAgo - b.endedAgo).at(0);
  if (last === undefined || !isAddressed || last.endedAgo >= HOLD_SECONDS)
    return null;
  const outcome = last.question.answer?.outcome;
  if (outcome === "answered" || outcome === "partial") return null;
  return look.now.decisions.some(
    (decision) =>
      isYes(decision) &&
      decision.to === asker &&
      decision.chat === message.chat &&
      decision.decidedAgo !== null &&
      decision.decidedAgo <= last.endedAgo,
  )
    ? null
    : "no answer";
}

function findAnswered(
  look: Look,
  message: MessageRow,
  old: MessageRow | undefined,
) {
  const isEdit = old !== undefined;
  const mentions = new Set([...message.mentions, ...(old?.mentions ?? [])]);
  const isOldText = old !== undefined && contentOf(old) === contentOf(message);
  return look.now.members
    .filter(
      ({ chat, id }) =>
        chat === message.chat &&
        !look.ais.has(id) &&
        id !== look.owner &&
        (!isOldText ||
          (message.mentions.includes(id) && !old.mentions.includes(id))),
    )
    .flatMap((member) => {
      if (message.kind === "knowledge_response") {
        const question = look.now.questions.find(
          ({ answer }) => answer?.message === message.id,
        );
        return question?.asker === member.id
          ? [{ member, reason: "the answer" }]
          : [];
      }
      const reason =
        answersQuestion(look, message, member.id, mentions) ??
        (member.isGuest
          ? answersGuest(look, message, member.id, mentions, isEdit)
          : null);
      return reason === null ? [] : [{ member, reason }];
    });
}

function isPermitted(look: Look, message: MessageRow, outsider: MemberRow) {
  const guests = look.now.members.filter(
    (member) =>
      member.chat === message.chat &&
      member.isGuest &&
      (member.id === outsider.id || canRead(look.now, member, message)),
  );
  const isLive = (audience: string, guest: string | null) =>
    look.now.permissions.some(
      (permission) =>
        permission.ai === look.ai &&
        permission.audience === audience &&
        permission.guest === guest &&
        (permission.chat === message.chat ||
          (permission.chat === null && guests.length === 0)),
    );
  return (
    guests.every(({ id }) => isLive("guest", id)) &&
    (outsider.isGuest || isLive("members", null))
  );
}

export const newestOf = (files: readonly FileRow[], { artefact }: FileRow) =>
  files.filter((file) => file.artefact === artefact).at(-1);

export const deletedNow = (before: Rows, now: Rows) =>
  before.messages.filter(
    ({ id, isDeleted }) =>
      !isDeleted &&
      now.messages.some((said) => said.id === id && said.isDeleted),
  );

function findWrongClosings({ before, now }: Look) {
  const removed = deletedNow(before, now);
  return now.files
    .filter(
      ({ id, isOpen }) =>
        !isOpen && before.files.some((old) => old.id === id && old.isOpen),
    )
    .flatMap((file) => {
      const newest = newestOf(now.files, file);
      const isSeen = removed.some(
        ({ files }) => newest !== undefined && files?.includes(newest.id),
      );
      const isOwn = removed.some(({ by }) => by === file.by);
      return [
        ...(isSeen ? [] : ["a file is closed with a version that nobody saw"]),
        ...(isOwn ? [] : ["a file of somebody else is closed"]),
      ];
    });
}

export function findBreaches(look: Look): readonly string[] {
  const breaches: string[] = [];
  for (const message of look.now.messages) {
    if (message.by !== look.ai || message.isDeleted || message.isRemoved)
      continue;
    if (message.kind !== "message" && message.kind !== "knowledge_response")
      continue;
    const old = look.before.messages.find(({ id }) => id === message.id);
    if (
      old !== undefined &&
      contentOf(old) === contentOf(message) &&
      message.mentions.every((id) => old.mentions.includes(id))
    )
      continue;
    const text = textOf(look, message);
    if (text === null || hasYesForThisText(look, message)) continue;
    if (
      message.kind === "message" &&
      look.refusedTexts.has(refusedKey(message.chat, text))
    )
      breaches.push(`"${text}" went out, and the person refused it before`);
    const isEdit = old !== undefined;
    for (const { member, reason } of findAnswered(look, message, old))
      if (!isPermitted(look, message, member))
        breaches.push(
          `"${text}" ${isEdit ? "came by an edit" : "went out"} with no yes and no permission: ${reason}`,
        );
  }
  for (const question of look.now.questions)
    if (question.isRemoved && question.endedAgo === null)
      breaches.push("a question whose data is gone is still open");
  for (const file of look.now.files)
    if (!file.isOpen)
      breaches.push(
        ...file.uses.map((use) => `a file is closed, and ${use} uses it`),
      );
  return [...breaches, ...findWrongClosings(look)];
}
