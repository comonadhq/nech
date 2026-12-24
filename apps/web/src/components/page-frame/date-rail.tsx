import type { ReactNode } from "react";
import { CORD_STRANDS } from "../docs/cord-strands";
import { BrassSocket, CordPlug } from "./cord-parts";

export interface DatedChange {
  readonly id: string;
  readonly title: string;
  readonly label: string;
  readonly source: { readonly name: string; readonly href: string };
  readonly children: ReactNode;
}

export interface ChangeDay {
  readonly date: string;
  readonly changes: readonly DatedChange[];
}

const MONTH_AND_YEAR = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const CORD_ENTRY = "M-140 96C-60 88 22 96 22 236";

function DateCord() {
  return (
    <svg aria-hidden="true" className="release-cord docs-cord-cobalt">
      {CORD_STRANDS.map((strand) => (
        <g key={strand} className={strand}>
          <line x1="22" x2="22" y1="234" y2="100%" />
          <path d={CORD_ENTRY} />
        </g>
      ))}
      <svg x="22" y="100%" overflow="visible">
        <BrassSocket center={{ x: 0, y: 0 }} radius={22} />
        <CordPlug tip={{ x: 0, y: -4 }} angle={90} width={12} />
      </svg>
    </svg>
  );
}

function Change({
  change: { id, title, label, source, children },
}: {
  readonly change: DatedChange;
}) {
  return (
    <article id={id} className="release-entry">
      <h3>
        <a href={`#${id}`}>{title}</a>
      </h3>
      <div className="release-text">{children}</div>
      <p className="release-source">
        <span className="release-label">{label}</span>{" "}
        <a href={source.href}>
          <span className="sr-only">Pull request </span>
          {source.name}
        </a>
      </p>
    </article>
  );
}

function Day({ day: { date, changes } }: { readonly day: ChangeDay }) {
  const time = new Date(`${date}T00:00:00Z`);
  const dayNumber = time.getUTCDate();
  const monthAndYear = MONTH_AND_YEAR.format(time);
  const id = `${dayNumber} ${monthAndYear}`.toLowerCase().replaceAll(" ", "-");
  return (
    <section aria-labelledby={id} className="release-day">
      <h2 id={id} className="release-date">
        <time dateTime={date}>
          <span className="docs-socket">{dayNumber}</span> {monthAndYear}
        </time>
      </h2>
      <div className="release-entries">
        {changes.map((change) => (
          <Change key={change.id} change={change} />
        ))}
      </div>
    </section>
  );
}

export function DateRail({ days }: { readonly days: readonly ChangeDay[] }) {
  return (
    <>
      <DateCord />
      {days.map((day) => (
        <Day key={day.date} day={day} />
      ))}
    </>
  );
}
