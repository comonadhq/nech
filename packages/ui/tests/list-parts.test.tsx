import { describe, expect, test } from "bun:test";
import type * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CompactButton,
  FilterChip,
  FilterLine,
  ListCells,
  ListGroup,
  ListPage,
  ListRow,
  NoticeLine,
  PageBar,
  PageFact,
  PageFactFilter,
  ParticipantAvatar,
  QuestionAnswer,
  QuestionAnswerRow,
  SidePane,
  StateMark,
  type ListColumn,
  type ListRowProps,
  type StateMarkState,
} from "../src";

const ignore = () => undefined;

interface FoundElement {
  readonly attributes: Readonly<Record<string, string>>;
  readonly text: string;
}

async function readElements(
  node: React.ReactElement,
  selector: string,
): Promise<readonly FoundElement[]> {
  const found: { attributes: Record<string, string>; text: string }[] = [];
  await new HTMLRewriter()
    .on(selector, {
      element(element) {
        found.push({
          attributes: Object.fromEntries(element.attributes),
          text: "",
        });
      },
      text(chunk) {
        const last = found.at(-1);
        if (last !== undefined) last.text += chunk.text;
      },
    })
    .transform(new Response(renderToStaticMarkup(node)))
    .text();
  return found;
}

async function readOne(
  node: React.ReactElement,
  selector: string,
): Promise<FoundElement> {
  const [first, ...others] = await readElements(node, selector);
  if (first === undefined || others.length > 0)
    throw new Error(
      `Expected one ${selector}, found ${first === undefined ? 0 : others.length + 1}`,
    );
  return first;
}

const COLUMNS = [
  { id: "chat", label: "Chat", width: "8rem", from: "wide" },
  { id: "action", label: "", width: "6rem", from: "medium" },
] as const satisfies readonly ListColumn[];

function insuranceRow(props: Partial<ListRowProps> = {}): React.JSX.Element {
  return (
    <ListRow
      id="insurance"
      title="Insurance for the workshop"
      link={<a href="/work?request=insurance" />}
      state="waits for you"
      description="With Claude. #office."
      cells={
        <ListCells
          columns={COLUMNS}
          cells={{ action: <CompactButton>Answer</CompactButton> }}
        />
      }
      age="2 h"
      {...props}
    />
  );
}

describe("list parts of @nech/ui", () => {
  test("[control:list-row-one-link] a row has one link with its title and its state, and the button stands outside the link", async () => {
    const link = await readOne(insuranceRow(), "a");
    expect(link.text).toBe("Insurance for the workshop, waits for you");
    expect(link.attributes.href).toBe("/work?request=insurance");
    expect(link.attributes["data-list-row"]).toBe("insurance");
    expect(await readElements(insuranceRow(), "a button")).toEqual([]);
    expect((await readOne(insuranceRow(), "li button")).text).toBe("Answer");
  });

  test("[control:list-row-description] the link points at its description, and the description is not a second visible text", async () => {
    const link = await readOne(insuranceRow(), "a");
    const description = await readOne(
      insuranceRow(),
      `span[id="${link.attributes["aria-describedby"]}"]`,
    );
    expect(description.text).toBe("With Claude. #office.");
    expect(description.attributes).toHaveProperty("hidden");
  });

  test("the props of the link stay, and only the title and the state name it", async () => {
    const link = await readOne(
      insuranceRow({
        link: (
          <a
            href="#insurance"
            className="own"
            title="Open"
            aria-label="Wrong"
          />
        ),
      }),
      "a",
    );
    expect(link.attributes.title).toBe("Open");
    expect(link.attributes.class?.split(" ")).toContain("own");
    expect(link.attributes).not.toHaveProperty("aria-label");
  });

  test("[control:list-row-current] only the open row says that it is the current one", async () => {
    const closed = await readOne(insuranceRow(), "a");
    const open = await readOne(insuranceRow({ isCurrent: true }), "a");
    expect(closed.attributes).not.toHaveProperty("aria-current");
    expect(open.attributes["aria-current"]).toBe("true");
    const answered = (
      <QuestionAnswerRow
        id="tax"
        link={<a href="#tax" />}
        question="Which tax rate?"
        askedBy="Codex"
        isCurrent
      />
    );
    expect((await readOne(answered, "a")).attributes["aria-current"]).toBe(
      "true",
    );
  });

  test("[control:list-group-name] the heading of a group names its list, and a group with no row has no list", async () => {
    const group = (
      <ListGroup title="Needs input" fact={4}>
        {insuranceRow()}
      </ListGroup>
    );
    const heading = await readOne(group, "h2");
    expect(heading.text).toBe("Needs input 4");
    expect((await readOne(group, "ul")).attributes["aria-labelledby"]).toBe(
      heading.attributes.id,
    );
    expect(
      await readElements(<ListGroup title="Needs input" fact={0} />, "ul"),
    ).toEqual([]);
  });

  test("[control:list-group-empty] a group where nothing waits says so in its heading", async () => {
    const group = <ListGroup title="Needs you" fact="Nothing waits" />;
    expect((await readOne(group, "h2")).text).toBe("Needs you Nothing waits");
  });

  test.each([
    { isOpen: false, expanded: "false", rows: 0, word: "Show" },
    { isOpen: true, expanded: "true", rows: 1, word: "Hide" },
  ])(
    "[control:list-group-fold] a group that folds has its name on the button, open: $isOpen",
    async ({ isOpen, expanded, rows, word }) => {
      const group = (
        <ListGroup
          title="Done"
          fact={41}
          fold={{
            isOpen,
            onOpenChange: ignore,
            openWord: "Show",
            closeWord: "Hide",
          }}
        >
          {insuranceRow()}
        </ListGroup>
      );
      const button = await readOne(group, "h2 button");
      expect(button.text).toBe(`Done 41 ${word}`);
      expect(button.attributes["aria-expanded"]).toBe(expanded);
      expect(await readElements(group, "li")).toHaveLength(rows);
    },
  );

  test("[control:list-group-kept-row] a closed group shows the row that it keeps, and an open one shows it with the others", async () => {
    const group = (isOpen: boolean) => (
      <ListGroup
        title="Guests with no access"
        fact={2}
        fold={{
          isOpen,
          onOpenChange: ignore,
          openWord: "Show",
          closeWord: "Hide",
          keptRow: insuranceRow({ title: "Old Bot" }),
        }}
      >
        {insuranceRow({ title: "Old Bot" })}
        {insuranceRow({ title: "Older Bot" })}
      </ListGroup>
    );
    const names = async (isOpen: boolean) =>
      (await readElements(group(isOpen), "li a")).map(({ text }) => text);
    expect(await names(false)).toEqual(["Old Bot, waits for you"]);
    expect(await names(true)).toEqual([
      "Old Bot, waits for you",
      "Older Bot, waits for you",
    ]);
    const list = await readOne(group(false), "ul");
    expect(list.attributes["aria-labelledby"]).toBe(
      (await readOne(group(false), "h2")).attributes.id,
    );
  });

  test("[control:list-column-else] below its step, a column stands in the column that it names, and only when it has something to say", async () => {
    const columns = [
      { id: "about", label: "", width: "14rem", from: "compact" },
      {
        id: "note",
        label: "",
        width: "10rem",
        from: "medium",
        elseIn: "about",
      },
    ] as const satisfies readonly ListColumn[];
    const cells = (note: React.ReactNode) => (
      <ListCells columns={columns} cells={{ about: "offers", note }} />
    );
    const visitor = '[data-list-column="about"] [data-visiting-column="note"]';
    const { attributes, text } = await readOne(cells("Decide"), visitor);
    expect(text).toBe("Decide");
    expect(attributes.class).toContain("@min-[46rem]/list:hidden");
    expect(
      (await readOne(cells("Decide"), '[data-list-column="note"]')).attributes
        .class,
    ).toContain("@min-[46rem]/list:flex");
    expect(await readElements(cells(null), visitor)).toEqual([]);
  });

  test("[control:filter-line-order] the filter line has one order for all lists", async () => {
    const line = (
      <FilterLine
        columns={<i id="columns" />}
        chips={<i id="chips" />}
        filter={<i id="filter" />}
        search={<i id="search" />}
        switcher={<i id="switcher" />}
      />
    );
    expect(
      (await readElements(line, "i")).map(({ attributes }) => attributes.id),
    ).toEqual(["switcher", "search", "filter", "chips", "columns"]);
  });

  test("[control:filter-chip-name] a chip says what a press does", async () => {
    const chip = await readOne(
      <FilterChip
        label="#office"
        removeLabel="Remove the filter #office"
        onRemove={ignore}
      />,
      "button",
    );
    expect(chip.attributes["aria-label"]).toBe("Remove the filter #office");
    expect(chip.text).toBe("#office");
  });

  test("[control:page-fact-pressed] a fact is text, and a fact that filters says if it is on", async () => {
    const bar = (
      <PageBar
        title="Work"
        facts={
          <>
            <PageFactFilter
              value={3}
              label="free to take"
              isActive
              onPress={ignore}
            />
            <PageFact value={34} label="requests" />
          </>
        }
      />
    );
    const fact = await readOne(bar, "button");
    expect(fact.text).toBe("3 free to take");
    expect(fact.attributes["aria-pressed"]).toBe("true");
    expect((await readOne(bar, "h1")).text).toBe("Work");
  });

  test("[control:page-bar-title-first] a mark stands inside the title, and a kept fact stands outside the facts that can go away", async () => {
    const bar = (
      <PageBar
        title="office"
        titleMark={<span>Private channel </span>}
        isTitleFirst
        navigation={<CompactButton>Open navigation</CompactButton>}
        keptFact="1 guest"
        facts={<span>6 people</span>}
      />
    );
    expect((await readOne(bar, "h1")).text).toBe("Private channel office");
    expect((await readOne(bar, "button")).text).toBe("Open navigation");
    expect((await readOne(bar, '[data-slot="page-kept-fact"]')).text).toBe(
      "1 guest",
    );
    expect((await readOne(bar, '[data-slot="page-facts"]')).text).toBe(
      "6 people",
    );
  });

  test("[control:notice-line-mounted] the notice line exists before it has a text, and its action needs a text", async () => {
    const action = <CompactButton>Show</CompactButton>;
    const empty = <NoticeLine action={action} />;
    expect((await readOne(empty, '[role="status"]')).text).toBe("");
    expect(await readElements(empty, "button")).toEqual([]);
    const shown = <NoticeLine text="3 changes" action={action} />;
    expect((await readOne(shown, '[role="status"]')).text).toBe("3 changes");
    expect((await readOne(shown, "button")).text).toBe("Show");
  });

  test("[control:side-pane-name] the open item is a named region with one body that the keyboard can scroll", async () => {
    const pane = (
      <SidePane title="Insurance for the workshop" kind="Request">
        <p>Our contract ends on 31 January.</p>
      </SidePane>
    );
    const title = await readOne(pane, "h2");
    expect(title.text).toBe("Insurance for the workshop");
    const region = await readOne(pane, "section");
    expect(region.attributes["aria-labelledby"]).toBe(title.attributes.id);
    const body = await readOne(pane, '[role="group"]');
    expect(body.attributes.tabindex).toBe("0");
    expect(body.attributes["aria-labelledby"]).toBe(title.attributes.id);
  });

  test("a pane with no title takes its name from its kind", async () => {
    const pane = <SidePane kind="Thread">First message</SidePane>;
    const region = await readOne(pane, "section");
    expect(await readElements(pane, "h2")).toEqual([]);
    expect(
      (
        await readOne(
          pane,
          `span[id="${region.attributes["aria-labelledby"]}"]`,
        )
      ).text,
    ).toBe("Thread");
  });

  test.each([
    { nothing: null },
    { nothing: false },
    { nothing: "" },
    { nothing: [] },
    {
      nothing: (
        <>
          {null}
          {[]}
        </>
      ),
    },
  ])(
    "[control:empty-slot] a slot with nothing in it takes no place, case %#",
    async ({ nothing }) => {
      const page = (
        <ListPage
          bar={<PageBar title="Work" />}
          filterLine={<FilterLine chips={nothing} />}
          pane={nothing}
        >
          <ListRow
            id="one"
            title="One"
            link={<a href="#one" />}
            note={nothing}
            lead={nothing}
          />
        </ListPage>
      );
      expect(await readElements(page, '[data-slot="list-pane"]')).toEqual([]);
      expect(
        (await readOne(page, '[data-slot="filter-line"]')).attributes.class,
      ).toContain("@max-[32rem]/list:h-0");
      expect((await readOne(page, "li")).attributes.class).toContain(
        "h-(--nech-size-row-one)",
      );
      const pane = <SidePane kind="Request" title="One" foot={nothing} />;
      expect(await readElements(pane, '[data-slot="side-pane-foot"]')).toEqual(
        [],
      );
    },
  );

  test("a question that waits for its answer says so in quiet text", async () => {
    const open = (
      <QuestionAnswer
        question="Is there an alarm?"
        emptyText="No answer yet"
        askedBy="Claude"
      />
    );
    expect((await readOne(open, '[data-slot="answer"]')).text).toBe(
      "No answer yet",
    );
    expect((await readOne(open, '[data-slot="who-asked-whom"]')).text).toBe(
      "Claude",
    );
  });

  test("[control:answer-of-question] the answer describes the link of its question", async () => {
    const known = (
      <QuestionAnswerRow
        id="tax"
        link={<a href="#tax" />}
        question="Which tax rate applies to Ireland?"
        answer="23 percent."
        askedBy="Codex"
        answeredBy="Copilot"
      />
    );
    const link = await readOne(known, "a");
    expect(link.text).toBe("Which tax rate applies to Ireland?");
    expect(link.attributes["data-list-row"]).toBe("tax");
    const answer = await readOne(
      known,
      `div[id="${link.attributes["aria-describedby"]}"]`,
    );
    expect(answer.text).toBe("23 percent.");
  });

  test("[control:state-mark-shape] each state has its own shape, so no state needs its colour", () => {
    const states = [
      "need",
      "moving",
      "silent",
      "waiting",
      "new",
      "done",
      "answered",
      "closed",
      "failed",
      "clear",
    ] as const satisfies readonly StateMarkState[];
    const shapes = states.map((state) =>
      renderToStaticMarkup(<StateMark state={state} />).replace(
        /<svg[^>]*>/,
        "",
      ),
    );
    expect(new Set(shapes).size).toBe(states.length);
  });

  test("[control:avatar-one-letter] a small person in a row has one letter, and the second one shows only for touch", async () => {
    const inRow = (
      <ParticipantAvatar
        displayName="Maya Ortiz"
        senderKind="human"
        size="row"
      />
    );
    expect(renderToStaticMarkup(inRow).replace(/<[^>]+>/g, "")).toBe("MO");
    const second = await readOne(inRow, "span span");
    expect(second.text).toBe("O");
    expect(second.attributes.class).toBe("hidden touch:inline");
  });
});
