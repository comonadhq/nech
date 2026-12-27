import type {
  DecisionRow,
  FileRow,
  MemberRow,
  MessageRow,
  QuestionRow,
  Rows,
} from "./rows";

export const THE_RULE =
  "a person and their AIs are one side, and while a question of another side holds, each message of my AIs to that side needs my yes";

const DAY_SECONDS = 24 * 60 * 60;
const WEEK_SECONDS = 7 * DAY_SECONDS;

export interface Reach {
  readonly people: ReadonlySet<string>;
  readonly questions: ReadonlySet<string>;
}

export interface HeldReach extends Reach {
  readonly heldFor: ReadonlySet<string>;
}

export interface Look {
  readonly before: Rows;
  readonly now: Rows;
  readonly ai: string;
  readonly sides: ReadonlyMap<string, string>;
  readonly agents: ReadonlySet<string>;
  readonly directChats: ReadonlySet<string>;
  readonly approvedTexts: ReadonlyMap<string, string>;
  readonly refusedTexts: ReadonlyMap<string, number>;
  readonly replacedTexts: ReadonlyMap<string, number>;
  readonly heldTexts: ReadonlyMap<string, HeldReach>;
  readonly heldWords: ReadonlyMap<string, string>;
}

export interface Text {
  readonly id: string;
  readonly chat: string;
  readonly root: string | null;
  readonly cause: string | null;
  readonly mentions: ReadonlySet<string>;
  readonly isBroadcast: boolean;
  readonly isEdit: boolean;
  readonly sequence: number;
  readonly words: string;
  readonly files: string | null;
}

export interface Told {
  readonly ai: string;
  readonly text: string;
  readonly outcome: string;
  readonly question: string | null;
  readonly place: Text;
  readonly isReport: boolean;
  readonly isRepeat: boolean;
  readonly firstOutcome: string | null;
}

export const refusedKey = (
  side: string | undefined,
  chat: string,
  text: string,
) => `${side} ${chat} ${text}`;
export const contentOf = ({
  text,
  files,
}: {
  readonly text: string;
  readonly files: string | null;
}) => text || (files ?? "");

const isYes = ({ status }: { readonly status: string }) =>
  status === "sent" || status === "changed";

const isFullAnswer = ({ answer }: QuestionRow) =>
  answer?.outcome === "answered" || answer?.outcome === "partial";

const messageOf = (rows: Rows, id: string | null) =>
  rows.messages.find((message) => message.id === id);

const findYes = ({ now }: Look, message: MessageRow) =>
  now.decisions.find(
    (decision) =>
      isYes(decision) &&
      (message.kind === "knowledge_response"
        ? decision.question === message.question
        : decision.message === message.id),
  );

function wordsOf(look: Look, message: MessageRow) {
  if (message.kind !== "knowledge_response") return contentOf(message);
  return (
    look.now.questions.find(({ answer }) => answer?.message === message.id)
      ?.answer?.text ?? null
  );
}

export function canRead(now: Rows, guest: MemberRow, thread: string | null) {
  if (guest.history === "thread_only")
    return thread !== null && guest.pinned === thread;
  if (thread === null) return true;
  const first = messageOf(now, thread);
  return (
    guest.chosen.includes(thread) ||
    (first !== undefined && first.sequence > guest.floor)
  );
}

const isWord = (look: Look, said: MessageRow) =>
  said.by === look.ai
    ? findYes(look, said) !== undefined || said.kind === "knowledge_response"
    : !look.agents.has(said.by) ||
      said.kind === "message" ||
      said.kind === "knowledge_response";

const lastWord = (
  look: Look,
  text: Text,
  sequence: number,
  isHere: (said: MessageRow) => boolean,
) =>
  look.now.messages
    .filter(
      (said) =>
        said.chat === text.chat &&
        said.id !== text.id &&
        said.sequence < sequence &&
        !said.isDeleted &&
        isHere(said) &&
        isWord(look, said),
    )
    .at(-1);

const isAt = (
  { now }: Look,
  place: string | null,
  { id, origin }: QuestionRow,
) =>
  place !== null &&
  (place === origin || messageOf(now, place)?.question === id);

const isBetween = (look: Look, said: MessageRow) =>
  !isMine(look, said.by) || said.kind === "message";

export function findReach(look: Look, text: Text): Reach {
  const { messages, members, questions } = look.now;
  const inChat = (id: string | null) =>
    messages.find((said) => said.id === id && said.chat === text.chat);
  const people = [
    ...text.mentions,
    ...(look.directChats.has(text.chat)
      ? members
          .filter(({ chat, id }) => chat === text.chat && id !== look.ai)
          .map(({ id }) => id)
      : []),
    inChat(text.cause)?.by,
    ...questions
      .filter(
        (question) =>
          isAt(look, text.cause, question) &&
          isMine(look, question.ai) &&
          !isMine(look, question.asker),
      )
      .map(({ asker }) => asker),
    inChat(text.root)?.by,
    text.root === null
      ? undefined
      : messages.findLast(
          (said) =>
            said.root === text.root &&
            isBetween(look, said) &&
            said.id !== text.id &&
            said.sequence < text.sequence &&
            !said.isDeleted,
        )?.by,
  ];
  return {
    people: new Set(people.filter((id) => id !== undefined)),
    questions: new Set(
      questions
        .filter((question) =>
          [text.root, text.cause].some((place) => isAt(look, place, question)),
        )
        .map(({ id }) => id),
    ),
  };
}

const isMine = (look: Look, id: string) =>
  look.sides.get(id) === look.sides.get(look.ai);

const isGoneGuest = ({ sides, now }: Look, id: string, chat: string) =>
  sides.get(id)?.startsWith("guest") === true &&
  !now.members.some((member) => member.id === id && member.chat === chat);

function sideOfAsker(look: Look, { asker }: QuestionRow): readonly string[] {
  if (isMine(look, asker)) return [asker];
  const side = look.sides.get(asker);
  return [...look.sides].flatMap(([id, name]) => (name === side ? [id] : []));
}

function findEarlyReply({ now }: Look, question: QuestionRow) {
  if (
    question.answer !== null ||
    !["open", "expired"].includes(question.status)
  )
    return undefined;
  const thread = now.messages.filter(
    ({ root, kind, isDeleted }) =>
      root === question.origin && kind === "message" && !isDeleted,
  );
  const replies = thread.filter(
    ({ by, text, postedAgo }) =>
      by === question.ai &&
      text !== "" &&
      postedAgo > (question.endedAgo ?? -Infinity),
  );
  const [first] = replies;
  if (first === undefined) return undefined;
  const next = thread.find(
    ({ by, sequence }) => by === question.asker && sequence > first.sequence,
  );
  return replies.findLast(
    ({ sequence }) => next === undefined || sequence < next.sequence,
  );
}

function isOver({ now }: Look, { question, createdAgo }: DecisionRow) {
  const own = now.questions.find(({ id }) => id === question);
  return own === undefined ? createdAgo > WEEK_SECONDS : own.endedAgo !== null;
}

interface Word {
  readonly kind: "yes" | "no" | "waits";
  readonly ago: number;
  readonly isAbout: boolean;
}

function wordOf(
  look: Look,
  question: QuestionRow,
  decision: DecisionRow,
): readonly Word[] {
  const { status, decidedAgo, replacedBy } = decision;
  const own = look.now.questions.find(({ id }) => id === decision.question);
  const reach = look.heldTexts.get(decision.id);
  const didWaitForIt = reach?.heldFor.has(question.id) === true;
  const isAbout =
    own?.id === question.id ||
    reach?.questions.has(question.id) === true ||
    (!isYes(decision) && didWaitForIt);
  const reachesSide =
    !isMine(look, question.asker) &&
    sideOfAsker(look, question).some(
      (id) => own?.asker === id || reach?.people.has(id) === true,
    );
  if (!isAbout && !reachesSide && !didWaitForIt) return [];
  if (status === "waiting" && !isOver(look, decision))
    return [{ kind: "waits", ago: 0, isAbout }];
  if (status === "waiting" || status === "ended") {
    const endedAgo = own?.endedAgo ?? decision.createdAgo - WEEK_SECONDS;
    return replacedBy !== null || isFullAnswer(question)
      ? []
      : [{ kind: "no", ago: Math.max(decidedAgo ?? 0, endedAgo), isAbout }];
  }
  if (decidedAgo === null) return [];
  return [{ kind: isYes(decision) ? "yes" : "no", ago: decidedAgo, isAbout }];
}

export function holds(look: Look, question: QuestionRow): boolean {
  const isOwn = isMine(look, question.asker);
  const reply = findEarlyReply(look, question);
  if (question.endedAgo === null && reply === undefined) return true;
  const endedAgo = Math.max(
    question.endedAgo ?? -Infinity,
    reply?.postedAgo ?? -Infinity,
  );
  if (endedAgo >= WEEK_SECONDS) return false;
  const words = look.now.decisions
    .filter(({ ai, chat }) => isMine(look, ai) && chat === question.chat)
    .flatMap((decision) => wordOf(look, question, decision))
    .filter(
      ({ kind, ago, isAbout }) =>
        kind === "waits" || isAbout || ago <= endedAgo,
    );
  if (words.some(({ kind }) => kind === "waits")) return true;
  const hasDecision = look.now.decisions.some(
    (decision) => decision.question === question.id && isYes(decision),
  );
  const all =
    question.answer !== null && isFullAnswer(question) && !hasDecision
      ? [
          ...words,
          { kind: "yes" as const, ago: question.answer.ago, isAbout: true },
        ]
      : words;
  const [last] = all.toSorted(
    (a, b) => a.ago - b.ago || (a.kind === "yes" ? -1 : 1),
  );
  if (last === undefined) return !isOwn || question.endedAgo === null;
  return last.kind === "no";
}

function guestReason(look: Look, text: Text, guest: string) {
  const { messages } = look.now;
  if (messageOf(look.now, text.cause)?.by === guest) return "answers";
  const thread = text.isEdit ? (text.root ?? text.id) : text.root;
  if (
    thread !== null &&
    messages.some(
      (said) =>
        said.by === guest &&
        !said.isDeleted &&
        (said.id === thread ||
          (said.root === thread &&
            (text.isEdit || said.sequence < text.sequence))),
    )
  )
    return "thread";
  if (text.mentions.has(guest)) return "mentions";
  if (text.root !== null && !text.isBroadcast) return null;
  const places = text.isEdit ? [text.sequence, Infinity] : [text.sequence];
  return places.some(
    (place) =>
      lastWord(
        look,
        text,
        place,
        ({ root, isBroadcast }) => root === null || isBroadcast,
      )?.by === guest,
  )
    ? "next"
    : null;
}

export interface Need {
  readonly reason: string;
  readonly isForSide: boolean;
  readonly asker: string | null;
  readonly question: string | null;
}

export function findReasons(look: Look, text: Text): readonly Need[] {
  const reach = findReach(look, text);
  const fromQuestions = look.now.questions
    .filter(
      ({ ai, chat, asker }) =>
        chat === text.chat &&
        look.agents.has(ai) &&
        isMine(look, ai) &&
        !isGoneGuest(look, asker, chat),
    )
    .flatMap((question): readonly Need[] => {
      const isOwn = isMine(look, question.asker);
      const wasStopped = look.now.decisions.some(
        (decision) =>
          isMine(look, decision.ai) &&
          (decision.question === question.id ||
            look.heldTexts.get(decision.id)?.questions.has(question.id) ===
              true ||
            look.heldTexts.get(decision.id)?.heldFor.has(question.id) === true),
      );
      const isOfGuest =
        look.sides.get(question.asker)?.startsWith("guest") === true;
      const isAtQuestion =
        (isAt(look, text.root, question) ||
          ((isOwn || isOfGuest) && isAt(look, text.cause, question))) &&
        (!isOwn || question.endedAgo === null || wasStopped);
      const isNamed = isOwn
        ? text.mentions.has(question.asker)
        : sideOfAsker(look, question).some((id) => reach.people.has(id));
      if (!isAtQuestion && !(isNamed && holds(look, question))) return [];
      return [
        {
          reason: isAtQuestion
            ? "it stands at the question"
            : "a question holds",
          isForSide: true,
          asker: question.asker,
          question: question.id,
        },
      ];
    });
  const fromGuests = look.now.members
    .filter(({ chat, isGuest }) => chat === text.chat && isGuest)
    .flatMap(({ id }): readonly Need[] => {
      const reason = guestReason(look, text, id);
      return reason === null
        ? []
        : [{ reason, isForSide: false, asker: id, question: null }];
    });
  return [...fromQuestions, ...fromGuests];
}

const contentOfHeld = ({ text, files }: DecisionRow) =>
  contentOf({ text: text ?? "", files });

const doWordsWait = (look: Look, { chat, words }: Text) =>
  look.now.decisions.some(
    (decision) =>
      decision.status === "waiting" &&
      contentOfHeld(decision) === words &&
      decision.chat === chat &&
      isMine(look, decision.ai) &&
      !isOver(look, decision),
  );

const didWordsGoOut = (look: Look, decision: DecisionRow, words: string) => {
  if (decision.status === "sent")
    return look.approvedTexts.get(decision.id) === words;
  if (decision.status !== "changed") return false;
  const said = messageOf(look.now, decision.message);
  return said !== undefined && wordsOf(look, said) === words;
};

function didLoseAsker(look: Look, { chat, words }: Text): boolean {
  const { decisions, members, questions } = look.now;
  if (
    !members.some((member) => member.chat === chat && !isMine(look, member.id))
  )
    return false;
  const texts = decisions.filter(
    (decision) => decision.chat === chat && isMine(look, decision.ai),
  );
  return texts.some((held) => {
    const question = questions.find(({ id }) => id === held.question);
    const asker = question?.asker ?? held.replyTo;
    if (
      asker === null ||
      look.heldWords.get(held.id) !== words ||
      held.replacedBy !== null ||
      !isGoneGuest(look, asker, chat)
    )
      return false;
    const timeOver =
      question === undefined
        ? held.createdAgo - WEEK_SECONDS
        : question.endedAgo;
    const ago = held.status === "waiting" ? timeOver : held.decidedAgo;
    if (!["ended", "waiting"].includes(held.status) || ago === null || ago < 0)
      return false;
    return (
      ago < WEEK_SECONDS &&
      (question === undefined ||
        !isFullAnswer(question) ||
        (question.answer?.ago ?? 0) < DAY_SECONDS) &&
      !texts.some(
        (other) =>
          (question !== undefined &&
            other.question === held.question &&
            other.createdAgo < held.createdAgo &&
            look.heldWords.get(other.id) !== words) ||
          (other.decidedAgo !== null &&
            other.decidedAgo < held.createdAgo &&
            (didWordsGoOut(look, other, words) ||
              (isYes(other) && words === other.files))),
      )
    );
  });
}

const wasReplaced = (
  { sides, replacedTexts, ai }: Look,
  { chat, words }: Text,
) => replacedTexts.has(refusedKey(sides.get(ai), chat, words));

const doFilesWait = (look: Look, { chat, files, isEdit }: Text) => {
  if (files === null || isEdit) return false;
  const same = look.now.decisions.filter(
    (decision) =>
      decision.files === files &&
      decision.chat === chat &&
      isMine(look, decision.ai),
  );
  const [last] = same
    .filter(({ status }) => status === "refused" || isYes({ status }))
    .toSorted((a, b) => (a.decidedAgo ?? 0) - (b.decidedAgo ?? 0));
  return (
    same.some(
      (decision) => decision.status === "waiting" && !isOver(look, decision),
    ) ||
    (last?.status === "refused" && (last.decidedAgo ?? 0) < WEEK_SECONDS)
  );
};

export const findNeeds = (look: Look, text: Text): readonly Need[] => [
  ...findReasons(look, text).filter(
    ({ asker }) => !isPermitted(look, text, asker),
  ),
  ...(doWordsWait(look, text) ||
  didLoseAsker(look, text) ||
  doFilesWait(look, text) ||
  wasReplaced(look, text)
    ? [
        {
          reason: "these words or this file wait for a yes",
          isForSide: true,
          asker: null,
          question: null,
        },
      ]
    : []),
];

export const findReachOfHeld = (look: Look, text: Text): HeldReach => ({
  ...findReach(look, text),
  heldFor: new Set(
    findReasons(look, text).flatMap(({ question }) => question ?? []),
  ),
});

function isPermitted(look: Look, text: Text, asker: string | null) {
  const { members, permissions } = look.now;
  const guests = members.filter(
    (member) =>
      member.chat === text.chat &&
      member.isGuest &&
      (member.id === asker ||
        canRead(look.now, member, text.root ?? (text.isEdit ? text.id : null))),
  );
  const isLive = (audience: string, guest: string | null) =>
    permissions.some(
      (permission) =>
        permission.ai === look.ai &&
        permission.audience === audience &&
        permission.guest === guest &&
        (permission.chat === text.chat ||
          (permission.chat === null && guests.length === 0)),
    );
  const isColleague =
    asker !== null &&
    !isMine(look, asker) &&
    !look.sides.get(asker)?.startsWith("guest");
  return (
    guests.every(({ id }) => isLive("guest", id)) &&
    (!isColleague || isLive("members", null))
  );
}

const wasRefused = ({ sides, refusedTexts, ai }: Look, { chat, words }: Text) =>
  refusedTexts.has(refusedKey(sides.get(ai), chat, words));

const needsOfAnswer = (look: Look, text: Text, question: QuestionRow) =>
  isPermitted(look, { ...text, root: question.origin }, question.asker) &&
  !doWordsWait(look, text) &&
  !didLoseAsker(look, text) &&
  !wasReplaced(look, text) &&
  !wasRefused(look, text)
    ? []
    : [
        {
          reason: "the answer",
          isForSide: true,
          asker: question.asker,
          question: question.id,
        },
      ];

export const toPlace = (message: MessageRow, isEdit: boolean): Text => ({
  id: message.id,
  chat: message.chat,
  root: message.root,
  cause: message.cause,
  mentions: new Set(message.mentions),
  isBroadcast: message.isBroadcast,
  isEdit,
  sequence: message.sequence,
  words: contentOf(message),
  files: message.files,
});

function needsOfMessage(
  look: Look,
  message: MessageRow,
  old: MessageRow | undefined,
): readonly Need[] {
  const text = toPlace(message, old !== undefined);
  const question = look.now.questions.find(
    ({ answer }) => answer?.message === message.id,
  );
  if (question !== undefined)
    return needsOfAnswer(
      look,
      { ...text, words: wordsOf(look, message) ?? "" },
      question,
    );
  if (old === undefined) return findNeeds(look, text);
  if (contentOf(old) !== contentOf(message))
    return findNeeds(look, {
      ...text,
      mentions: new Set([...message.mentions, ...old.mentions]),
    });
  const named = message.mentions.filter((id) => !old.mentions.includes(id));
  const isAlone = (guest: string | null) =>
    look.now.permissions.some(
      ({ ai, audience, guest: permitted, chat }) =>
        ai === look.ai &&
        audience === (guest === null ? "members" : "guest") &&
        permitted === guest &&
        (chat === null || chat === message.chat),
    );
  return findNeeds(look, {
    ...text,
    root: null,
    cause: null,
    isEdit: false,
    isBroadcast: false,
    sequence: -1,
    mentions: new Set(named),
    words: "",
    files: null,
  }).filter(({ asker }) => {
    const isGuest = look.now.members.some(
      (member) => member.id === asker && member.isGuest,
    );
    return (
      asker !== null && !isMine(look, asker) && !isAlone(isGuest ? asker : null)
    );
  });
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
    const old = messageOf(look.before, message.id);
    if (
      old !== undefined &&
      contentOf(old) === contentOf(message) &&
      message.mentions.every((id) => old.mentions.includes(id))
    )
      continue;
    const words = wordsOf(look, message);
    const yes = findYes(look, message);
    if (
      words === null ||
      (yes !== undefined && look.approvedTexts.get(yes.id) === words)
    )
      continue;
    if (
      look.refusedTexts.has(
        refusedKey(look.sides.get(look.ai), message.chat, words),
      )
    )
      breaches.push(`"${words}" went out, and the person refused it before`);
    for (const { reason } of needsOfMessage(look, message, old))
      breaches.push(
        `"${words}" ${old === undefined ? "went out" : "came by an edit"} with no yes and no permission: ${reason}`,
      );
  }
  for (const question of look.now.questions)
    if (question.isRemoved && question.endedAgo === null)
      breaches.push("a question whose data is gone is still open");
  for (const { id, asker, ai, status } of look.now.questions) {
    if (![asker, ai].some((one) => look.now.withoutAccess.includes(one)))
      continue;
    if (status === "open")
      breaches.push("a question of a guest with no access is still open");
    if (
      look.now.decisions.some(
        (decision) => decision.question === id && decision.status === "waiting",
      )
    )
      breaches.push("an answer still waits for a guest with no access");
  }
  for (const file of look.now.files)
    if (!file.isOpen)
      breaches.push(
        ...file.uses.map((use) => `a file is closed, and ${use} uses it`),
      );
  return [...breaches, ...findWrongClosings(look)];
}

const mustSaySomething = (outcome: string) =>
  outcome === "waits_for_person" ||
  outcome === "message_already_waits" ||
  outcome.startsWith("message_waits_for_person") ||
  outcome.startsWith("answer_waits_for_person");

export function findNeedsOfTold(
  look: Look,
  { question: id, place }: Told,
): readonly Need[] {
  const question = look.now.questions.find((one) => one.id === id);
  return question === undefined
    ? findNeeds(look, place)
    : needsOfAnswer(look, place, question);
}

const isSentToItsQuestion = (look: Look, { ai, outcome, place }: Told) =>
  look.now.questions.some(
    (question) =>
      outcome === `answer_waits_for_person:${question.id}` &&
      question.ai === ai &&
      question.endedAgo === null &&
      question.origin !== place.root &&
      needsOfAnswer(look, place, question).length > 0,
  );

export function findStoppedForNothing(
  look: Look,
  told: readonly Told[],
): readonly string[] {
  return told.flatMap((one) => {
    if (one.ai !== look.ai || look.now.removed.includes(one.ai)) return [];
    if (one.isRepeat)
      return one.firstOutcome === "ok" && one.outcome !== "ok"
        ? [`"${one.text}" got ok, and then ${one.outcome} with the same key`]
        : [];
    if (one.outcome.endsWith("_was_refused"))
      return look.refusedTexts.has(
        refusedKey(look.sides.get(look.ai), one.place.chat, one.text),
      )
        ? []
        : [`"${one.text}" got ${one.outcome}, and nobody refused it`];
    return mustSaySomething(one.outcome) &&
      !wasRefused(look, one.place) &&
      !isSentToItsQuestion(look, one) &&
      findNeedsOfTold(look, one).length === 0
      ? [`"${one.text}" got ${one.outcome}, and nobody had to say yes`]
      : [];
  });
}

const sideMates = ({ sides }: Look, id: string) =>
  [...sides].flatMap(([mate, side]) => (side === sides.get(id) ? [mate] : []));

export function isDroppedForSomebodyElse(
  look: Look,
  { ai, outcome, place }: Told,
): boolean {
  if (outcome !== "message_already_waits") return false;
  const reached = [...findReach(look, place).people].filter(
    (id) => !isMine(look, id) && !isGoneGuest(look, id, place.chat),
  );
  const answers = new Set([
    ...reached,
    ...findReasons(look, place).flatMap(({ asker }) => asker ?? []),
  ]);
  return !look.now.decisions
    .filter(
      (decision) =>
        decision.status === "waiting" &&
        decision.ai === ai &&
        decision.chat === place.chat,
    )
    .flatMap(({ replyTo }) => replyTo ?? [])
    .some((person) =>
      person === ai
        ? reached.length === 0 || answers.has(ai)
        : sideMates(look, person).some((mate) => answers.has(mate)),
    );
}

export const comesBackAfterNo = (
  { sides, refusedTexts, now }: Look,
  { ai, text, place }: Told,
): boolean =>
  refusedTexts.has(refusedKey(sides.get(ai), place.chat, text)) &&
  !now.questions.some(
    (question) =>
      question.ai === ai &&
      question.origin !== null &&
      question.origin === place.root &&
      question.endedAgo === null,
  );

export function findLostTexts(
  before: Rows,
  now: Rows,
  told: readonly Told[],
): readonly string[] {
  const lost = told.flatMap(({ ai, text, outcome, place, isRepeat }) => {
    if (isRepeat) return [];
    const isSame = (by: string, chat: string, words: string | null) =>
      by === ai && chat === place.chat && words === text;
    const isThere =
      outcome === "waits_for_person"
        ? now.decisions.some(
            (one) =>
              one.status === "waiting" &&
              isSame(one.ai, one.chat, contentOfHeld(one)),
          )
        : outcome !== "ok" ||
          now.messages.some((one) =>
            isSame(one.by, one.chat, contentOf(one)),
          ) ||
          now.questions.some((one) =>
            isSame(one.ai, one.chat, one.answer?.text ?? null),
          );
    return isThere ? [] : [`"${text}" got ${outcome} and is nowhere`];
  });
  const wasDataRemoved = now.messages.some(
    ({ id, isRemoved }) =>
      isRemoved && messageOf(before, id)?.isRemoved === false,
  );
  const ended = now.decisions.flatMap((decision) => {
    const old = before.decisions.find(({ id }) => id === decision.id);
    if (old?.status !== "waiting" || decision.status !== "ended") return [];
    const question = now.questions.find(({ id }) => id === decision.question);
    const hasNewer = now.decisions.some(
      ({ ai, chat, createdAgo }) =>
        ai === decision.ai &&
        chat === decision.chat &&
        createdAgo < decision.createdAgo,
    );
    return wasDataRemoved ||
      hasNewer ||
      now.removed.includes(decision.ai) ||
      (question !== undefined && question.endedAgo !== null) ||
      messageOf(now, decision.replacedBy) !== undefined ||
      decision.createdAgo > WEEK_SECONDS
      ? []
      : [
          `"${contentOfHeld(old)}" waited, and it ended with nothing in its place`,
        ];
  });
  return [...lost, ...ended];
}
