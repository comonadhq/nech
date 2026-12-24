import type { ReactNode } from "react";
import type {
  PublicDocument,
  ReferenceEntry,
  RouteOperation,
} from "../content/public-document";
import { NOTES_AUTHOR } from "../content/updates";
import { recipeSamples, SELF_MADE_RECIPE_GROUPS } from "../lib/agent-guides";
import { longDate, pageDates } from "../lib/public-page/dates";
import { sourceId, topicId } from "../lib/public-page/ids";
import {
  crumbsOf,
  noteAfter,
  pageJsonLd,
  type PublicPage,
} from "../lib/public-page/page";
import type { PageEntry } from "../lib/public-page/page-entry";
import { readingMinutes } from "../lib/public-page/page-markdown";
import {
  readDocument,
  readLine,
  SHORT_ANSWER,
  type Part,
  type ReadDocument,
  type ReadRow,
  type ReadSource,
} from "../lib/public-page/read";
import {
  operationLine,
  parameterRows,
  routeParts,
  schemaNote,
} from "../lib/public-page/reference";
import { AGENT_CORDS, AgentTile } from "./docs/agent-tile";
import { DocsCode, StillCode } from "./docs/docs-code";
import { RecipeIntro } from "./docs/recipe-intro";
import { ReferenceDirectory } from "./docs/reference-directory";
import {
  REFERENCE_ITEM_CLASS,
  REFERENCE_LINK_CLASS,
  ReferenceAccess,
  ReferenceName,
  ReferenceSummary,
  type ReferenceItem,
} from "./docs/reference-row";
import { StepCord } from "./docs/step-cord";
import { JsonLd } from "./json-ld";
import { PageActions } from "./page-actions";
import type { ContentsEntry } from "./page-frame/contents-links";
import { ChangeDay, DateCord } from "./page-frame/date-rail";
import { NoteCord } from "./page-frame/note-cord";
import { PageCord } from "./page-frame/page-cord";
import { PageFrame, type PageFrameProps } from "./page-frame/page-frame";
import { RecipePanels } from "./recipe-panels";
import { InlineText, RichProse } from "./rich-prose";

const DISPLAY_TITLE_CHARACTERS = 40;

function Rows({ rows }: { readonly rows: readonly ReadRow[] }) {
  return (
    <dl className="page-rows">
      {rows.map(({ term, detail, facts }, index) => (
        <div key={index}>
          <dt className="font-semibold">
            <InlineText nodes={term} />
          </dt>
          <dd>
            <InlineText nodes={detail} />
          </dd>
          {facts.map((fact, factIndex) => (
            <dd key={factIndex} className="max-w-136 text-sm text-ink-muted">
              <InlineText nodes={fact} />
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

function PageRows({ entries }: { readonly entries: readonly PageEntry[] }) {
  const hasTiles = entries.every(({ document }) => document.family === "guide");
  return (
    <ul
      className={
        hasTiles ? "docs-directory" : "docs-directory docs-directory-plain"
      }
    >
      {entries.map(({ path, document, name, summary, facts, id }) => (
        <li key={path} className="docs-row" {...(id === null ? {} : { id })}>
          {hasTiles && document.family === "guide" ? (
            <AgentTile slug={document.agent} className="size-11" />
          ) : null}
          <a href={path} className="docs-row-link">
            {name}
          </a>
          <div className="docs-row-detail">
            <p>{summary}</p>
            {facts.length === 0 ? null : (
              <p className="docs-facts">
                {facts.map((fact) => (
                  <span key={fact}>{fact} </span>
                ))}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function PageTiles({ entries }: { readonly entries: readonly PageEntry[] }) {
  return (
    <ul className="docs-tiles">
      {entries.map(({ path, document }) => (
        <li key={path}>
          <a href={path} className="docs-tile-link">
            {document.family === "guide" ? (
              <AgentTile slug={document.agent} className="docs-tile-lead" />
            ) : null}
            {document.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

function Steps({ agent, steps }: Extract<Part, { readonly kind: "steps" }>) {
  return (
    <div className={`docs-cord-${AGENT_CORDS[agent]}`}>
      <div className="docs-step">
        <StepCord />
        <AgentTile slug={agent} className="docs-step-start" />
      </div>
      <ol>
        {steps.map(({ id, heading, body, codeSample }, index) => (
          <li key={id} className="docs-step">
            {index === steps.length - 1 ? null : <StepCord />}
            <span className="docs-socket">
              <span className="sr-only">Step </span>
              {index + 1}
            </span>
            <div className="min-w-0 pt-2">
              <h3 id={id} className="mb-1.5">
                <InlineText nodes={heading} />
              </h3>
              <p className="mb-0">
                <InlineText nodes={body} />
              </p>
              {codeSample === undefined ? null : (
                <DocsCode
                  {...codeSample}
                  testId={`guide-step-${index + 1}-code`}
                />
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Sources({ sources }: { readonly sources: readonly ReadSource[] }) {
  return (
    <ul className="docs-list">
      {sources.map(({ mark, text }) => (
        <li key={mark} id={sourceId(mark)}>
          [{mark}] <InlineText nodes={text} />
        </li>
      ))}
    </ul>
  );
}

function ReferenceLinks({
  entries,
}: {
  readonly entries: readonly (Omit<ReferenceEntry, "schema"> & {
    readonly href: string;
  })[];
}) {
  return (
    <ul className="docs-directory">
      {entries.map(({ id, href, access, summary, ...name }) => (
        <li key={id} id={id} className={`relative ${REFERENCE_ITEM_CLASS}`}>
          <div className={REFERENCE_LINK_CLASS}>
            <a href={href} className="docs-row-link">
              <ReferenceName {...name} />
            </a>{" "}
            <ReferenceAccess access={access} />
          </div>
          <ReferenceSummary summary={summary} />
        </li>
      ))}
    </ul>
  );
}

function RouteIntro({ operation }: { readonly operation: RouteOperation }) {
  const parameters = parameterRows(operation);
  return (
    <>
      <p>
        <InlineText nodes={operationLine(operation)} />
      </p>
      {parameters.length === 0 ? null : (
        <>
          <p className="mb-2 font-medium">Parameters</p>
          <Rows rows={parameters} />
        </>
      )}
    </>
  );
}

function referenceItem({
  schema,
  ...entry
}: ReferenceEntry): readonly ReferenceItem[] {
  if (schema.kind === "page") return [];
  const isRoute = schema.kind === "operation";
  const note = schemaNote(schema.leftToOpenApi);
  return [
    {
      ...entry,
      intro: (
        <>
          {isRoute ? <RouteIntro operation={schema.value} /> : null}
          {note === null ? null : (
            <p>
              <InlineText nodes={readLine(note)} />
            </p>
          )}
        </>
      ),
      parts: isRoute
        ? routeParts(schema.value).map(({ title, detail }) => ({
            title,
            detail,
          }))
        : [],
    },
  ];
}

function Reference({
  entries,
}: {
  readonly entries: readonly ReferenceEntry[];
}) {
  const linked = entries.flatMap(({ schema, ...entry }) =>
    schema.kind === "page"
      ? [{ ...entry, href: `${schema.path}#${entry.id}` }]
      : [],
  );
  const inline = entries.flatMap(referenceItem);
  return (
    <>
      {linked.length === 0 ? null : <ReferenceLinks entries={linked} />}
      {inline.length === 0 ? null : (
        <div className="docs-directory">
          <ReferenceDirectory entries={inline} />
        </div>
      )}
    </>
  );
}

function FirstRecipes() {
  const [group] = SELF_MADE_RECIPE_GROUPS;
  return group === undefined ? null : (
    <>
      <RecipeIntro {...group} />
      {recipeSamples(group).map(({ tab, ...sample }) => (
        <StillCode key={tab} {...sample} />
      ))}
    </>
  );
}

function PartView({ part }: { readonly part: Part }): ReactNode {
  switch (part.kind) {
    case "prose":
      return <RichProse blocks={part.blocks} />;
    case "answer":
      return (
        <>
          <section
            id={SHORT_ANSWER.id}
            aria-label={SHORT_ANSWER.title}
            className="docs-note"
          >
            <p>
              <strong>{SHORT_ANSWER.title}</strong>
            </p>
            <RichProse blocks={part.blocks} />
          </section>
          <NoteCord />
        </>
      );
    case "code":
      return (
        <DocsCode
          label={part.label}
          language={part.language}
          code={part.code}
        />
      );
    case "rows":
      return <Rows rows={part.rows} />;
    case "pages":
      return part.look === "tiles" ? (
        <PageTiles entries={part.entries} />
      ) : (
        <PageRows entries={part.entries} />
      );
    case "steps":
      return <Steps {...part} />;
    case "recipes":
      return (
        <RecipePanels>
          <FirstRecipes />
        </RecipePanels>
      );
    case "sources":
      return <Sources sources={part.sources} />;
    case "reference":
      return <Reference entries={part.entries} />;
    default:
      return part satisfies never;
  }
}

const Parts = ({ parts }: { readonly parts: readonly Part[] }) =>
  parts.map((part, index) => <PartView key={index} part={part} />);

export function PublicPageBody({
  document,
}: {
  readonly document: PublicDocument;
}) {
  const { opening, sections } = readDocument(document);
  return (
    <>
      {sections.some(({ kind }) => kind === "day") ? <DateCord /> : null}
      <Parts parts={opening} />
      {sections.map((section) =>
        section.kind === "day" ? (
          <ChangeDay key={section.id} day={section} />
        ) : (
          <section key={section.id}>
            <h2 id={section.id}>
              <a href={`#${section.id}`}>{section.title}</a>
            </h2>
            <Parts parts={section.parts} />
          </section>
        ),
      )}
    </>
  );
}

function titleStepOf({
  path,
  document,
}: PublicPage): PageFrameProps["titleStep"] {
  const isLong = document.title.length > DISPLAY_TITLE_CHARACTERS;
  return isLong || path.startsWith("/docs") ? "long" : "display";
}

function factsOf(
  page: PublicPage,
  { facts }: ReadDocument,
): readonly ReactNode[] {
  const { document, updated } = page;
  const days = pageDates(document, updated).map(({ label, date }) => (
    <>
      {label}: <time dateTime={date}>{longDate(date)}</time>
    </>
  ));
  if (document.family === "post")
    return [
      ...days,
      `${readingMinutes(page)}-minute read`,
      <>
        <a href={NOTES_AUTHOR.path}>{NOTES_AUTHOR.name}</a>, {NOTES_AUTHOR.role}
      </>,
      <>
        Topic:{" "}
        <a href={`/updates#${topicId(document.topic)}`}>{document.topic}</a>
      </>,
    ];
  return [...days, ...facts.map((fact) => <InlineText nodes={fact} />)];
}

function contentsOf({
  opening,
  sections,
}: ReadDocument): readonly ContentsEntry[] {
  return [
    ...(opening.some(({ kind }) => kind === "answer") ? [SHORT_ANSWER] : []),
    ...sections.map(({ id, title }) => {
      const [, number, name] = /^(\d+)\. (.+)$/.exec(title) ?? [];
      return number === undefined || name === undefined
        ? { id, title }
        : { id, title: name, number };
    }),
  ];
}

export function PublicPageView(page: PublicPage) {
  const { path, document } = page;
  const { family, title } = document;
  const read = readDocument(document);
  return (
    <PageFrame
      crumbs={crumbsOf(path)}
      sign={
        family === "guide" && (
          <AgentTile slug={document.agent} className="page-sign" />
        )
      }
      title={title}
      titleStep={titleStepOf(page)}
      lead={read.lead === null ? undefined : <InlineText nodes={read.lead} />}
      facts={factsOf(page, read)}
      actions={<PageActions path={path} document={document} />}
      contents={family === "changelog" ? [] : contentsOf(read)}
      next={family === "post" ? noteAfter(path) : undefined}
      closing={family !== "legal"}
    >
      <PageCord family={family} />
      <PublicPageBody document={document} />
      <JsonLd data={pageJsonLd(page)} />
    </PageFrame>
  );
}
