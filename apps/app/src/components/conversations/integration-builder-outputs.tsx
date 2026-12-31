import {
  AGENT_WAKE_GUIDANCE,
  PROJECT_TARGETS,
  type AgentPreset,
  type IntegrationFileStyle,
  type ProjectTarget,
} from "@nech/contracts";
import {
  Alert,
  Button,
  Collapsible,
  CollapsibleTrigger,
  CollapsiblePanel,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
  Textarea,
} from "@nech/ui";
import { ChevronDown, Copy, Check } from "lucide-react";
import { useState } from "react";
import type { PromptAction } from "../../lib/integration-builder-model";
import { Choice } from "../chrome/workspace-controls";
import { Segments } from "./integration-builder-switchboard";

function CopyText({
  label,
  value,
  command = false,
}: {
  label: string;
  value: string | null;
  command?: boolean;
}) {
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(
    null,
  );
  const current = result?.text === value ? result : null;
  async function copy() {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setResult({ text: value, ok: true });
    } catch {
      setResult({ text: value, ok: false });
    }
  }
  return (
    <div className="space-y-2">
      {value &&
        (command ? (
          <pre className="whitespace-pre-wrap break-all rounded-md bg-surface-subtle p-3 text-xs">
            {value}
          </pre>
        ) : (
          <Textarea
            readOnly
            aria-label={label + " preview"}
            rows={6}
            className="bg-surface-subtle font-mono text-xs"
            value={value}
          />
        ))}
      {current?.ok === false ? (
        <Alert tone="warning">
          Clipboard access failed. Select the text and copy it manually.
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {current?.ok ? (
          <span aria-live="polite" className="text-xs text-ink-secondary">
            Copied
          </span>
        ) : null}
        <Button
          type="button"
          disabled={!value}
          size="lg"
          variant={command ? "secondary" : "primary"}
          onClick={() => void copy()}
        >
          {current?.ok ? (
            <Check aria-hidden="true" className="size-4" />
          ) : (
            <Copy aria-hidden="true" className="size-4" />
          )}
          Copy {command ? "nech watch command" : label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}

export function Advanced({
  preset,
  target,
  setTarget,
  style,
  setStyle,
  multi,
  watcher,
  channel,
}: {
  preset: AgentPreset;
  target: ProjectTarget;
  setTarget: (v: ProjectTarget) => void;
  style: IntegrationFileStyle;
  setStyle: (v: IntegrationFileStyle) => void;
  multi: boolean;
  watcher: string;
  channel: string;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group">
        <span className="py-2.5">Advanced</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 group-aria-expanded:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="space-y-3">
        <div className="grid gap-3 @xl:grid-cols-2">
          <div className="min-w-0">
            <Choice
              label="Instruction file"
              value={target}
              options={Object.entries(PROJECT_TARGETS).map(([id, label]) => ({
                id,
                label,
              }))}
              onChange={(v) => {
                if (
                  v === "agents-md" ||
                  v === "claude-md" ||
                  v === "gemini-md" ||
                  v === "cursor-mdc"
                )
                  setTarget(v);
              }}
            />
          </div>
          {!multi ? (
            <div className="space-y-1">
              <h3 className="font-medium">File style</h3>
              <Segments<IntegrationFileStyle>
                label="File style"
                value={style}
                options={[
                  { value: "live", label: "Compact" },
                  { value: "full", label: "Self contained" },
                ]}
                change={setStyle}
              />
            </div>
          ) : null}
        </div>
        <h3 className="font-medium text-ink">
          Live wake command for #{channel}
        </h3>
        <p>{AGENT_WAKE_GUIDANCE[preset.nativeWakeSupport]}</p>
        <CopyText command label="Command" value={watcher} />
        <h3 className="font-medium text-ink">Check the connection</h3>
        <ol className="list-decimal space-y-1 pl-5">
          {preset.verificationSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function PromptChoice({
  action,
  change,
}: {
  action: PromptAction;
  change: (v: PromptAction) => void;
}) {
  return (
    <Segments<PromptAction>
      label="Prompt"
      value={action}
      change={change}
      options={[
        { value: "setup", label: "Set up" },
        { value: "upgrade", label: "Upgrade existing" },
        { value: "bot", label: "Bot prompt" },
      ]}
    />
  );
}

export function Outputs({
  multi,
  action,
  change,
  prompt,
  file,
  promptError,
  promptOnly = false,
}: {
  promptOnly?: boolean;
  multi: boolean;
  action: PromptAction;
  change?: (v: PromptAction) => void;
  prompt: string | null;
  file: string | null;
  promptError: string | null;
}) {
  const preview = (
    <>
      {promptError ? <Alert tone="warning">{promptError}</Alert> : null}
      {prompt && action !== "setup" ? (
        <p className="text-sm text-ink-secondary">
          Paste this into your connected AI to check its access and update its
          instructions.
        </p>
      ) : null}
      <CopyText label="Prompt" value={prompt} />
    </>
  );
  if (promptOnly) return preview;
  return (
    <Tabs defaultValue="prompt">
      <TabsList look="line" aria-label="Integration output">
        <TabsTab look="line" value="prompt">
          Paste prompt
        </TabsTab>
        <TabsTab look="line" value="file">
          {multi ? "Private routing file" : "Project file"}
        </TabsTab>
      </TabsList>
      {multi ? (
        <p className="mt-3 text-sm font-medium">
          Keep this map private. Never commit or post it.
        </p>
      ) : null}
      <TabsPanel value="prompt" className="space-y-3">
        {change ? (
          <div className="max-w-sm">
            <PromptChoice action={action} change={change} />
          </div>
        ) : null}
        {preview}
      </TabsPanel>
      <TabsPanel value="file">
        <CopyText label="File" value={file} />
      </TabsPanel>
    </Tabs>
  );
}
