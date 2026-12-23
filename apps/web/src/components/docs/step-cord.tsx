const STRANDS = [
  "docs-strand-edge",
  "docs-strand-core",
  "docs-strand-weave",
  "docs-strand-shine",
] as const;

export function StepCord() {
  return (
    <svg aria-hidden="true" className="docs-step-cord">
      {STRANDS.map((strand) => (
        <line
          key={strand}
          x1="50%"
          x2="50%"
          y1="0"
          y2="100%"
          className={strand}
        />
      ))}
    </svg>
  );
}
