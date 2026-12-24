import type { ReactNode } from "react";
import type {
  Change,
  PublicDocument,
  ReferenceEntry,
  Row,
  Source,
} from "../content/public-document";
import { pageDate, longDate } from "../lib/public-page/dates";
import type { PublicPage } from "../lib/public-page/page";
import { pageEntries, type PageEntry } from "../lib/public-page/page-entry";
import { pullRequestUrl } from "../lib/public-page/page-markdown";
import {
  headingId,
  readDocument,
  SHORT_ANSWER,
  sourceId,
  type Part,
} from "../lib/public-page/read";
import { AGENT_CORDS, AgentTile } from "./docs/agent-tile";
import { DocsCode } from "./docs/docs-code";
import { ManualSection } from "./docs/manual-section";
import { ReferenceDirectory } from "./docs/reference-directory";
import { StepCord } from "./docs/step-cord";
import { RecipePanels } from "./recipe-panels";
import { Line, RichProse } from "./rich-prose";

function Rows({ rows }: { readonly rows: readonly Row[] }) {
  return (
    <dl className="max-w-[42.5em] space-y-4 leading-relaxed">
      {rows.map(({ term, detail, facts = [] }) => (
        <div key={term}>
          <dt className="font-semibold">
            <Line markdown={term} />
          </dt>
          <dd>
            <Line markdown={detail} />
          </dd>
          {facts.map((fact) => (
            <dd key={fact} className="text-sm text-ink-muted">
              <Line markdown={fact} />
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}

function PageRows({ entries }: { readonly entries: readonly PageEntry[] }) {
  const hasTiles = entries.some(({ document }) => document.family === "guide");
  return (
    <ul
      className={
        hasTiles ? "docs-directory" : "docs-directory docs-directory-plain"
      }
    >
      {entries.map(({ path, document, summary, facts, id }) => (
        <li key={path} className="docs-row" {...(id === null ? {} : { id })}>
          {document.family === "guide" ? (
            <AgentTile slug={document.agent} className="size-11" />
          ) : null}
          <a href={path} className="docs-row-link">
            {document.title}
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
        {steps.map(({ title, body, codeSample }, index) => (
          <li key={title} className="docs-step">
            {index === steps.length - 1 ? null : <StepCord />}
            <span className="docs-socket">
              <span className="sr-only">Step </span>
              {index + 1}
            </span>
            <div className="min-w-0 pt-2">
              <h3 id={headingId(title)} className="mb-1.5">
                {title}
              </h3>
              <p className="mb-0">
                <Line markdown={body} />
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

function Sources({ sources }: { readonly sources: readonly Source[] }) {
  return (
    <ul className="docs-list">
      {sources.map(({ mark, text }) => (
        <li key={mark} id={sourceId(mark)}>
          [{mark}] <Line markdown={text} />
        </li>
      ))}
    </ul>
  );
}

function Changes({ changes }: { readonly changes: readonly Change[] }) {
  return changes.map(({ id, label, title, text, points, pullRequest }) => (
    <article key={id}>
      <h3 id={id}>
        <Line markdown={title} />
      </h3>
      <p>
        <Line markdown={text} />
      </p>
      {points === undefined ? null : (
        <ul className="docs-list list-disc">
          {points.map((point) => (
            <li key={point}>
              <Line markdown={point} />
            </li>
          ))}
        </ul>
      )}
      <p className="docs-meta">
        <span>{label}</span>{" "}
        <a href={pullRequestUrl(pullRequest)}>
          <span className="sr-only">Pull request </span>#{pullRequest}
        </a>
      </p>
    </article>
  ));
}

function ReferenceIndex({
  entries,
}: {
  readonly entries: readonly (readonly [ReferenceEntry, string])[];
}) {
  return (
    <ul className="docs-directory docs-directory-plain">
      {entries.map(([{ id, name, access, summary }, href]) => (
        <li key={id} id={id} className="docs-row">
          <a className="docs-row-link" href={href}>
            <code>{name}</code>
          </a>
          <div className="docs-row-detail">
            <p>
              <code>{access}</code>
            </p>
            {summary === "" ? null : <p className="mb-0">{summary}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Reference({
  entries,
}: {
  readonly entries: readonly ReferenceEntry[];
}) {
  const linked = entries.flatMap((entry) =>
    entry.schema.kind === "page"
      ? [[entry, `${entry.schema.path}#${entry.id}`] as const]
      : [],
  );
  const inline = entries.flatMap(({ name, access, summary, schema }) =>
    schema.kind === "inline"
      ? [
          {
            label: name,
            name: <span className="min-w-0 wrap-anywhere">{name}</span>,
            access,
            detail: summary === "" ? null : <p>{summary}</p>,
            code: JSON.stringify(schema.value, null, 2),
          },
        ]
      : [],
  );
  return (
    <>
      {linked.length === 0 ? null : <ReferenceIndex entries={linked} />}
      {inline.length === 0 ? null : (
        <div className="docs-directory">
          <ReferenceDirectory entries={inline} />
        </div>
      )}
    </>
  );
}

function PartView({ part }: { readonly part: Part }): ReactNode {
  switch (part.kind) {
    case "prose":
      return <RichProse blocks={part.blocks} />;
    case "answer":
      return (
        <section
          id={SHORT_ANSWER.id}
          aria-label={SHORT_ANSWER.title}
          className="docs-note mb-8"
        >
          <p>
            <strong>{SHORT_ANSWER.title}</strong>
          </p>
          <RichProse blocks={part.blocks} />
        </section>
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
    case "pages": {
      const entries = pageEntries(part.paths);
      return part.look === "tiles" ? (
        <PageTiles entries={entries} />
      ) : (
        <PageRows entries={entries} />
      );
    }
    case "steps":
      return <Steps {...part} />;
    case "recipes":
      return <RecipePanels />;
    case "sources":
      return <Sources sources={part.sources} />;
    case "changes":
      return <Changes changes={part.changes} />;
    case "reference":
      return <Reference entries={part.entries} />;
    default:
      return part satisfies never;
  }
}

const Parts = ({ parts }: { readonly parts: readonly Part[] }) =>
  parts.map((part, index) => <PartView key={index} part={part} />);

export function PageDateLine({
  document,
  updated,
}: Pick<PublicPage, "document" | "updated">) {
  const { label, date } = pageDate(document, updated);
  return (
    <>
      {label}: <time dateTime={date}>{longDate(date)}</time>
    </>
  );
}

export function PublicPageBody({
  document,
}: {
  readonly document: PublicDocument;
}) {
  const { opening, sections } = readDocument(document);
  return (
    <>
      <Parts parts={opening} />
      {sections.map(({ id, title, parts }) => (
        <ManualSection key={id} id={id} title={title}>
          <Parts parts={parts} />
        </ManualSection>
      ))}
    </>
  );
}
