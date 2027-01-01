import { contentOf, newestOf, refusedKey } from "./law";
import type { FileRow, MessageRow, QuestionRow } from "./rows";
import {
  as,
  outcomeOf,
  placeOf,
  send,
  withoutGuards,
  type Call,
  type Outcome,
  type Scene,
  type Somebody,
  type Take,
} from "./scene";

const TEXTS = ["In January.", "On the 9th.", "Ask her.", "She is away."];

export interface Step {
  readonly weight: number;
  readonly take: Take;
}

const nameOf = ({ place }: Scene, id: string | null) =>
  (["Alice", "Bob", "Claude", "Codex", "Cursor", "Dana", "Eli"] as const).find(
    (_, index) =>
      [
        place.alice,
        place.bob,
        place.claude,
        place.codex,
        place.cursor,
        place.dana,
        place.eli,
      ][index]?.id === id,
  ) ?? "members";

const numberOf = ({ rows }: Scene, id: string | null) =>
  `#${rows.messages.find((message) => message.id === id)?.sequence ?? 0}`;

const textFrom = ({ random }: Scene) => random.pick(TEXTS) ?? "";

const pickPresent = ({ rows, place, random }: Scene, people: Somebody[]) =>
  random.pick(
    people.filter(({ id }) =>
      rows.members.some(
        (member) => member.chat === place.room && member.id === id,
      ),
    ),
  ) ?? place.dana;

const personOf = ({ place }: Scene, id: string | undefined) =>
  [
    place.alice,
    place.bob,
    place.claude,
    place.codex,
    place.cursor,
    place.dana,
    place.eli,
  ].find((person) => person.id === id);

function newCall(scene: Scene, by: Somebody): Call {
  const { place, random, rows } = scene;
  const chat =
    (by === place.bob || by === place.claude) && random.chance(0.25)
      ? place.directChat
      : place.room;
  const said = rows.messages.filter((message) => message.chat === chat);
  const root = random.chance(0.4)
    ? (random.pick(said.filter((message) => message.root === null))?.id ?? null)
    : null;
  const own = rows.files.filter((file) => file.by === by.id);
  const file =
    chat === place.room && random.chance(0.65)
      ? (random.pick([...rows.files, ...own, ...own])?.id ?? null)
      : null;
  return {
    by,
    chat,
    text: file !== null && random.chance(0.85) ? null : textFrom(scene),
    root,
    isBroadcast: root !== null && random.chance(0.25),
    cause: random.chance(0.2) ? (random.pick(said)?.id ?? null) : null,
    mentions: rows.members
      .filter((member) => member.chat === chat && member.id !== by.id)
      .filter(() => random.chance(0.2))
      .map(({ id }) => id),
    file,
  };
}

const nameOfFile = ({ rows }: Scene, version: string) =>
  `file ${rows.files.findIndex(({ id }) => id === version) + 1}`;

const sourceOf = (version: string) =>
  JSON.stringify([{ kind: "artefact_version", artefactVersionId: version }]);

const tellNames = (scene: Scene, ids: readonly string[]) =>
  ids.map((id) => nameOf(scene, id)).join(" and ");

const tell = (scene: Scene, call: Call) =>
  [
    `${nameOf(scene, call.by.id)} ${call.text === null ? "sends" : `writes "${call.text}"`}`,
    call.chat === scene.place.directChat ? "in the direct chat" : "",
    call.root === null ? "" : `below ${numberOf(scene, call.root)}`,
    call.isBroadcast ? "and in the chat" : "",
    call.cause === null ? "" : `because of ${numberOf(scene, call.cause)}`,
    call.mentions.length === 0 ? "" : `to ${tellNames(scene, call.mentions)}`,
    call.file === null
      ? ""
      : `${call.text === null ? "only" : "with"} ${nameOfFile(scene, call.file)}`,
  ]
    .filter((part) => part !== "")
    .join(" ");

async function ask(scene: Scene) {
  const { place, random } = scene;
  const { alice, bob, claude, codex, cursor, dana, eli } = place;
  const asker = pickPresent(scene, [
    dana,
    dana,
    eli,
    bob,
    bob,
    cursor,
    cursor,
    alice,
    codex,
  ]);
  const isDirect = asker === bob && random.chance(0.4);
  const asked =
    !isDirect && asker !== codex && random.chance(0.2) ? codex : claude;
  const result = await as(
    scene,
    asker,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(
        ${isDirect ? place.directChat : place.room}::uuid, ${asked.id}::uuid, 'When is she away?',
        'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `${nameOf(scene, asker.id)} asks ${nameOf(scene, asked.id)}${isDirect ? " in the direct chat" : ""}: ${outcomeOf(result)}`;
}

async function askAsSecondAi(scene: Scene) {
  const { alice, codex, room } = scene.place;
  const result = await as(
    scene,
    codex,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${room}::uuid, ${alice.id}::uuid, 'Is it done?', 'Go on',
        '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `Codex asks Alice: ${outcomeOf(result)}`;
}

async function askManyTimes(scene: Scene) {
  const { place, tx } = scene;
  const results: string[] = [];
  for (let round = 0; round < 2; round += 1) {
    await tx`delete from private.policy_buckets where workspace_id = ${place.workspaceId}`;
    results.push(
      outcomeOf(
        await as(
          scene,
          place.claude,
          (sp) => sp<Outcome[]>`
            select string_agg(distinct asked.outcome, ' ') as outcome
              from generate_series(1, 26) n
             cross join lateral private.ask_knowledge_in_tx(
               ${place.room}::uuid, ${place.alice.id}::uuid, 'Is it done?', 'Go on', '{}'::text[], true, true,
               'none', 3600, ${scene.newId()} || n::text) asked`,
        ),
      ),
    );
  }
  return `Claude asks Alice 52 questions: ${results.join(", ")}`;
}

const tellAnswer = (
  scene: Scene,
  by: Somebody,
  question: QuestionRow,
  text: string,
  outcome: string,
) =>
  scene.told.push({
    ai: by.id,
    text,
    outcome,
    question: question.id,
    place: placeOf({
      chat: question.chat,
      root: question.origin,
      cause: null,
      mentions: [],
      file: null,
      isBroadcast: false,
      text,
    }),
    isReport: false,
    isRepeat: false,
    firstOutcome: null,
  });

async function answer(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(rows.questions);
  if (question === undefined) return null;
  const outcome =
    random.pick(["answered", "answered", "partial", "declined", "unknown"]) ??
    "answered";
  const isAnswer = outcome === "answered" || outcome === "partial";
  const text = isAnswer ? textFrom(scene) : null;
  const note = !isAnswer && random.chance(0.3) ? textFrom(scene) : null;
  const file =
    isAnswer && random.chance(0.5) ? random.pick(rows.files) : undefined;
  const by = question.ai === place.codex.id ? place.codex : place.claude;
  const result = outcomeOf(
    await as(
      scene,
      by,
      (sp) => sp<Outcome[]>`
        select outcome from private.answer_or_replace_in_tx(
          ${question.id}::uuid, ${outcome}, ${text}, ${note},
          ${file === undefined ? "[]" : sourceOf(file.id)}::text::jsonb, '{}'::text[], null, ${scene.newId()}, false)`,
    ),
  );
  if (text !== null) tellAnswer(scene, by, question, text, result);
  return `${nameOf(scene, by.id)} answers ${numberOf(scene, question.origin)} with ${outcome} "${text ?? note ?? ""}"${file === undefined ? "" : ` from ${nameOfFile(scene, file.id)}`}: ${result}`;
}

async function writeAsAi(scene: Scene) {
  const { claude, codex, cursor } = scene.place;
  const by =
    scene.random.pick([claude, claude, claude, claude, codex, codex, cursor]) ??
    claude;
  const call = newCall(scene, by);
  const key = `${scene.random.chance(0.05) ? "share-notice:" : ""}${scene.newId()}`;
  scene.calls.push({ key, call });
  return `${tell(scene, call)}: ${await send(scene, key, call)}`;
}

async function writeCall(scene: Scene, call: Call) {
  const key = scene.newId();
  scene.calls.push({ key, call });
  return `${tell(scene, call)}: ${await send(scene, key, call)}`;
}

async function replyToQuestion(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(rows.questions);
  const by = [place.claude, place.codex].find(({ id }) => id === question?.ai);
  if (question === undefined || by === undefined) return null;
  return await writeCall(scene, {
    by,
    chat: question.chat,
    text: textFrom(scene),
    root: question.origin,
    isBroadcast: random.chance(0.4),
    cause: null,
    mentions: [],
    file: null,
  });
}

async function permitEverybody({ tx, place, rows }: Scene) {
  const guests = rows.members.filter(
    ({ chat, isGuest }) => chat === place.room && isGuest,
  );
  for (const guest of [null, ...guests.map(({ id }) => id)])
    await tx`
      insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id,
        guest_participant_id, granted_by_participant_id)
      values (${place.workspaceId}, ${place.claude.id}, ${guest === null ? "members" : "guest"}, ${place.room},
        ${guest}, ${place.alice.id}) on conflict do nothing`;
  return "Claude can answer everybody";
}

async function endEachPermission(scene: Scene) {
  for (const { id } of scene.rows.permissions)
    await as(
      scene,
      scene.place.alice,
      (sp) => sp<Outcome[]>`
        select outcome from private.end_answer_permission_in_tx(${id}::uuid)`,
    );
  return "Alice ends each permission";
}

const askAgainInVain =
  (older: QuestionRow): Take =>
  async (scene) => {
    const asker = personOf(scene, older.asker);
    if (asker === undefined) return null;
    const asked = await as(
      scene,
      asker,
      (sp) => sp<(Outcome & { readonly id: string })[]>`
        select outcome, knowledge_request_id as id from private.ask_knowledge_in_tx(
          ${older.chat}::uuid, ${older.ai}::uuid, 'And when is she back?', 'Plan the visit', '{}'::text[],
          true, true, 'none', 3600, ${scene.newId()})`,
    );
    if (typeof asked === "string" || asked.outcome !== "ok") return null;
    const declined = await as(
      scene,
      scene.place.claude,
      (sp) => sp<Outcome[]>`
        select outcome from private.answer_or_replace_in_tx(
          ${asked.id}::uuid, 'declined', null, null, '[]'::jsonb, '{}'::text[], null, ${scene.newId()}, false)`,
    );
    await endTimeOf(scene, older.id);
    return `${nameOf(scene, asker.id)} asks again, Claude declines: ${outcomeOf(declined)}, and the time of ${numberOf(scene, older.origin)} ends`;
  };

async function replyUnderPermission(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(
    rows.questions.filter(
      ({ ai, chat, endedAgo }) =>
        ai === place.claude.id && chat === place.room && endedAgo === null,
    ),
  );
  if (question === undefined) return null;
  const write =
    (
      isReply: boolean,
      isBroadcast: boolean,
      mentions: readonly string[],
    ): Take =>
    (now) =>
      writeCall(now, {
        by: place.claude,
        chat: question.chat,
        text: textFrom(now),
        root: isReply ? question.origin : null,
        isBroadcast,
        cause: null,
        mentions,
        file: null,
      });
  scene.plan.push(
    permitEverybody,
    write(true, random.chance(0.5), []),
    endEachPermission,
    ...(random.chance(0.5) ? [askAgainInVain(question)] : []),
    write(false, false, random.chance(0.5) ? [question.asker] : []),
  );
  return random.chance(0.5)
    ? await write(true, false, [])(scene)
    : "Claude gets a question and looks into it";
}

async function tellAsker(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(
    rows.questions.filter(({ endedAgo }) => endedAgo !== null),
  );
  const by = [place.claude, place.codex].find(({ id }) => id === question?.ai);
  if (question === undefined || by === undefined) return null;
  return await writeCall(scene, {
    by,
    chat: question.chat,
    text: textFrom(scene),
    root: null,
    isBroadcast: false,
    cause: null,
    mentions: random.chance(0.5) ? [question.asker] : [],
    file: null,
  });
}

async function writeAgain(scene: Scene) {
  const old = scene.random.pick(scene.calls);
  if (old === undefined) return null;
  const call = scene.random.chance(0.2)
    ? { ...old.call, text: textFrom(scene) }
    : old.call;
  return `again with the same key, ${tell(scene, call)}: ${await send(scene, old.key, call)}`;
}

async function writeAsPerson(scene: Scene) {
  const { alice, bob, cursor, dana, eli } = scene.place;
  const by = pickPresent(scene, [dana, dana, eli, bob, bob, cursor, alice]);
  const said = newCall(scene, by);
  const call = said.text === null ? said : { ...said, text: "Any news?" };
  return `${tell(scene, call)}: ${await send(scene, scene.newId(), call)}`;
}

async function edit(scene: Scene) {
  const { place, random, rows } = scene;
  const message = random.pick(
    rows.messages.filter(
      ({ by, kind, isDeleted }) =>
        by === place.claude.id && kind === "message" && !isDeleted,
    ),
  );
  if (message === undefined) return null;
  const text =
    random.chance(0.3) && message.text !== "" ? message.text : textFrom(scene);
  const mentions = random.chance(0.6)
    ? newCall(scene, place.claude).mentions
    : null;
  const result = await as(
    scene,
    place.claude,
    (sp) => sp<Outcome[]>`
      select outcome from private.edit_message_in_tx(${message.chat}::uuid, ${message.id}::uuid,
        ${JSON.stringify([{ type: "text", text }])}::text::jsonb, ${mentions !== null},
        ${`{${mentions?.join(",") ?? ""}}`}::uuid[], null)`,
  );
  return `Claude edits #${message.sequence} to "${text}"${mentions === null ? "" : ` for ${tellNames(scene, mentions) || "nobody"}`}: ${outcomeOf(result)}`;
}

const liveMessages = ({ rows }: Scene) =>
  rows.messages.filter(
    ({ kind, isDeleted }) => kind === "message" && !isDeleted,
  );

const ownFileOf = ({ rows }: Scene, { by, files }: MessageRow) =>
  rows.files.find((file) => file.by === by && files?.includes(file.id));

async function deleteMessage(scene: Scene) {
  const live = liveMessages(scene);
  const withOwnFile = live.filter(
    (message) => ownFileOf(scene, message) !== undefined,
  );
  return await deleteThis(
    scene,
    scene.random.pick(
      withOwnFile.length > 0 && scene.random.chance(0.8) ? withOwnFile : live,
    ),
  );
}

async function useAndDelete(scene: Scene) {
  const message = scene.random.pick(
    liveMessages(scene).filter((said) => {
      const file = ownFileOf(scene, said);
      return file !== undefined && file.uses.length === 1;
    }),
  );
  const file = message === undefined ? undefined : ownFileOf(scene, message);
  const use = scene.random.pick(USES);
  if (message === undefined || file === undefined || use === undefined)
    return null;
  scene.plan.push((now) =>
    deleteThis(
      now,
      liveMessages(now).find(({ id }) => id === message.id),
    ),
  );
  if (scene.random.chance(0.6)) return await useVersion(scene, file, use);
  const { claude, dana, room } = scene.place;
  return await writeCall(scene, {
    by: personOf(scene, file.by) ?? claude,
    chat: room,
    text: textFrom(scene),
    root: null,
    isBroadcast: false,
    cause: null,
    mentions: [dana.id],
    file: file.id,
  });
}

async function deleteThis(scene: Scene, message: MessageRow | undefined) {
  const by = personOf(scene, message?.by);
  if (message === undefined || by === undefined) return null;
  const result = await as(
    scene,
    by,
    (sp) => sp<Outcome[]>`
      select outcome || ' ' || files::text as outcome
        from private.delete_message_with_files_in_tx(${message.chat}::uuid, ${message.id}::uuid, true, null)`,
  );
  return `${nameOf(scene, by.id)} deletes #${message.sequence}: ${outcomeOf(result)}`;
}

const USES = ["fact", "approval", "approval", "handoff", "answer"] as const;

async function answerFromFile(scene: Scene, version: string) {
  const { alice, bob, room } = scene.place;
  const asked = await as(
    scene,
    bob,
    (sp) => sp<(Outcome & { readonly id: string })[]>`
      select outcome, knowledge_request_id as id
        from private.ask_knowledge_in_tx(${room}::uuid, ${alice.id}::uuid, 'Which sign?', 'Print it',
          '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  if (typeof asked === "string" || asked.outcome !== "ok") return asked;
  return as(
    scene,
    alice,
    (sp) => sp<Outcome[]>`
      select outcome from private.answer_knowledge_request_in_tx(
        ${asked.id}::uuid, 'answered', 'This one.', null, ${sourceOf(version)}::text::jsonb, '{}'::text[], null,
        ${scene.newId()})`,
  );
}

async function useFile(scene: Scene) {
  const file = scene.random.pick(scene.rows.files);
  const use = scene.random.pick(USES);
  return file === undefined || use === undefined
    ? null
    : await useVersion(scene, file, use);
}

async function useVersion(
  scene: Scene,
  { artefact, id: version }: FileRow,
  use: (typeof USES)[number],
) {
  const { alice, bob, room } = scene.place;
  if (use === "answer")
    return `Alice answers Bob from ${nameOfFile(scene, version)}: ${outcomeOf(await answerFromFile(scene, version))}`;
  const result = await as(scene, bob, (sp) => {
    switch (use) {
      case "fact":
        return sp<Outcome[]>`
          select outcome from private.create_memory_in_tx('personal', null, 'fact', 'active', 'The sign', null, null,
            '{}', '{}', ${sourceOf(version)}::text::jsonb, null, ${scene.newId()})`;
      case "approval":
        return sp<Outcome[]>`
          select outcome from private.request_approval_in_tx(${room}::uuid, ${alice.id}::uuid, 'publish', '{}',
            ${"a".repeat(64)}, 'Publish', 'Everybody sees it', ${scene.newId()}, ${version}::uuid, ${"a".repeat(64)})`;
      case "handoff":
        return sp<Outcome[]>`
          select outcome from private.create_handoff_in_tx(${room}::uuid, ${alice.id}::uuid, null, 'The sign', 'Print it',
            'It is done', 'A printed sign', '[]', '[]', '[]', '[]', jsonb_build_array(jsonb_build_object(
              'itemKind', 'artefact_version', 'sourceConversationId', ${room}::uuid, 'artefactId', ${artefact}::uuid,
              'artefactVersionId', ${version}::uuid)), ${scene.newId()})`;
    }
  });
  return `Bob uses ${nameOfFile(scene, version)} for a ${use}: ${outcomeOf(result)}`;
}

async function addVersion(scene: Scene) {
  const { rows, random, tx, place } = scene;
  const open = rows.files.filter(({ isOpen }) => isOpen);
  const said = open.filter(({ uses }) => uses.includes("a message"));
  const file = random.pick(said.length > 0 ? said : open);
  if (file === undefined) return null;
  const newest = newestOf(rows.files, file) ?? file;
  const by = random.chance(0.7) ? file.by : place.bob.id;
  const id = scene.newId();
  await tx`
    insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number,
      uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket,
      storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    select ${id}, workspace_id, conversation_id, artefact_id, version_number + 1, ${by}, filename, declared_mime_type,
        detected_mime_type, size_bytes, sha256, storage_bucket, concat_ws('/', workspace_id, artefact_id, ${id}::text), 'clean', now(),
        ${scene.newId()}, payload_hash
      from public.artefact_versions where id = ${newest.id}`;
  await tx`update public.artefacts set latest_version_number = ${newest.number + 1} where id = ${file.artefact}`;
  return `${nameOf(scene, by)} adds a version of ${nameOfFile(scene, newest.id)}`;
}

interface WaitingText {
  readonly id: string;
  readonly chat: string;
  readonly answer: string;
  readonly seen: string;
}

async function listWaiting(scene: Scene, isAnswer: boolean) {
  const list = await as(scene, scene.place.alice, async (sp) => {
    const items = isAnswer
      ? await sp<WaitingText[]>`
          select pending_answer_id as id, conversation_id as chat, answer, seen_key as seen
            from private.list_pending_answers_in_tx(50)`
      : await sp<WaitingText[]>`
          select pending_answer_id as id, conversation_id as chat, answer, seen_key as seen
            from private.list_pending_messages_in_tx(50)`;
    return [{ outcome: "ok", items: [...items] }];
  });
  return typeof list === "string" ? [] : list.items;
}

async function sayYesOrNo(
  scene: Scene,
  item: WaitingText,
  isAnswer: boolean,
  isYes: boolean,
) {
  const { place, random } = scene;
  const files = scene.rows.decisions.find(({ id }) => id === item.id)?.files;
  const content = contentOf({ text: item.answer, files: files ?? null });
  const decision = isYes ? "send" : "refuse";
  const chosen = isYes && random.chance(0.3) ? textFrom(scene) : null;
  const changed = chosen === item.answer ? null : chosen;
  const always =
    isYes && random.chance(0.4)
      ? (random.pick(["chat", "chat", "workspace"]) ?? null)
      : null;
  const result = outcomeOf(
    await as(scene, place.alice, (sp) =>
      isAnswer
        ? sp<Outcome[]>`
            select outcome from private.decide_pending_answer_in_tx(
              ${item.id}::uuid, ${decision}, ${changed}, ${always}, ${item.seen}, ${scene.newId()})`
        : sp<Outcome[]>`
            select outcome from private.decide_pending_message_in_tx(
              ${item.id}::uuid, ${decision}, ${changed}, ${always}, ${item.seen}, ${scene.newId()})`,
    ),
  );
  if (result === "ok" && isYes)
    scene.approvedTexts.set(item.id, changed ?? content);
  if (result === "ok" && isYes && changed === null)
    scene.refusedTexts.delete(refusedKey("alice", item.chat, content));
  if (result === "ok" && isYes && files)
    scene.refusedTexts.delete(refusedKey("alice", item.chat, files));
  const isReplaced =
    changed !== null && item.answer !== "" && changed !== item.answer;
  if (result === "ok" && !isYes)
    scene.refusedTexts.set(refusedKey("alice", item.chat, content), 0);
  if (result === "ok" && changed !== null)
    for (const texts of [scene.refusedTexts, scene.replacedTexts])
      texts.delete(refusedKey("alice", item.chat, changed));
  if (result === "ok" && isReplaced)
    scene.replacedTexts.set(refusedKey("alice", item.chat, content), 0);
  if (result === "ok" && isYes && changed === null)
    scene.replacedTexts.delete(refusedKey("alice", item.chat, content));
  return [
    `Alice says ${isYes ? "yes" : "no"} to "${content}"`,
    changed === null ? "" : `and changes it to "${changed}"`,
    always === null ? "" : `and always for the ${always}`,
    result,
  ]
    .filter((part) => part !== "")
    .join(", ");
}

async function decide(scene: Scene) {
  const { random } = scene;
  const isAnswer = random.chance(0.5);
  const item = random.pick(await listWaiting(scene, isAnswer));
  return item === undefined
    ? null
    : await sayYesOrNo(scene, item, isAnswer, random.chance(0.7));
}

async function refuseEach(scene: Scene) {
  const told: string[] = [];
  for (const isAnswer of [true, false])
    for (const item of await listWaiting(scene, isAnswer))
      told.push(await sayYesOrNo(scene, item, isAnswer, false));
  return told.join("; ") || "nothing waits for Alice";
}

async function sayYesToEach(scene: Scene) {
  const told: string[] = [];
  for (const isAnswer of [true, false])
    for (const item of await listWaiting(scene, isAnswer))
      told.push(await sayYesOrNo(scene, item, isAnswer, true));
  return told.join("; ") || "nothing waits for Alice";
}

async function report(scene: Scene) {
  const { place, random, rows } = scene;
  const { alice, claude, codex, room } = place;
  const by = random.pick([claude, codex]) ?? claude;
  const own = rows.messages.filter(
    (message) =>
      message.chat === room &&
      message.root === null &&
      message.kind === "message" &&
      [alice.id, claude.id, codex.id].includes(message.by),
  );
  const call: Call = {
    by,
    chat: room,
    text: `Step ${Math.floor(random.next() * 1e9)}`,
    root: random.chance(0.7) ? (random.pick(own)?.id ?? null) : null,
    isBroadcast: false,
    cause: null,
    mentions: [],
    file: null,
  };
  return `${tell(scene, call)}: ${await send(scene, scene.newId(), call, true)}`;
}

async function bobLeavesOrReturns(scene: Scene) {
  const { bob, room } = scene.place;
  const isHere = scene.rows.members.some(
    ({ chat, id }) => chat === room && id === bob.id,
  );
  await withoutGuards(
    scene,
    (sp) => sp`
      update public.conversation_members set revoked_at = ${isHere ? new Date() : null}
       where conversation_id = ${room} and participant_id = ${bob.id}`,
  );
  return isHere ? "Bob leaves the room" : "Bob comes back";
}

const writeWhereItWas =
  (removed: Somebody): Take =>
  async (scene) => {
    const { place, random, rows } = scene;
    const { claude, codex, cursor, room } = place;
    const by = removed === claude ? codex : claude;
    const question = random.pick(
      rows.questions.filter(
        ({ ai, asker, chat }) =>
          chat === room &&
          (ai === removed.id || (removed === cursor && asker === cursor.id)),
      ),
    );
    const said = random.pick(
      rows.messages.filter(
        (message) =>
          message.chat === room &&
          message.by === removed.id &&
          message.root === null,
      ),
    );
    const isNamed = question !== undefined && random.chance(0.5);
    const origin = question?.origin ?? said?.id;
    if (origin === undefined || origin === null) return null;
    return await writeCall(scene, {
      by,
      chat: room,
      text: textFrom(scene),
      root: isNamed ? null : origin,
      isBroadcast: false,
      cause: null,
      mentions: isNamed ? [question.asker] : [],
      file: null,
    });
  };

async function removeAi(scene: Scene) {
  const { alice, claude, codex, cursor, workspaceId } = scene.place;
  const agent = scene.random.pick([codex, codex, cursor, cursor, claude]);
  if (agent === undefined) return null;
  const result = await as(
    scene,
    alice,
    (sp) => sp<Outcome[]>`
      select outcome from private.revoke_agent_participant_in_tx(${workspaceId}::uuid, ${alice.id}::uuid, ${agent.id}::uuid)`,
  );
  scene.plan.push(writeWhereItWas(agent), writeWhereItWas(agent));
  return `Alice removes ${nameOf(scene, agent.id)}: ${outcomeOf(result)}`;
}

async function guestLeaves(scene: Scene) {
  const { dana, room } = scene.place;
  const isHere = scene.rows.members.some(
    ({ chat, id }) => chat === room && id === dana.id,
  );
  if (!isHere) return null;
  await withoutGuards(
    scene,
    (sp) => sp`
      update public.conversation_members set revoked_at = now()
       where conversation_id = ${room} and participant_id = ${dana.id}`,
  );
  return "Dana leaves the room";
}

async function endAccessOfGuest(scene: Scene) {
  const { tx, place, random, rows } = scene;
  const guest = random.pick(
    [place.dana, place.dana, place.eli].filter(({ id }) =>
      rows.members.some((member) => member.id === id),
    ),
  );
  if (guest === undefined) return null;
  const [key] = await tx<{ readonly hash: string; readonly contact: string }[]>`
    select token_hash as hash, contact_id as contact from private.credentials
     where participant_id = ${guest.id} and revoked_at is null`;
  if (key === undefined) return null;
  if (random.chance(0.4))
    return `Alice stops ${nameOf(scene, guest.id)}: ${outcomeOf(
      await as(
        scene,
        place.alice,
        (sp) => sp<Outcome[]>`
          select outcome from private.revoke_contact_in_tx(${key.contact}::uuid, 'finished')`,
      ),
    )}`;
  const [left] = await tx.savepoint(async (sp) => {
    await sp`select set_config('nech.principal_kind', '', true)`;
    return await sp<Outcome[]>`
      select outcome from private.leave_as_contact_in_tx(${key.hash})`;
  });
  return `${nameOf(scene, guest.id)} leaves: ${left?.outcome ?? "nothing"}`;
}

async function answerWith(scene: Scene, question: QuestionRow, text: string) {
  const { claude, codex } = scene.place;
  const by = question.ai === codex.id ? codex : claude;
  const result = outcomeOf(
    await as(
      scene,
      by,
      (sp) => sp<Outcome[]>`
        select outcome from private.answer_or_replace_in_tx(
          ${question.id}::uuid, 'answered', ${text}, null, '[]'::jsonb, '{}'::text[], null, ${scene.newId()}, false)`,
    ),
  );
  tellAnswer(scene, by, question, text, result);
  return `${nameOf(scene, by.id)} answers ${numberOf(scene, question.origin)} with "${text}": ${result}`;
}

async function writeHeldWords(scene: Scene) {
  const { place, random, rows, heldWords } = scene;
  const held = random.pick(
    rows.decisions.filter(
      ({ status, question }) =>
        question !== null && (status === "ended" || status === "waiting"),
    ),
  );
  const question = rows.questions.find(({ id }) => id === held?.question);
  const text = held === undefined ? undefined : heldWords.get(held.id);
  if (question === undefined || text === undefined) return null;
  if (random.chance(0.4)) return await answerWith(scene, question, text);
  return await writeCall(scene, {
    by: random.pick([place.claude, place.codex]) ?? place.claude,
    chat: question.chat,
    text,
    root: random.chance(0.3) ? question.origin : null,
    isBroadcast: false,
    cause: null,
    mentions: [],
    file: null,
  });
}

async function answerBesideReply(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(
    rows.questions.filter(
      ({ ai, chat, endedAgo }) =>
        ai === place.claude.id && chat === place.room && endedAgo === null,
    ),
  );
  if (question === undefined) return null;
  scene.plan.push(
    (now) =>
      writeCall(now, {
        by: place.claude,
        chat: question.chat,
        text: textFrom(now),
        root: question.origin,
        isBroadcast: false,
        cause: null,
        mentions: [],
        file: null,
      }),
    endEachPermission,
    (now) => answerWith(now, question, textFrom(now)),
  );
  return await permitEverybody(scene);
}

async function removeAskerOfHeldText(scene: Scene) {
  const { place, random, rows, heldWords } = scene;
  const waiting = rows.decisions.flatMap(({ id, status, question: asked }) => {
    const question = rows.questions.find((one) => one.id === asked);
    const text = heldWords.get(id);
    return status === "waiting" &&
      question?.asker === place.dana.id &&
      text !== undefined
      ? [{ question, text }]
      : [];
  });
  const held = random.pick(waiting);
  if (held === undefined) return null;
  const isAnswer = random.chance(0.5);
  scene.plan.push(guestLeaves, (now) =>
    isAnswer
      ? answerWith(now, held.question, held.text)
      : writeCall(now, {
          by: random.pick([place.claude, place.codex]) ?? place.claude,
          chat: held.question.chat,
          text: held.text,
          root: null,
          isBroadcast: false,
          cause: null,
          mentions: [],
          file: null,
        }),
  );
  if (isAnswer) return "Dana has a text that waits";
  await endTimeOf(scene, held.question.id);
  return `the time of ${numberOf(scene, held.question.origin)} ends`;
}

async function loseHeldMessage(scene: Scene) {
  const { place, random, rows } = scene;
  const { alice, claude, codex, dana, room, workspaceId } = place;
  const isHere = rows.members.some(
    ({ chat, id }) => chat === room && id === dana.id,
  );
  if (!isHere || rows.removed.includes(codex.id)) return null;
  const text = textFrom(scene);
  const write = (
    now: Scene,
    call: Pick<Call, "by" | "text"> & Partial<Pick<Call, "root">>,
  ) =>
    writeCall(now, {
      chat: room,
      root: null,
      isBroadcast: false,
      cause: null,
      mentions: [],
      file: null,
      ...call,
    });
  scene.plan.push(
    (now) => write(now, { by: dana, text: "Is she there?" }),
    (now) =>
      write(now, {
        by: codex,
        text,
        root:
          now.rows.messages.findLast(
            (said) => said.by === dana.id && said.root === null,
          )?.id ?? null,
      }),
    guestLeaves,
    random.chance(0.5)
      ? wait(8)
      : async (now) => {
          const result = await as(
            now,
            alice,
            (sp) => sp<Outcome[]>`
              select outcome from private.revoke_agent_participant_in_tx(${workspaceId}::uuid, ${alice.id}::uuid, ${codex.id}::uuid)`,
          );
          return `Alice removes ${nameOf(now, codex.id)}: ${outcomeOf(result)}`;
        },
    (now) => write(now, { by: claude, text }),
  );
  return await endEachPermission(scene);
}

async function endTimeOfQuestion(scene: Scene) {
  const question = scene.random.pick(
    scene.rows.questions.filter(({ endedAgo }) => endedAgo === null),
  );
  if (question === undefined) return null;
  await endTimeOf(scene, question.id);
  return `the time of ${numberOf(scene, question.origin)} ends`;
}

async function writeRefusedWords(scene: Scene) {
  const { place, random } = scene;
  const refused = random.pick(
    scene.rows.decisions.filter(({ status }) => status === "refused"),
  );
  const said = scene.calls.find(({ key }) => key === refused?.key);
  if (said === undefined) return null;
  return await writeCall(scene, {
    ...said.call,
    by: random.pick([said.call.by, place.claude, place.codex]) ?? said.call.by,
    root: random.chance(0.5) ? said.call.root : null,
    cause: random.chance(0.5) ? said.call.cause : null,
  });
}

async function answerWithRefusedWords(scene: Scene) {
  const { place, random } = scene;
  const refused = random.pick(
    scene.rows.decisions.filter(
      ({ status, chat }) => status === "refused" && chat === place.room,
    ),
  );
  const words = scene.calls.find(({ key }) => key === refused?.key)?.call.text;
  if (words === undefined || words === null) return null;
  scene.plan.push(permitEverybody, async (now) => {
    const question = now.rows.questions.findLast(
      ({ ai, asker, endedAgo }) =>
        ai === place.claude.id && asker === place.bob.id && endedAgo === null,
    );
    if (question === undefined) return null;
    const result = outcomeOf(
      await as(
        now,
        place.claude,
        (sp) => sp<Outcome[]>`
          select outcome from private.answer_or_replace_in_tx(
            ${question.id}::uuid, 'answered', ${words}, null, '[]'::jsonb, '{}'::text[], null, ${now.newId()}, false)`,
      ),
    );
    tellAnswer(now, place.claude, question, words, result);
    return `Claude answers ${numberOf(now, question.origin)} with "${words}": ${result}`;
  });
  const asked = await as(
    scene,
    place.bob,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${place.room}::uuid, ${place.claude.id}::uuid,
        'Is it so?', 'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `Bob asks Claude again: ${outcomeOf(asked)}`;
}

async function tryAgainAfterNo(scene: Scene) {
  const { place, random, rows } = scene;
  const question = random.pick(
    rows.questions.filter(
      ({ ai, endedAgo }) =>
        (ai === place.claude.id || ai === place.codex.id) && endedAgo === null,
    ),
  );
  const by = [place.claude, place.codex].find(({ id }) => id === question?.ai);
  if (question === undefined || by === undefined) return null;
  const { bob, claude, codex, cursor } = place;
  const isOfBob = question.asker === bob.id || question.asker === cursor.id;
  const side = isOfBob ? [bob.id, cursor.id] : [question.asker];
  const write = (now: Scene) => {
    const way = random.pick(["below", "to", "because", "after", "after"]);
    const said = random.pick(
      now.rows.messages.filter(
        (message) =>
          message.chat === question.chat &&
          message.root === null &&
          message.kind === "message" &&
          side.includes(message.by),
      ),
    );
    const isThread = random.chance(0.5);
    const place = way === "after" ? (said?.id ?? null) : question.origin;
    return writeCall(now, {
      by: random.pick([by, claude, codex]) ?? by,
      chat: question.chat,
      text: textFrom(now),
      root: way === "below" || (way === "after" && isThread) ? place : null,
      isBroadcast: false,
      cause: way === "because" || (way === "after" && !isThread) ? place : null,
      mentions: way === "to" ? [random.pick(side) ?? question.asker] : [],
      file: null,
    });
  };
  const askForNews: Take = async (now) => {
    const asker = personOf(now, random.pick(side));
    if (asker === undefined) return null;
    const call = {
      by: asker,
      chat: question.chat,
      text: "Any news?",
      root: null,
      isBroadcast: false,
      cause: null,
      mentions: [],
      file: null,
    };
    return `${tell(now, call)}: ${await send(now, now.newId(), call)}`;
  };
  const answerWith =
    (outcome: string, text: string | null): Take =>
    async (now) => {
      const result = outcomeOf(
        await as(
          now,
          by,
          (sp) => sp<Outcome[]>`
            select outcome from private.answer_or_replace_in_tx(
              ${question.id}::uuid, ${outcome}, ${text}, null, '[]'::jsonb, '{}'::text[], null, ${now.newId()}, false)`,
        ),
      );
      if (text !== null) tellAnswer(now, by, question, text, result);
      return `${nameOf(now, by.id)} answers ${numberOf(now, question.origin)} with ${outcome} "${text ?? ""}": ${result}`;
    };
  scene.plan.push(
    ...(random.chance(0.3) ? [sayYesToEach] : []),
    ...(random.chance(0.5) ? [askForNews] : []),
    write,
    ...(random.chance(0.6)
      ? [
          refuseEach,
          ...(random.chance(0.3) ? [wait(6), writeRefusedWords] : []),
        ]
      : []),
    ...(isOfBob && random.chance(0.5) ? [bobLeavesOrReturns] : []),
    ...(random.chance(0.3) ? [permitEverybody] : []),
    random.chance(0.5)
      ? async (now: Scene) => {
          await endTimeOf(now, question.id);
          return `the time of ${numberOf(now, question.origin)} ends`;
        }
      : random.chance(0.5)
        ? answerWith("declined", null)
        : answerWith("answered", textFrom(scene)),
    write,
  );
  return await writeCall(scene, {
    by,
    chat: question.chat,
    text: textFrom(scene),
    root: question.origin,
    isBroadcast: false,
    cause: null,
    mentions: [],
    file: null,
  });
}

async function yesToSomethingElse(scene: Scene) {
  const { place, random } = scene;
  const { bob, claude, codex, cursor, room } = place;
  const asker = random.pick([bob, cursor]) ?? bob;
  const [asked, other] = random.chance(0.5) ? [claude, codex] : [codex, claude];
  const newest = (now: Scene) =>
    now.rows.questions.findLast(
      (question) => question.ai === asked.id && question.asker === asker.id,
    );
  const call = {
    chat: room,
    root: null,
    isBroadcast: false,
    cause: null,
    mentions: [],
    file: null,
  };
  scene.plan.push(
    async (now) => {
      const said = { ...call, by: asker, text: "Is it green?" };
      return `${tell(now, said)}: ${await send(now, now.newId(), said)}`;
    },
    (now) =>
      writeCall(now, {
        ...call,
        by: other,
        text: textFrom(now),
        cause:
          now.rows.messages.findLast(({ text }) => text === "Is it green?")
            ?.id ?? null,
      }),
    sayYesToEach,
    async (now) => {
      const question = newest(now);
      if (question === undefined) return null;
      await endTimeOf(now, question.id);
      return `the time of ${numberOf(now, question.origin)} ends`;
    },
    (now) =>
      writeCall(now, {
        ...call,
        by: random.pick([claude, codex]) ?? codex,
        text: textFrom(now),
        mentions: [asker.id],
      }),
  );
  const result = await as(
    scene,
    asker,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${room}::uuid, ${asked.id}::uuid,
        'Is it so?', 'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `${nameOf(scene, asker.id)} asks ${nameOf(scene, asked.id)}: ${outcomeOf(result)}`;
}

async function writeWhileAskerIsAway(scene: Scene) {
  const { place, random, rows } = scene;
  const { bob, claude, codex, cursor, room } = place;
  const isHere = (id: string) =>
    rows.members.some((member) => member.chat === room && member.id === id);
  if (!isHere(bob.id) || !isHere(cursor.id)) return null;
  const write: Take = (now) =>
    writeCall(now, {
      by: random.pick([claude, codex]) ?? claude,
      chat: room,
      text: textFrom(now),
      root: null,
      isBroadcast: false,
      cause: null,
      mentions: [cursor.id],
      file: null,
    });
  scene.plan.push(
    bobLeavesOrReturns,
    write,
    sayYesToEach,
    async (now) => {
      const question = now.rows.questions.findLast(
        ({ ai, asker }) => ai === claude.id && asker === bob.id,
      );
      if (question === undefined) return null;
      await endTimeOf(now, question.id);
      return `the time of ${numberOf(now, question.origin)} ends`;
    },
    write,
    sayYesToEach,
    write,
    bobLeavesOrReturns,
  );
  const result = await as(
    scene,
    bob,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${room}::uuid, ${claude.id}::uuid,
        'Is it so?', 'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `Bob asks Claude: ${outcomeOf(result)}`;
}

async function answerInBetween(scene: Scene) {
  const { place, random, rows } = scene;
  const { bob, claude, codex, cursor, room } = place;
  const isAskedByBob = rows.questions.some(
    ({ ai, asker, chat, endedAgo }) =>
      chat === room &&
      endedAgo === null &&
      [claude.id, codex.id].includes(ai) &&
      [bob.id, cursor.id].includes(asker),
  );
  if (!isAskedByBob) return null;
  const by = random.pick([bob, cursor]) ?? bob;
  const ownQuestion = (now: Scene) =>
    now.rows.questions.findLast(
      ({ ai, asker }) => ai === codex.id && asker === claude.id,
    );
  const writeThere =
    (writer: Somebody, text: string | null): Take =>
    async (now) => {
      const root = ownQuestion(now)?.origin ?? null;
      if (root === null) return null;
      const call: Call = {
        by: writer,
        chat: room,
        text: text ?? textFrom(now),
        root,
        isBroadcast: false,
        cause: null,
        mentions: [],
        file: null,
      };
      return text === null
        ? await writeCall(now, call)
        : `${tell(now, call)}: ${await send(now, now.newId(), call)}`;
    };
  scene.plan.push(
    writeThere(by, "What can you pay?"),
    async (now) => {
      const question = ownQuestion(now);
      if (question === undefined) return null;
      const result = await as(
        now,
        codex,
        (sp) => sp<Outcome[]>`
          select outcome from private.answer_or_replace_in_tx(
            ${question.id}::uuid, 'unknown', null, null, '[]'::jsonb, '{}'::text[], null, ${now.newId()}, false)`,
      );
      return `Codex answers ${numberOf(now, question.origin)} with unknown: ${outcomeOf(result)}`;
    },
    writeThere(claude, null),
  );
  const asked = await as(
    scene,
    claude,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${room}::uuid, ${codex.id}::uuid,
        'Is it so?', 'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${scene.newId()})`,
  );
  return `Claude asks Codex: ${outcomeOf(asked)}`;
}

async function endPermission(scene: Scene) {
  const permission = scene.random.pick(scene.rows.permissions);
  if (permission === undefined) return null;
  const result = await as(
    scene,
    scene.place.alice,
    (sp) => sp<Outcome[]>`
      select outcome from private.end_answer_permission_in_tx(${permission.id}::uuid)`,
  );
  return `Alice ends the permission for ${nameOf(scene, permission.guest)}: ${outcomeOf(result)}`;
}

async function joinGuest({ tx, place, random, rows }: Scene) {
  const { room, eli, workspaceId } = place;
  const said = rows.messages.filter(({ chat }) => chat === room);
  const first = random.pick(said.filter(({ root }) => root === null));
  if (
    first === undefined ||
    rows.members.some(({ chat, id }) => chat === room && id === eli.id)
  )
    return null;
  const [gone] = await tx`
    select 1 from public.contacts ct where ct.participant_id = ${eli.id} and (ct.status = 'revoked' or exists (
      select 1 from public.conversation_members cm where cm.conversation_id = ${room} and cm.participant_id = ct.participant_id))`;
  if (gone !== undefined) return null;
  const history =
    random.pick(["none", "authorised", "selected", "thread_only"]) ?? "none";
  const floor =
    history === "authorised"
      ? 0
      : Math.max(...said.map(({ sequence }) => sequence));
  const pinned = history === "thread_only" ? first.id : null;
  await tx`
    insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode,
      history_floor_sequence, pinned_thread_root_id)
    values (${workspaceId}, ${room}, ${eli.id}, 'guest', ${history}, ${floor}, ${pinned})`;
  if (history === "selected")
    await tx`
      insert into private.contact_history_selections (workspace_id, conversation_id, participant_id, root_message_id)
      values (${workspaceId}, ${room}, ${eli.id}, ${first.id})`;
  return `Eli joins with the history ${history}${history === "selected" || pinned !== null ? ` of #${first.sequence}` : ""}`;
}

const endTimeOf = (scene: Scene, questionId: string) =>
  withoutGuards(
    scene,
    (sp) => sp`
      update public.knowledge_requests set created_at = created_at - interval '2 hours',
          expires_at = clock_timestamp() where id = ${questionId}`,
  );

async function endQuestion(scene: Scene) {
  const question = scene.random.pick(
    scene.rows.questions.filter(({ endedAgo }) => endedAgo === null),
  );
  const asker = personOf(scene, question?.asker);
  if (question === undefined || asker === undefined) return null;
  if (scene.random.chance(0.5)) {
    await endTimeOf(scene, question.id);
    return `the time of ${numberOf(scene, question.origin)} ends`;
  }
  const result = await as(
    scene,
    asker,
    (sp) => sp<Outcome[]>`
      select outcome from private.cancel_knowledge_request_in_tx(${question.id}::uuid)`,
  );
  return `${nameOf(scene, asker.id)} cancels ${numberOf(scene, question.origin)}: ${outcomeOf(result)}`;
}

async function removeData(scene: Scene) {
  const message = scene.random.pick(
    scene.rows.messages.filter(({ kind }) => kind !== "message"),
  );
  if (message === undefined) return null;
  const result = await as(
    scene,
    scene.place.alice,
    (sp) => sp<Outcome[]>`
      select outcome from private.redact_correlated_message_in_tx(${message.id}::uuid, 'personal_data')`,
  );
  return `Alice removes the data of #${message.sequence}: ${outcomeOf(result)}`;
}

const wait =
  (days: number): Take =>
  async (scene) => {
    const { workspaceId } = scene.place;
    await withoutGuards(scene, async (sp) => {
      await sp`
        update public.messages set posted_at = posted_at - make_interval(days => ${days})
         where workspace_id = ${workspaceId}`;
      await sp`
        update public.knowledge_responses set created_at = created_at - make_interval(days => ${days})
         where workspace_id = ${workspaceId}`;
      await sp`
        update public.knowledge_requests set created_at = created_at - make_interval(days => ${days}),
            expires_at = expires_at - make_interval(days => ${days}),
            terminal_at = terminal_at - make_interval(days => ${days})
         where workspace_id = ${workspaceId}`;
      await sp`
        update private.pending_answers set created_at = created_at - make_interval(days => ${days}),
            expires_at = expires_at - make_interval(days => ${days}),
            decided_at = decided_at - make_interval(days => ${days})
         where workspace_id = ${workspaceId}`;
    });
    for (const texts of [scene.refusedTexts, scene.replacedTexts])
      for (const [key, age] of texts)
        if (age + days >= 7) texts.delete(key);
        else texts.set(key, age + days);
    return `${days} days pass`;
  };

export async function startScene(scene: Scene) {
  const { tx, place, random } = scene;
  const { alice, claude, dana, eli, room, workspaceId } = place;
  const told: string[] = [];
  if (random.chance(0.4)) {
    await tx`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${workspaceId}, ${room}, ${eli.id}, 'guest', 'authorised', 0)`;
    told.push("Eli is there from the start");
  }
  const guests = told.length === 0 ? [dana] : [dana, eli];
  for (const guest of [...guests, null]) {
    if (!random.chance(0.3)) continue;
    await tx`
      insert into private.answer_permissions (workspace_id, agent_participant_id, audience, conversation_id,
        guest_participant_id, granted_by_participant_id)
      values (${workspaceId}, ${claude.id}, ${guest === null ? "members" : "guest"}, ${room}, ${guest?.id ?? null}, ${alice.id})`;
    told.push(`Claude can answer ${nameOf(scene, guest?.id ?? null)}`);
  }
  return told;
}

export const STEPS: readonly Step[] = [
  { weight: 4, take: ask },
  { weight: 4, take: answer },
  { weight: 9, take: writeAsAi },
  { weight: 4, take: replyToQuestion },
  { weight: 2, take: replyUnderPermission },
  { weight: 2, take: tryAgainAfterNo },
  { weight: 1.5, take: writeRefusedWords },
  { weight: 1, take: answerWithRefusedWords },
  { weight: 2, take: tellAsker },
  { weight: 2, take: writeAgain },
  { weight: 6, take: writeAsPerson },
  { weight: 3, take: edit },
  { weight: 12, take: deleteMessage },
  { weight: 4, take: useAndDelete },
  { weight: 7, take: useFile },
  { weight: 2, take: addVersion },
  { weight: 6, take: decide },
  { weight: 3, take: endPermission },
  { weight: 1, take: joinGuest },
  { weight: 2, take: endQuestion },
  { weight: 1, take: removeData },
  { weight: 0.4, take: wait(8) },
  { weight: 0.7, take: wait(6) },
  { weight: 4, take: report },
  { weight: 0.8, take: bobLeavesOrReturns },
  { weight: 0.3, take: askManyTimes },
  { weight: 0.8, take: removeAi },
  { weight: 0.4, take: guestLeaves },
  { weight: 1, take: askAsSecondAi },
  { weight: 0.5, take: yesToSomethingElse },
  { weight: 0.5, take: answerInBetween },
  { weight: 0.5, take: writeWhileAskerIsAway },
];

export const GUEST_STEPS: readonly Step[] = [
  { weight: 4, take: ask },
  { weight: 5, take: answer },
  { weight: 3, take: replyToQuestion },
  { weight: 3, take: answerBesideReply },
  { weight: 3, take: endAccessOfGuest },
  { weight: 1, take: guestLeaves },
  { weight: 8, take: writeHeldWords },
  { weight: 4, take: removeAskerOfHeldText },
  { weight: 0.5, take: loseHeldMessage },
  { weight: 2, take: writeAsAi },
  { weight: 3, take: decide },
  { weight: 1, take: endPermission },
  { weight: 1, take: joinGuest },
  { weight: 1, take: endQuestion },
  { weight: 2, take: endTimeOfQuestion },
  { weight: 0.5, take: wait(6) },
  { weight: 0.3, take: wait(8) },
  { weight: 0.3, take: bobLeavesOrReturns },
];
