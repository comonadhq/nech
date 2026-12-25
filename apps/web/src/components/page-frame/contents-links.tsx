export interface ContentsEntry {
  readonly id: string;
  readonly title: string;
  readonly number?: string;
}

export function ContentsLinks({
  entries,
  current,
}: {
  readonly entries: readonly ContentsEntry[];
  readonly current?: string | undefined;
}) {
  return (
    <ol>
      {entries.map(({ id, title, number }) => (
        <li key={id}>
          <a
            href={`#${id}`}
            aria-current={id === current ? "location" : undefined}
            className="page-contents-link"
          >
            {number === undefined ? null : <span>{number}. </span>}
            <span>{title}</span>
          </a>
        </li>
      ))}
    </ol>
  );
}
