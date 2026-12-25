import { dayOfMonth, monthAndYear } from "../../lib/public-page/dates";
import { pullRequestUrl } from "../../lib/public-page/page-markdown";
import type { DaySection, ReadChange } from "../../lib/public-page/read";
import { CORD_STRANDS } from "../docs/cord-strands";
import { InlineText } from "../rich-prose";
import { BrassSocket, CordPlug } from "./cord-parts";

const CORD_ENTRY = "M-140 96C-60 88 22 96 22 236";

export function DateCord() {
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

function ChangeEntry({
  change: { id, title, label, text, points, pullRequest },
}: {
  readonly change: ReadChange;
}) {
  return (
    <article id={id} className="release-entry">
      <h3>
        <a href={`#${id}`}>
          <InlineText nodes={title} />
        </a>
      </h3>
      <div className="release-text">
        <p>
          <InlineText nodes={text} />
        </p>
        {points.length === 0 ? null : (
          <ul className="docs-list list-disc">
            {points.map((point, index) => (
              <li key={index}>
                <InlineText nodes={point} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="release-source">
        <span className="release-label">{label}</span>{" "}
        <a href={pullRequestUrl(pullRequest)}>
          <span className="sr-only">Pull request </span>#{pullRequest}
        </a>
      </p>
    </article>
  );
}

export function ChangeDay({
  day: { id, date, changes },
}: {
  readonly day: DaySection;
}) {
  return (
    <section aria-labelledby={id} className="release-day">
      <h2 id={id} className="release-date">
        <time dateTime={date}>
          <span className="docs-socket">{dayOfMonth(date)}</span>{" "}
          {monthAndYear(date)}
        </time>
      </h2>
      <div className="release-entries">
        {changes.map((change) => (
          <ChangeEntry key={change.id} change={change} />
        ))}
      </div>
    </section>
  );
}
