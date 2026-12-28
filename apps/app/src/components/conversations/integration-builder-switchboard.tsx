import type { IntegrationConfig, IntegrationMode } from "@nech/contracts";
import {
  Alert,
  Badge,
  HarnessIcon,
  Label,
  SegmentedControl,
  SegmentedControlItem,
  Switch,
} from "@nech/ui";
import {
  ArrowLeftRight,
  ArrowRight,
  GitBranch,
  Hash,
  FolderGit2,
} from "lucide-react";
import { useId } from "react";
import type { IntegrationClient } from "../../lib/integration-builder-model";

const modes = [
  { value: "updates_only", label: "Updates only", icon: ArrowRight },
  { value: "two_way", label: "Two way", icon: ArrowLeftRight },
  { value: "full_workflow", label: "Full workflow", icon: GitBranch },
] as const;

export function Segments<T extends string>({
  label,
  options,
  value,
  change,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  change: (value: T) => void;
}) {
  return (
    <SegmentedControl<T>
      density="bar"
      aria-label={label}
      value={value}
      className="w-full touch:[--nech-size-control:var(--nech-size-form)]"
      onValueChange={(v) => {
        if (v !== null) change(v);
      }}
    >
      {options.map((o) => (
        <SegmentedControlItem
          key={o.value}
          value={o.value}
          className="min-w-0 grow text-center"
        >
          {o.label}
        </SegmentedControlItem>
      ))}
    </SegmentedControl>
  );
}

export function Switchboard({
  client,
  config,
  channelSlug,
  count,
  status,
  summary,
}: {
  client: IntegrationClient;
  config: IntegrationConfig;
  channelSlug: string;
  count: number | null;
  status: string;
  summary: string;
}) {
  const mode = modes.find((item) => item.value === config.mode);
  const Icon = mode?.icon ?? ArrowRight;
  const Target = count === null ? Hash : FolderGit2;
  return (
    <div className="space-y-3 border-b border-edge pb-4">
      <div className="grid grid-cols-[1fr_minmax(5rem,30%)_1fr] items-center gap-2 text-center">
        <div className="flex min-w-0 flex-col items-center gap-1">
          <HarnessIcon harness={client.provider} className="size-5 text-ink" />
          <strong className="max-w-full font-semibold">
            <span className="line-clamp-2">
              {client.nickname ?? client.name}
            </span>
            {client.owner ? (
              <span className="block text-xs font-normal text-ink-secondary">
                {client.owner}
              </span>
            ) : null}
          </strong>
          <Badge className="max-w-full whitespace-normal">
            {client.membership === "member"
              ? "In #" + channelSlug
              : client.membership === "outside"
                ? "Not in this channel"
                : "Preset"}
          </Badge>
        </div>
        <div className="space-y-1 text-xs font-medium text-accent">
          <div className="flex items-center gap-1" aria-hidden="true">
            <span className="grow border-t border-accent" />
            <Icon className="size-5" />
            <span className="grow border-t border-accent" />
          </div>
          <span>{mode?.label}</span>
        </div>
        <div className="flex min-w-0 flex-col items-center gap-1">
          <Target className="size-5 text-ink-muted" aria-hidden="true" />
          <strong className="max-w-full font-semibold">
            {count === null
              ? "#" + channelSlug
              : count === 1
                ? "1 project"
                : count + " projects"}
          </strong>
          <Badge tone={status === "Unset" ? "neutral" : "accent"}>
            {status}
          </Badge>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-1">
        {config.screenshots ? <Badge>Screenshots</Badge> : null}
        {config.sharedFacts ? <Badge>Shared facts</Badge> : null}
        <Badge>{config.detail === "structured" ? "Structured" : "Brief"}</Badge>
      </div>
      <p className="text-center text-sm text-ink-secondary">{summary}</p>
    </div>
  );
}

function Sharing({
  label,
  checked,
  change,
}: {
  label: string;
  checked: boolean;
  change: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-2">
      <Label className="grow cursor-pointer font-normal leading-5" htmlFor={id}>
        <span className="block py-2.5 touch:py-3">{label}</span>
      </Label>
      <Switch
        id={id}
        aria-label={label}
        checked={checked}
        onCheckedChange={change}
      />
    </div>
  );
}

export function Participation({
  config,
  change,
}: {
  config: IntegrationConfig;
  change: (config: IntegrationConfig) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <h3 className="font-medium">How it takes part</h3>
        <Segments<IntegrationMode>
          label="How it takes part"
          value={config.mode}
          options={modes}
          change={(mode) => change({ ...config, mode })}
        />
      </div>
      <div>
        <h3 className="font-medium">What it shares</h3>
        <Sharing
          label="Screenshots and images"
          checked={config.screenshots}
          change={(screenshots) => change({ ...config, screenshots })}
        />
        <Sharing
          label="Structured reports for Home"
          checked={config.detail === "structured"}
          change={(v) =>
            change({ ...config, detail: v ? "structured" : "brief" })
          }
        />
        <Sharing
          label="Shared facts"
          checked={config.sharedFacts}
          change={(sharedFacts) => change({ ...config, sharedFacts })}
        />
      </div>
    </div>
  );
}

export function MissingPermissions({
  missing,
}: {
  missing: readonly string[];
}) {
  return missing.length ? (
    <Alert tone="warning">
      This connection needs permission to{" "}
      {new Intl.ListFormat("en-GB").format(missing)}.
    </Alert>
  ) : null;
}
