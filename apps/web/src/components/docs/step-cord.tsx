import { CORD_STRANDS } from "./cord-strands";

export function StepCord() {
  return (
    <svg aria-hidden="true" className="docs-step-cord">
      {CORD_STRANDS.map((strand) => (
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
