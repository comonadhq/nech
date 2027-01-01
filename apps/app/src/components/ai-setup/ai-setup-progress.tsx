import type { AiSetupFailure, AiSetupProgress } from "@nech/contracts";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  type LucideIcon,
} from "lucide-react";
import type * as React from "react";
import { buildAiSetupSteps, type AiSetupStepState } from "./ai-setup-model";

const STEP_STATE_VIEW = {
  done: { text: "Done", icon: CircleCheck, className: "text-success" },
  now: { text: "Now", icon: CircleDot, className: "text-accent" },
  next: { text: "Next", icon: Circle, className: "text-ink-muted" },
  stopped: { text: "Stopped", icon: CircleX, className: "text-danger" },
} as const satisfies Readonly<
  Record<
    AiSetupStepState,
    {
      readonly text: string;
      readonly icon: LucideIcon;
      readonly className: string;
    }
  >
>;

export interface AiSetupProgressListProps {
  readonly progress: AiSetupProgress;
  readonly failure: (AiSetupFailure & { readonly id: string }) | null;
  readonly sendError: string | null;
  readonly isSendingAgain: boolean;
  readonly pollFailed: boolean;
}

const SENDING_AGAIN = "Nech sends its question again.";

export function AiSetupProgressList({
  progress,
  failure,
  sendError,
  isSendingAgain,
  pollFailed,
}: AiSetupProgressListProps): React.JSX.Element {
  return (
    <div
      aria-live="polite"
      data-testid="ai-setup-progress"
      className="space-y-3"
    >
      <ol className="space-y-2">
        {buildAiSetupSteps(progress).map((step) => {
          const { text, icon: Icon, className } = STEP_STATE_VIEW[step.state];
          return (
            <li
              key={step.id}
              data-testid={`ai-setup-step-${step.id}`}
              data-state={step.state}
              className="flex items-start gap-2 text-sm text-ink"
            >
              <Icon
                className={`mt-0.5 h-4 w-4 shrink-0 ${className}`}
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 wrap-anywhere">{step.label}</span>
              <span className={`shrink-0 text-xs font-medium ${className}`}>
                {text}
              </span>
            </li>
          );
        })}
      </ol>
      {failure !== null ? (
        <div
          data-testid={`ai-setup-failure-${failure.id}`}
          className="space-y-0.5 rounded-lg border border-warning/25 bg-warning-subtle px-4 py-3 text-sm text-warning"
        >
          <p className="font-semibold">{failure.title}</p>
          <p>{isSendingAgain ? SENDING_AGAIN : failure.nextStep}</p>
        </div>
      ) : isSendingAgain ? (
        <p className="text-sm text-ink-secondary">{SENDING_AGAIN}</p>
      ) : null}
      {sendError !== null && !isSendingAgain ? (
        <p data-testid="ai-setup-send-error" className="text-sm text-danger">
          Nech did not send its question to the AI. {sendError}
        </p>
      ) : null}
      {pollFailed ? (
        <p data-testid="ai-setup-poll-error" className="text-sm text-danger">
          Nech cannot read the newest steps. It tries again by itself.
        </p>
      ) : null}
    </div>
  );
}
