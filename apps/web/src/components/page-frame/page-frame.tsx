import { NECH_WEBSITE_URL } from "@nech/contracts";
import type { ReactNode } from "react";
import type { Crumb } from "../../lib/public-page/page";
import { SiteShell } from "../site-header";
import type { ContentsEntry } from "./contents-links";
import { PageBand } from "./page-band";
import { PageContents } from "./page-contents";

export interface PageFrameProps {
  readonly crumbs: readonly Crumb[];
  readonly sign?: ReactNode;
  readonly title: string;
  readonly titleStep: "display" | "long";
  readonly lead?: ReactNode;
  readonly facts: readonly ReactNode[];
  readonly actions?: ReactNode;
  readonly contents: readonly ContentsEntry[];
  readonly next?:
    | {
        readonly href: string;
        readonly title: string;
        readonly detail: string;
      }
    | undefined;
  readonly closing: boolean;
  readonly children: ReactNode;
}

function Breadcrumb({ crumbs }: Pick<PageFrameProps, "crumbs">) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="page-crumbs">
        {crumbs.map(({ name, href }, index) => (
          <li key={href}>
            {index === crumbs.length - 1 ? (
              <span aria-current="page">{name}</span>
            ) : (
              <a href={href === "/" ? `${NECH_WEBSITE_URL}/` : href}>{name}</a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function DateLine({
  facts,
  actions,
}: Pick<PageFrameProps, "facts" | "actions">) {
  return (
    <div className="page-bar">
      {facts.length === 0 ? null : (
        <ul className="page-facts">
          {facts.map((fact, index) => (
            <li key={index}>{fact}</li>
          ))}
        </ul>
      )}
      {actions === undefined ? null : (
        <div className="page-control">{actions}</div>
      )}
    </div>
  );
}

function NextPage({
  href,
  title,
  detail,
}: NonNullable<PageFrameProps["next"]>) {
  return (
    <nav aria-labelledby="next-page" className="page-next">
      <p id="next-page">Next note</p>
      <a href={href}>{title}</a>
      <p>{detail}</p>
    </nav>
  );
}

export function PageFrame({
  crumbs,
  sign,
  title,
  titleStep,
  lead,
  facts,
  actions,
  contents,
  next,
  closing,
  children,
}: PageFrameProps) {
  const isInDocs = crumbs.some(({ href }) => href === "/docs");
  const page = (
    <>
      <article
        className={isInDocs ? "page-frame page-frame-docs" : "page-frame"}
      >
        <div className="page-head">
          {crumbs.length === 0 ? null : <Breadcrumb crumbs={crumbs} />}
          {sign}
          <h1 data-step={titleStep}>{title}</h1>
          {lead === undefined ? null : <p className="docs-lead">{lead}</p>}
          {facts.length === 0 && actions === undefined ? null : (
            <DateLine facts={facts} actions={actions} />
          )}
        </div>
        {contents.length === 0 ? null : <PageContents entries={contents} />}
        <div className="page-body">{children}</div>
        {next === undefined ? null : <NextPage {...next} />}
      </article>
      {closing ? <PageBand /> : null}
    </>
  );
  return isInDocs ? page : <SiteShell>{page}</SiteShell>;
}
