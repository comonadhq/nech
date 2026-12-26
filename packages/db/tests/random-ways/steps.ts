import { randomUUID } from "node:crypto";
import { contentOf, newestOf, refusedKey } from "./law";
import {
  as,
  outcomeOf,
  send,
  withoutGuards,
  type Call,
  type Outcome,
  type Scene,
  type Somebody,
} from "./scene";

const TEXTS = ["In January.", "On the 9th.", "Ask her.", "She is away."];

interface Step {
  readonly weight: number;
  readonly take: (scene: Scene) => Promise<string | null>;
}

const nameOf = ({ place }: Scene, id: string | null) =>
  (["Alice", "Bob", "Claude", "Codex", "Dana", "Eli"] as const).find(
    (_, index) =>
      [
        place.alice,
        place.bob,
        place.claude,
        place.codex,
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
    chat === place.room && random.chance(0.5)
      ? (random.pick([...rows.files, ...own, ...own])?.id ?? null)
      : null;
  return {
    by,
    chat,
    text: file !== null && random.chance(0.5) ? null : textFrom(scene),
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
  const { alice, bob, claude, codex, dana, eli } = place;
  const asker = pickPresent(scene, [dana, dana, eli, bob, bob, alice, codex]);
  const isDirect = asker === bob && random.chance(0.4);
  const result = await as(
    scene,
    asker,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(
        ${isDirect ? place.directChat : place.room}::uuid, ${claude.id}::uuid, 'When is she away?',
        'Plan the visit', '{}'::text[], true, true, 'none', 3600, ${randomUUID()})`,
  );
  return `${nameOf(scene, asker.id)} asks Claude${isDirect ? " in the direct chat" : ""}: ${outcomeOf(result)}`;
}

async function askAsSecondAi(scene: Scene) {
  const { alice, codex, room } = scene.place;
  const result = await as(
    scene,
    codex,
    (sp) => sp<Outcome[]>`
      select outcome from private.ask_knowledge_in_tx(${room}::uuid, ${alice.id}::uuid, 'Is it done?', 'Go on',
        '{}'::text[], true, true, 'none', 3600, ${randomUUID()})`,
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
               'none', 3600, ${randomUUID()} || n::text) asked`,
        ),
      ),
    );
  }
  return `Claude asks Alice 52 questions: ${results.join(", ")}`;
}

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
  const result = await as(
    scene,
    place.claude,
    (sp) => sp<Outcome[]>`
      select outcome from private.answer_knowledge_request_in_tx(
        ${question.id}::uuid, ${outcome}, ${text}, ${note},
        ${file === undefined ? "[]" : sourceOf(file.id)}::text::jsonb, '{}'::text[], null, ${randomUUID()})`,
  );
  return `Claude answers ${numberOf(scene, question.origin)} with ${outcome} "${text ?? note ?? ""}"${file === undefined ? "" : ` from ${nameOfFile(scene, file.id)}`}: ${outcomeOf(result)}`;
}

async function writeAsAi(scene: Scene) {
  const { claude, codex } = scene.place;
  const call = newCall(scene, scene.random.chance(0.8) ? claude : codex);
  const key = `${scene.random.chance(0.05) ? "share-notice:" : ""}${randomUUID()}`;
  scene.calls.push({ key, call });
  return `${tell(scene, call)}: ${await send(scene, key, call)}`;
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
  const { alice, bob, dana, eli } = scene.place;
  const by = pickPresent(scene, [dana, dana, eli, bob, alice]);
  const said = newCall(scene, by);
  const call = said.text === null ? said : { ...said, text: "Any news?" };
  return `${tell(scene, call)}: ${await send(scene, randomUUID(), call)}`;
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

async function deleteMessage(scene: Scene) {
  const live = scene.rows.messages.filter(
    ({ kind, isDeleted }) => kind === "message" && !isDeleted,
  );
  const withOwnFile = live.filter(({ by, files }) =>
    scene.rows.files.some((file) => file.by === by && files?.includes(file.id)),
  );
  const message = scene.random.pick(
    withOwnFile.length > 0 && scene.random.chance(0.8) ? withOwnFile : live,
  );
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

const USES = ["fact", "approval", "handoff", "answer", "answer"] as const;

async function answerFromFile(scene: Scene, version: string) {
  const { alice, bob, room } = scene.place;
  const asked = await as(
    scene,
    bob,
    (sp) => sp<(Outcome & { readonly id: string })[]>`
      select outcome, knowledge_request_id as id
        from private.ask_knowledge_in_tx(${room}::uuid, ${alice.id}::uuid, 'Which sign?', 'Print it',
          '{}'::text[], true, true, 'none', 3600, ${randomUUID()})`,
  );
  if (typeof asked === "string" || asked.outcome !== "ok") return asked;
  return as(
    scene,
    alice,
    (sp) => sp<Outcome[]>`
      select outcome from private.answer_knowledge_request_in_tx(
        ${asked.id}::uuid, 'answered', 'This one.', null, ${sourceOf(version)}::text::jsonb, '{}'::text[], null,
        ${randomUUID()})`,
  );
}

async function useFile(scene: Scene) {
  const { alice, bob, room } = scene.place;
  const file = scene.random.pick(scene.rows.files);
  const use = scene.random.pick(USES);
  if (file === undefined || use === undefined) return null;
  const { artefact, id: version } = file;
  if (use === "answer")
    return `Alice answers Bob from ${nameOfFile(scene, version)}: ${outcomeOf(await answerFromFile(scene, version))}`;
  const result = await as(scene, bob, (sp) => {
    switch (use) {
      case "fact":
        return sp<Outcome[]>`
          select outcome from private.create_memory_in_tx('personal', null, 'fact', 'active', 'The sign', null, null,
            '{}', '{}', ${sourceOf(version)}::text::jsonb, null, ${randomUUID()})`;
      case "approval":
        return sp<Outcome[]>`
          select outcome from private.request_approval_in_tx(${room}::uuid, ${alice.id}::uuid, 'publish', '{}',
            ${"a".repeat(64)}, 'Publish', 'Everybody sees it', ${randomUUID()}, ${version}::uuid, ${"a".repeat(64)})`;
      case "handoff":
        return sp<Outcome[]>`
          select outcome from private.create_handoff_in_tx(${room}::uuid, ${alice.id}::uuid, null, 'The sign', 'Print it',
            'It is done', 'A printed sign', '[]', '[]', '[]', '[]', jsonb_build_array(jsonb_build_object(
              'itemKind', 'artefact_version', 'sourceConversationId', ${room}::uuid, 'artefactId', ${artefact}::uuid,
              'artefactVersionId', ${version}::uuid)), ${randomUUID()})`;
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
  const id = randomUUID();
  await tx`
    insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number,
      uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket,
      storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
    select ${id}, workspace_id, conversation_id, artefact_id, version_number + 1, ${by}, filename, declared_mime_type,
        detected_mime_type, size_bytes, sha256, storage_bucket, concat_ws('/', workspace_id, artefact_id, ${id}::text), 'clean', now(),
        ${randomUUID()}, payload_hash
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

async function decide(scene: Scene) {
  const { place, random } = scene;
  const isAnswer = random.chance(0.5);
  const list = await as(scene, place.alice, async (sp) => {
    const items = isAnswer
      ? await sp<WaitingText[]>`
          select pending_answer_id as id, conversation_id as chat, answer, seen_key as seen
            from private.list_pending_answers_in_tx(50)`
      : await sp<WaitingText[]>`
          select pending_answer_id as id, conversation_id as chat, answer, seen_key as seen
            from private.list_pending_messages_in_tx(50)`;
    return [{ outcome: "ok", items: [...items] }];
  });
  const item = typeof list === "string" ? undefined : random.pick(list.items);
  if (item === undefined) return null;
  const files = scene.rows.decisions.find(({ id }) => id === item.id)?.files;
  const content = contentOf({ text: item.answer, files: files ?? null });
  const isYes = random.chance(0.7);
  const decision = isYes ? "send" : "refuse";
  const changed = isYes && random.chance(0.3) ? textFrom(scene) : null;
  const always =
    isYes && random.chance(0.4)
      ? (random.pick(["chat", "chat", "workspace"]) ?? null)
      : null;
  const result = outcomeOf(
    await as(scene, place.alice, (sp) =>
      isAnswer
        ? sp<Outcome[]>`
            select outcome from private.decide_pending_answer_in_tx(
              ${item.id}::uuid, ${decision}, ${changed}, ${always}, ${item.seen}, ${randomUUID()})`
        : sp<Outcome[]>`
            select outcome from private.decide_pending_message_in_tx(
              ${item.id}::uuid, ${decision}, ${changed}, ${always}, ${item.seen}, ${randomUUID()})`,
    ),
  );
  if (result === "ok" && isYes)
    scene.approvedTexts.set(item.id, changed ?? content);
  if (result === "ok" && !isYes)
    scene.refusedTexts.add(refusedKey(item.chat, content));
  return [
    `Alice says ${isYes ? "yes" : "no"} to "${content}"`,
    changed === null ? "" : `and changes it to "${changed}"`,
    always === null ? "" : `and always for the ${always}`,
    result,
  ]
    .filter((part) => part !== "")
    .join(", ");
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

async function endQuestion(scene: Scene) {
  const question = scene.random.pick(
    scene.rows.questions.filter(({ endedAgo }) => endedAgo === null),
  );
  const asker = personOf(scene, question?.asker);
  if (question === undefined || asker === undefined) return null;
  if (scene.random.chance(0.5)) {
    await withoutGuards(
      scene,
      (sp) => sp`
        update public.knowledge_requests set created_at = created_at - interval '2 hours',
            expires_at = clock_timestamp() - interval '1 millisecond' where id = ${question.id}`,
    );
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

async function waitEightDays(scene: Scene) {
  await withoutGuards(
    scene,
    (sp) => sp`
      with questions as (
        update public.knowledge_requests set created_at = created_at - interval '8 days',
            expires_at = expires_at - interval '8 days', terminal_at = terminal_at - interval '8 days'
         where workspace_id = ${scene.place.workspaceId})
      update private.pending_answers set created_at = created_at - interval '8 days',
          expires_at = expires_at - interval '8 days', decided_at = decided_at - interval '8 days'
       where workspace_id = ${scene.place.workspaceId}`,
  );
  scene.refusedTexts.clear();
  return "eight days pass";
}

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
  { weight: 2, take: writeAgain },
  { weight: 6, take: writeAsPerson },
  { weight: 3, take: edit },
  { weight: 6, take: deleteMessage },
  { weight: 5, take: useFile },
  { weight: 2, take: addVersion },
  { weight: 6, take: decide },
  { weight: 3, take: endPermission },
  { weight: 1, take: joinGuest },
  { weight: 1, take: endQuestion },
  { weight: 1, take: removeData },
  { weight: 0.4, take: waitEightDays },
  { weight: 0.3, take: askManyTimes },
  { weight: 1, take: askAsSecondAi },
];
