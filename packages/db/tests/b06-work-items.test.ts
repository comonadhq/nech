import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { parseMessageId, parseParticipantId } from "@nech/auth";
import {
  createRlsDb,
  listSharedChatsInTx,
  listWaitingItemFacts,
  readWorkInTx,
  readWorkItemInTx,
  readWorkLinesInTx,
  withRlsTransaction,
  type RlsDb,
  type WorkItemDetailRecord,
} from "@nech/db";
import {
  findWorkLines,
  openWorkItem,
  selectWaitingItems,
  selectWorkItems,
  toReadWorkWireRecord,
  WORK_GROUPS,
  type WorkGroup,
  type WorkPage,
  type WorkQuery,
} from "@nech/domain";
import postgres from "postgres";
import { ADMIN_URL, RUNTIME_URL } from "./test-env";
import {
  buildWorkWorld,
  MINUTE,
  must,
  type NewItem,
  type WorkWorld,
} from "./work-world";

const REQUEST_STATES = [
  ["requested", null, "needs_you"],
  ["accepted", null, "in_progress"],
  ["needs_input", "requester", "waits_for_others"],
  ["needs_input", "assignee", "needs_you"],
  ["submitted", null, "waits_for_others"],
  ["completed", null, "finished"],
  ["declined", null, "closed"],
  ["failed", null, "closed"],
  ["cancelled", null, "closed"],
  ["expired", null, "closed"],
] as const;
const HANDOFF_STATES = [
  ["open", "needs_you"],
  ["accepted", "in_progress"],
  ["needs_clarification", "waits_for_others"],
  ["returned", "waits_for_others"],
  ["completed", "finished"],
  ["declined", "closed"],
  ["cancelled", "closed"],
] as const;

const allRows = (rows: number): WorkQuery["windows"] => ({
  needs_you: rows,
  in_progress: rows,
  silent: rows,
  waits_for_others: rows,
  not_started: rows,
  finished: rows,
  closed: rows,
});
const EVERYTHING: WorkQuery = { windows: allRows(1_000) };
const TO_ALICE = { chat: "states", starter: "bob", holder: "alice" } as const;

describe("one list of Requests and Handoffs", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  let db: RlsDb;
  let world: WorkWorld;
  const request = (
    item: Partial<NewItem> & {
      readonly title: string;
      readonly status: string;
    },
  ) => world.addRequest({ ...TO_ALICE, ...item });
  const handoff = (
    item: Partial<NewItem> & {
      readonly title: string;
      readonly status: string;
      readonly holder?: string;
    },
  ) => world.addHandoff({ ...TO_ALICE, ...item });

  async function readAs(
    name: string,
    query: Partial<WorkQuery>,
    maxOpenItems?: number,
  ): Promise<WorkPage> {
    const principal = world.principalOf(name);
    const wanted = { ...EVERYTHING, ...query };
    const snapshot = must(
      await withRlsTransaction(
        db,
        principal,
        (tx) => readWorkInTx(tx, principal, wanted, maxOpenItems),
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
    );
    return selectWorkItems(snapshot, wanted, {
      participantId: principal.participantId,
      observedAt: new Date(),
    });
  }
  const openAs = (
    name: string,
    kind: "request" | "handoff",
    itemId: string,
  ) => {
    const principal = world.principalOf(name);
    return withRlsTransaction(db, principal, (tx) =>
      readWorkItemInTx(tx, principal, { kind, itemId }),
    );
  };
  const openEachAs = async (
    name: string,
    refs: readonly {
      readonly kind: "request" | "handoff";
      readonly itemId: string;
    }[],
  ) => {
    const principal = world.principalOf(name);
    return must(
      await withRlsTransaction(db, principal, async (tx) => {
        const details: WorkItemDetailRecord[] = [];
        for (const { kind, itemId } of refs) {
          const detail = await readWorkItemInTx(tx, principal, {
            kind,
            itemId,
          });
          if (!detail.ok) return detail;
          details.push(detail.value);
        }
        return { ok: true, value: details };
      }),
    );
  };
  const titlesOf = (page: WorkPage, group?: WorkGroup) =>
    page.groups
      .filter((entry) => group === undefined || entry.group === group)
      .flatMap(({ rows }) => rows.map(({ title }) => title));

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 4 });
    world = await buildWorkWorld(admin, db, {
      people: [
        ["alice", "member"],
        ["bob", "member"],
        ["carol", "member"],
        ["olivia", "owner"],
      ],
      ais: [
        ["codex", "carol"],
        ["gone", "alice"],
        ["leaver", "alice"],
        ["went", "carol"],
      ],
      chats: [
        ["states", "public_channel", ["alice", "bob", "codex"]],
        ["windows", "public_channel", ["alice", "bob"]],
        ["home", "public_channel", ["alice", "bob", "gone"]],
        ["filters", "public_channel", ["alice", "bob", "codex"]],
        ["leases", "public_channel", ["alice", "bob", "codex"]],
        ["secret", "private_channel", ["bob", "codex"]],
        ["archived", "private_channel", ["alice", "bob"]],
        ["direct", "dm", ["alice", "gone"]],
        ["busy", "public_channel", ["alice", "bob", "codex"]],
        ["lines", "public_channel", ["alice", "bob"]],
        ["left", "public_channel", ["alice", "bob", "codex", "gone", "leaver"]],
        ["went", "public_channel", ["alice", "bob", "went"]],
      ],
    });
  }, 60_000);

  afterAll(async () => {
    await world.endEachItem();
    await db.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b06-one-group-read] each readable item is in exactly one group, and each count is the number of its items", async () => {
    const expected = new Map<WorkGroup, string[]>(
      WORK_GROUPS.map((group) => [group, []]),
    );
    for (const [status, awaiting, group] of REQUEST_STATES) {
      const title = `request ${status} ${awaiting}`;
      await request({ title, status, awaiting });
      expected.get(group)?.push(title);
    }
    for (const [status, group] of HANDOFF_STATES) {
      const title = `handoff ${status}`;
      await handoff({ title, status });
      expected.get(group)?.push(title);
    }
    const page = await readAs("alice", {
      conversationId: world.chat("states"),
    });
    for (const { group, count, rows } of page.groups) {
      expect({
        group,
        titles: rows.map(({ title }) => title).toSorted(),
      }).toEqual({ group, titles: expected.get(group)?.toSorted() ?? [] });
      expect({ group, count }).toEqual({ group, count: rows.length });
    }
    expect(page.stateCounts).toEqual({
      needs_you: 3,
      in_progress: 2,
      silent: 0,
      waits_for_others: 4,
      not_started: 0,
      finished: 2,
      closed: 6,
      declined: 2,
      failed: 1,
      cancelled: 2,
      expired: 1,
    });
  });

  test("[control:b06-lines] each row shows the question, the result or the reason of its last step, and no text of a different step", async () => {
    const step = (action: string, text: string | null) => ({
      chat: "lines",
      lastStep: { action, text },
    });
    const returned = {
      title: "sent back",
      status: "needs_input",
      awaiting: "assignee",
      ...step("return", "Use the prices of this year"),
    } as const;
    await world.addTransition(
      await request({
        title: "asked",
        status: "needs_input",
        awaiting: "requester",
        ...step("ask_input", "An old question"),
      }),
      { ...TO_ALICE, chat: "lines" },
      {
        seq: 2,
        action: "ask_input",
        from: "accepted",
        to: "needs_input",
        awaitingAfter: "requester",
        at: new Date(),
        note: "\n\n  Which offer do you want?\nBoth are good.",
      },
    );
    await world.addResponse(
      await request(returned),
      { ...TO_ALICE, chat: "lines" },
      1,
      "86 prices",
    );
    const second = await request({
      title: "result",
      status: "submitted",
      ...step("respond", "First try"),
    });
    await world.addResponse(
      second,
      { ...TO_ALICE, chat: "lines" },
      2,
      "Three couriers, from 19 pounds",
    );
    await request({
      title: "declined",
      status: "declined",
      ...step("decline", "No time this week"),
    });
    await request({
      title: "no reason",
      status: "cancelled",
      ...step("cancel", null),
    });
    await request({
      title: "answered",
      status: "accepted",
      ...step("provide_input", "Take the cheaper one"),
    });
    const askedTwice = await handoff({
      title: "handoff asked",
      status: "needs_clarification",
      ...step("ask_clarification", "An old question"),
    });
    await admin`insert into public.handoff_transitions
      (workspace_id, conversation_id, handoff_id, actor_participant_id, action, from_status, to_status, note, message_id, idempotency_key, payload_hash, created_at)
      select workspace_id, conversation_id, handoff_id, actor_participant_id, action, from_status, to_status, 'Which photos?', message_id, ${randomUUID()}, payload_hash, created_at + interval '1 second'
      from public.handoff_transitions where handoff_id = ${askedTwice}`;
    await request({
      title: "redacted result",
      status: "submitted",
      ...step("respond", "[redacted]"),
    });
    await handoff({
      title: "redacted handoff result",
      status: "completed",
      ...step("return_result", "[redacted]"),
    });
    await handoff({
      title: "handoff result",
      status: "completed",
      ...step("return_result", "Twelve photos are ready"),
    });
    const lineTextsAs = async (name: string) => {
      const page = await readAs(name, { conversationId: world.chat("lines") });
      const principal = world.principalOf(name);
      const lineTexts = must(
        await withRlsTransaction(db, principal, (tx) =>
          readWorkLinesInTx(tx, principal, findWorkLines(page)),
        ),
      );
      return { page, lineTexts };
    };
    const answer = await lineTextsAs("alice");
    expect(
      Object.fromEntries(
        toReadWorkWireRecord(answer).groups.flatMap(({ rows }) =>
          rows.map(({ title, line }) => [title, line]),
        ),
      ),
    ).toEqual({
      asked: { kind: "question", text: "Which offer do you want?" },
      "sent back": { kind: "changes", text: "Use the prices of this year" },
      result: { kind: "result", text: "Three couriers, from 19 pounds" },
      declined: { kind: "reason", text: "No time this week" },
      "no reason": null,
      answered: null,
      "redacted result": null,
      "redacted handoff result": null,
      "handoff asked": { kind: "question", text: "Which photos?" },
      "handoff result": { kind: "result", text: "Twelve photos are ready" },
    });
    const carol = world.principalOf("carol");
    expect(
      must(
        await withRlsTransaction(db, carol, (tx) =>
          readWorkLinesInTx(tx, carol, findWorkLines(answer.page)),
        ),
      ).size,
    ).toBe(0);
  });

  test("[control:b06-outsider] a person outside the chat gets no row, no count and no name, and cannot open the item", async () => {
    const itemId = await request({ title: "outside", status: "requested" });
    for (const outsider of ["carol", "olivia"]) {
      const page = await readAs(outsider, {});
      expect(titlesOf(page)).toEqual([]);
      expect(Object.values(page.stateCounts)).toEqual(Array(11).fill(0));
      expect(Object.values(page.numbers)).toEqual([0, 0, 0, 0]);
      const refused = await openAs(outsider, "request", itemId);
      expect(refused.ok).toBe(false);
      expect(refused).toEqual(await openAs(outsider, "request", randomUUID()));
      expect(await openAs(outsider, "handoff", itemId)).toEqual(
        await openAs(outsider, "handoff", randomUUID()),
      );
    }
  });

  test("[control:b06-window-is-prefix-read] after changes, each window is the start of the ordered group", async () => {
    const at = (minutesAgo: number, millis = 0) =>
      new Date(Date.UTC(2026, 11, 25, 12) - minutesAgo * MINUTE + millis);
    const ids: string[] = [];
    for (let n = 0; n < 24; n += 1) {
      const add = n % 2 === 0 ? request : handoff;
      const status = n % 2 === 0 ? "requested" : "open";
      ids.push(
        await add({
          title: `w${n}`,
          status: n % 3 === 0 ? "completed" : status,
          chat: "windows",
          changedAt: at(Math.floor(n / 4)),
        }),
      );
    }
    const readOrder = async () => {
      const rows = await admin<
        { title: string; group: WorkGroup; at: number; id: string }[]
      >`
        select title, id, floor(extract(epoch from changed_at) * 1000)::float8 as at,
          case when status = 'completed' then 'finished' else 'needs_you' end as group
        from (select id, title, status, coalesce(terminal_at, updated_at) as changed_at from public.requests where conversation_id = ${world.chat("windows")}
          union all select id, title, status, coalesce(closed_at, updated_at) from public.handoffs where conversation_id = ${world.chat("windows")}) item`;
      return rows.toSorted(
        (a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
      );
    };
    const expectPrefixes = async () => {
      const ordered = await readOrder();
      for (const size of [0, 1, 5, 1_000]) {
        const page = await readAs("alice", {
          conversationId: world.chat("windows"),
          windows: allRows(size),
        });
        for (const group of ["needs_you", "finished"] as const) {
          const wanted = ordered.filter((row) => row.group === group);
          expect({ size, group, titles: titlesOf(page, group) }).toEqual({
            size,
            group,
            titles: wanted.slice(0, size).map(({ title }) => title),
          });
          expect(page.stateCounts[group]).toBe(wanted.length);
        }
      }
    };
    await expectPrefixes();
    const [smaller = "", larger = ""] = ids
      .filter((_, n) => n === 2 || n === 4)
      .toSorted();
    for (const [id, microseconds] of [
      [smaller, 300],
      [larger, 0],
    ] as const)
      await admin`update public.requests set status = 'completed',
          terminal_at = ${at(0, 1)}::timestamptz + make_interval(secs => ${microseconds} / 1e6)
        where id = ${id}`;
    await admin`update public.requests set updated_at = ${at(-1)} where conversation_id = ${world.chat("windows")} and status = 'requested' and title = 'w14'`;
    await expectPrefixes();
  });

  test("[control:b06-lease-renewal] the renewal of a Claim Lease does not move an item, and a transition does", async () => {
    const lease = new Date(Date.now() + 10 * MINUTE);
    const id = await request({
      title: "renewed",
      status: "accepted",
      chat: "leases",
      starter: "alice",
      holder: "codex",
      changedAt: new Date(Date.now() - 30 * MINUTE),
      isPool: true,
      leaseExpiresAt: lease,
    });
    await request({
      title: "newer",
      status: "accepted",
      chat: "leases",
      starter: "alice",
      holder: "codex",
      changedAt: new Date(Date.now() - 20 * MINUTE),
    });
    await admin`update public.requests set claim_lease_expires_at = ${new Date(Date.now() + 20 * MINUTE)}, updated_at = now() where id = ${id}`;
    const inProgress = async () =>
      titlesOf(
        await readAs("alice", {
          conversationId: world.chat("leases"),
          state: "in_progress",
        }),
      );
    expect(await inProgress()).toEqual(["newer", "renewed"]);
    await world.addTransition(
      id,
      { chat: "leases", starter: "alice" },
      {
        seq: 2,
        action: "provide_input",
        from: "needs_input",
        to: "accepted",
        at: new Date(),
      },
    );
    await admin`update public.requests set transition_count = 2 where id = ${id}`;
    expect(await inProgress()).toEqual(["renewed", "newer"]);
  });

  test("[control:b06-filters] each filter leaves the items that it names, and a colleague sees only the items that both can read", async () => {
    const pool = {
      holder: null,
      isPool: true,
      status: "requested",
      chat: "filters",
      starter: "alice",
    } as const;
    await request({ ...pool, title: "pool sql", needs: ["sql"] });
    await request({ ...pool, title: "pool cobol", needs: ["cobol"] });
    await request({
      title: "for codex",
      status: "requested",
      chat: "filters",
      starter: "alice",
      holder: "codex",
    });
    await handoff({
      title: "to codex",
      status: "open",
      chat: "filters",
      starter: "alice",
      holder: "codex",
    });
    await request({
      title: "secret for codex",
      status: "requested",
      chat: "secret",
      starter: "bob",
      holder: "codex",
    });
    await handoff({
      title: "ended",
      status: "cancelled",
      chat: "filters",
      starter: "bob",
      holder: "alice",
    });
    await handoff({
      title: "refused",
      status: "declined",
      chat: "filters",
      starter: "alice",
      holder: "bob",
    });
    const codex = world.person("codex");
    const inFilters = { conversationId: world.chat("filters") };
    const read = async (query: Partial<WorkQuery>) =>
      titlesOf(await readAs("alice", { ...inFilters, ...query })).toSorted();
    expect(
      await read({ show: { by: "waiting", participantId: codex } }),
    ).toEqual(["for codex", "to codex"]);
    expect(await read({ show: { by: "open" } })).toEqual([
      "pool cobol",
      "pool sql",
    ]);
    expect(await read({ show: { by: "fits", participantId: codex } })).toEqual([
      "pool sql",
    ]);
    expect(await read({ kind: "handoff", holderParticipantId: codex })).toEqual(
      ["to codex"],
    );
    expect(await read({ holderParticipantId: codex })).toEqual([
      "for codex",
      "to codex",
    ]);
    expect(await read({ state: "cancelled" })).toEqual(["ended"]);
    expect(await read({ state: "closed" })).toEqual(["ended", "refused"]);
    expect(await read({ starterParticipantId: world.person("bob") })).toEqual([
      "ended",
    ]);
    const waitingOnCodex = {
      show: { by: "waiting", participantId: codex },
    } as const;
    expect(titlesOf(await readAs("alice", waitingOnCodex)).toSorted()).toEqual([
      "for codex",
      "to codex",
    ]);
    expect(titlesOf(await readAs("bob", waitingOnCodex)).toSorted()).toEqual([
      "for codex",
      "secret for codex",
      "to codex",
    ]);
  });

  test("[control:b06-equals-home] Work and Needs you name the same Requests and Handoffs for each person", async () => {
    await admin`update public.conversations set archived_at = now() where id = ${world.chat("archived")}`;
    await admin`update public.participants set revoked_at = now() where id = ${world.person("gone")}`;
    const soon = new Date(Date.now() + 10 * MINUTE);
    const past = new Date(Date.now() - MINUTE);
    const sidesOf = {
      home: [
        ["alice", "bob"],
        ["bob", "alice"],
        ["gone", "alice"],
        ["bob", "gone"],
      ],
      archived: [
        ["alice", "bob"],
        ["bob", "alice"],
      ],
      direct: [
        ["alice", "gone"],
        ["gone", "alice"],
      ],
    } as const;
    const made: Promise<string>[] = [];
    for (const chat of ["home", "archived", "direct"] as const)
      for (const [starter, holder] of sidesOf[chat]) {
        const sides = { chat, starter, holder };
        for (const [status, awaiting] of REQUEST_STATES) {
          const item = {
            ...sides,
            title: `r ${status} ${awaiting}`,
            status,
            awaiting,
          };
          made.push(request(item), request({ ...item, expiresAt: past }));
          if (
            status === "accepted" ||
            (status === "needs_input" && awaiting === "assignee")
          )
            for (const leaseExpiresAt of [soon, past])
              made.push(
                request({
                  ...item,
                  title: `lease ${item.title}`,
                  isPool: true,
                  leaseExpiresAt,
                }),
              );
        }
        for (const [status] of HANDOFF_STATES)
          made.push(handoff({ ...sides, title: `h ${status}`, status }));
      }
    await Promise.all(made);
    for (const viewer of ["alice", "bob"]) {
      const { participantId } = world.principalOf(viewer);
      const { facts } = must(
        await listWaitingItemFacts(db, world.principalOf(viewer)),
      );
      const onHome = selectWaitingItems(facts, {
        participantId,
        observedAt: new Date(),
      }).map(({ itemId }) => itemId);
      const inWork = await readAs(viewer, {
        show: { by: "waiting", participantId },
      });
      const ids = inWork.groups.flatMap(({ rows }) =>
        rows.map(({ itemId }) => itemId),
      );
      expect(ids.toSorted()).toEqual(onHome.toSorted());
      expect(ids.length).toBeGreaterThan(5);
      expect(inWork.numbers.waiting).toBe(ids.length);
    }
  }, 60_000);

  test("[control:b06-open-item] an open item has its Thread, its actions and the rights of the viewer", async () => {
    const root = await world.say("states");
    const origin = await world.say("states", root);
    const item = { title: "opened", origin } as const;
    const requestId = await request({ ...item, status: "requested" });
    const handoffId = await handoff({ ...item, status: "open" });
    const open = async (
      name: string,
      kind: "request" | "handoff",
      itemId: string,
    ) =>
      openWorkItem(must(await openAs(name, kind, itemId)), {
        participantId: world.person(name),
        observedAt: new Date(),
      });
    for (const [kind, itemId] of [
      ["request", requestId],
      ["handoff", handoffId],
    ] as const) {
      const opened = await open("alice", kind, itemId);
      expect(opened.origin).toEqual({
        messageId: must(parseMessageId(origin)),
        threadRootMessageId: must(parseMessageId(root)),
      });
      expect(opened.item.itemId).toBe(itemId);
      expect(opened.item.waitsForParticipantId).toBe(world.person("alice"));
      expect(opened.isWorkspaceWritable).toBe(true);
    }
    const allowed = async (name: string) =>
      (await open(name, "request", requestId)).actions
        .filter(({ refusal }) => refusal === null)
        .map(({ action }) => action);
    expect(await allowed("alice")).toEqual(["accept", "decline", "respond"]);
    expect(await allowed("bob")).toEqual(["cancel"]);
    await world.addMember("states", "olivia");
    expect(await allowed("olivia")).toEqual(["admin_cancel"]);
  });

  test("[control:b06-old-item-waits] an old item that waits for the person is in the list when there are more open items than one read can hold", async () => {
    const minutesAgo = (n: number) => new Date(Date.now() - n * MINUTE);
    const inBusy = { chat: "busy", status: "open" } as const;
    await handoff({ ...inBusy, title: "old", changedAt: minutesAgo(900) });
    for (let n = 0; n < 4; n += 1)
      await handoff({
        ...inBusy,
        title: `new ${n}`,
        holder: "codex",
        changedAt: minutesAgo(n),
      });
    const read = (query: Partial<WorkQuery>) =>
      readAs("alice", { conversationId: world.chat("busy"), ...query }, 3);
    const all = await read({});
    expect(titlesOf(all)).toEqual(["old", "new 0", "new 1"]);
    expect(all.hasMoreOpenItems).toBe(true);
    expect(all.numbers.waiting).toBe(1);
    const waitingOn = async (name: string) =>
      titlesOf(
        await read({
          show: { by: "waiting", participantId: world.person(name) },
        }),
      );
    expect(await waitingOn("alice")).toEqual(["old"]);
    expect(await waitingOn("codex")).toEqual(["new 0", "new 1", "new 2"]);
  });

  test("[control:b06-gone-side] an item waits for nobody when the side that must act is gone, and nobody claims for a requester who is gone", async () => {
    const inLeft = { chat: "left", starter: "bob" } as const;
    const claims = {
      chat: "left",
      status: "requested",
      holder: null,
      isPool: true,
    } as const;
    await handoff({
      ...inLeft,
      title: "to gone",
      status: "open",
      holder: "gone",
    });
    await request({
      ...inLeft,
      title: "request to gone",
      status: "requested",
      holder: "gone",
    });
    await request({ ...claims, title: "from gone", starter: "gone" });
    await request({ ...claims, title: "from leaver", starter: "leaver" });
    await request({ ...claims, title: "from bob", starter: "bob" });
    await admin`update public.participants set revoked_at = coalesce(revoked_at, now()) where id = ${world.person("gone")}`;
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where conversation_id = ${world.chat("left")} and participant_id = ${world.person("leaver")}`;
    const inChat = { conversationId: world.chat("left") };
    const page = await readAs("alice", inChat);
    const waitsFor = new Map(
      page.groups.flatMap(({ rows }) =>
        rows.map((row) => [row.title, row.waitsForParticipantId]),
      ),
    );
    expect(waitsFor.get("to gone")).toBeNull();
    expect(waitsFor.get("request to gone")).toBeNull();
    expect(page.numbers.openToClaim).toBe(1);
    expect(page.numbers.fits).toBe(1);
    expect(
      titlesOf(await readAs("alice", { ...inChat, show: { by: "open" } })),
    ).toEqual(["from bob"]);
  });

  test("[control:b06-row-equals-item] the button of a row is an allowed action of its open item, also after a side left the chat", async () => {
    const LATE = new Date(Date.now() - 60 * MINUTE);
    const kinds = [
      { status: "requested" },
      { status: "accepted", requiresReview: true },
      { status: "needs_input", awaiting: "requester" },
      { status: "needs_input", awaiting: "assignee" },
      { status: "submitted" },
      { status: "accepted", isPool: true, leaseExpiresAt: LATE },
    ] as const;
    const pairs = [
      ["went", "alice"],
      ["alice", "went"],
      ["went", "bob"],
      ["bob", "alice"],
    ] as const;
    const made = await Promise.all(
      pairs.flatMap(([starter, holder]) => {
        const sides = { chat: "went", starter, holder };
        return [
          ...kinds.map((kind, n) =>
            request({
              ...sides,
              ...kind,
              title: `${starter} to ${holder} ${n}`,
            }),
          ),
          ...["open", "accepted", "needs_clarification", "returned"].map(
            (status) =>
              handoff({
                ...sides,
                status,
                title: `${starter} to ${holder} ${status}`,
              }),
          ),
        ];
      }),
    );
    expect(made).toHaveLength(40);
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where conversation_id = ${world.chat("went")} and participant_id = ${world.person("went")}`;
    const differences: string[] = [];
    let buttons = 0;
    const reads = await Promise.all(
      ["alice", "bob"].map(async (name) => {
        const page = await readAs(name, { conversationId: world.chat("went") });
        const rows = page.groups.flatMap((group) => group.rows);
        return { name, page, rows, details: await openEachAs(name, rows) };
      }),
    );
    for (const { name, page, rows, details } of reads) {
      const { participantId } = world.principalOf(name);
      expect(rows).toHaveLength(made.length);
      expect(details).toHaveLength(made.length);
      for (const [n, detail] of details.entries()) {
        const row = rows[n];
        if (row === undefined) throw new Error("no row for an open item");
        const { item, actions } = openWorkItem(detail, {
          participantId,
          observedAt: page.observedAt,
        });
        if (row.nextAction !== null) buttons += 1;
        const isOffered =
          row.nextAction === null ||
          actions.some(
            ({ action, refusal }) =>
              action === row.nextAction && refusal === null,
          );
        const isMine =
          row.starter.participantId === participantId ||
          row.holder?.participantId === participantId;
        const isEqual =
          item.waitsForParticipantId === row.waitsForParticipantId &&
          item.goneSide === row.goneSide;
        if (!isOffered || item.group !== row.group || (isMine && !isEqual))
          differences.push(`${name}: ${row.title}, ${row.nextAction}`);
      }
    }
    expect(differences).toEqual([]);
    expect(buttons).toBeGreaterThan(20);
  });

  test("[control:b06-blocked-guest] a blocked guest shares no chat, so the dialog offers none", async () => {
    const guest = must(parseParticipantId(randomUUID()));
    await admin`insert into public.participants ${admin({ id: guest, workspace_id: world.ws, kind: "external_contact", role: "contact", display_name: "Guest", handle: "guest" })}`;
    await admin`insert into public.contacts ${admin({ workspace_id: world.ws, participant_id: guest, external_identifier: "guest@example.test", scopes: ["messages:read"], status: "active", created_by_participant_id: world.person("alice") })}`;
    await admin`insert into public.conversation_members ${admin({ workspace_id: world.ws, conversation_id: world.chat("states"), participant_id: guest, role: "guest", history_mode: "none", history_floor_sequence: 0 })}`;
    const principal = world.principalOf("alice");
    const shared = async () =>
      must(
        await withRlsTransaction(db, principal, (tx) =>
          listSharedChatsInTx(tx, principal, guest),
        ),
      ).map(({ channelName }) => channelName);
    expect(await shared()).toEqual(["states"]);
    await admin`update public.contacts set status = 'blocked', blocked_at = now() where participant_id = ${guest}`;
    expect(await shared()).toEqual([]);
  });

  test("[control:b06-shared-chats] the dialog gets the open chats that both people are in", async () => {
    const sharedWith = async (viewer: string, other: string) => {
      const principal = world.principalOf(viewer);
      const chats = await withRlsTransaction(db, principal, (tx) =>
        listSharedChatsInTx(tx, principal, world.person(other)),
      );
      return must(chats)
        .map(({ channelName }) => channelName)
        .toSorted();
    };
    expect(await sharedWith("alice", "bob")).toEqual([
      "busy",
      "filters",
      "home",
      "leases",
      "left",
      "lines",
      "states",
      "went",
      "windows",
    ]);
    await admin`update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
      where conversation_id = ${world.chat("leases")} and participant_id = ${world.person("codex")}`;
    expect(await sharedWith("alice", "codex")).toEqual([
      "busy",
      "filters",
      "left",
      "states",
    ]);
    expect(await sharedWith("carol", "bob")).toEqual([]);
    expect(await sharedWith("alice", "gone")).toEqual([]);
  });
});
