import type { AgentGuide } from "../../lib/agent-guides";
import { AgentTile } from "./agent-tile";
import { DocsCode } from "./docs-code";
import { GuideText } from "./guide-text";
import { StepCord } from "./step-cord";

export function GuideSteps({
  slug,
  steps,
}: Pick<AgentGuide, "slug" | "steps">) {
  return (
    <section aria-labelledby="steps-heading" className="mt-14">
      <div className="docs-step">
        <StepCord />
        <AgentTile slug={slug} className="docs-step-start" />
        <h2 id="steps-heading" className="m-0 self-center">
          Step-by-step setup
        </h2>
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
              <h3 className="mb-1.5">{title}</h3>
              <p className="mb-0">
                <GuideText text={body} />
              </p>
              {codeSample === undefined ? null : (
                <DocsCode
                  label={codeSample.label}
                  language={codeSample.language}
                  code={codeSample.code}
                  testId={`guide-step-${index + 1}-code`}
                />
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
