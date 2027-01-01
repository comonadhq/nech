import {
  Button,
  ListGroup,
  useColorScheme,
  useSendKey,
  SegmentedControl,
  SegmentedControlItem,
} from "@nech/ui";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { COLOR_SCHEMES, SEND_KEYS } from "../chrome/account-menu";
import { GuestLimitsCard } from "./guest-limits-card";
import type { GovernanceClientProps } from "./use-governance-data";

export const rowClass =
  "h-auto whitespace-normal min-h-9 max-md:min-h-11 touch:min-h-11 w-full justify-between rounded-none text-left font-normal text-ink [overflow-wrap:anywhere] focus-visible:-outline-offset-2";

export function SettingsLink({
  href,
  children,
}: {
  readonly href: string;
  readonly children: string;
}) {
  return (
    <li>
      <Button
        variant="ghost"
        className={rowClass}
        render={<Link href={href} />}
      >
        {children}
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-ink-muted"
        />
      </Button>
    </li>
  );
}

function Preference<T extends string>({
  title,
  options,
  setting,
}: {
  readonly title: string;
  readonly options: readonly { value: T; label: string }[];
  readonly setting: readonly [T, (value: T) => void];
}) {
  const [value, change] = setting;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-1 text-sm">
      {title}
      <SegmentedControl
        aria-label={title}
        value={value}
        onValueChange={(v) => {
          if (v) change(v);
        }}
        className="max-w-full flex-wrap"
      >
        {options.map((item) => (
          <SegmentedControlItem
            key={item.value}
            value={item.value}
            className="min-w-0 data-[checked]:bg-surface data-[checked]:shadow-xs max-md:min-h-11 touch:min-h-11"
          >
            {item.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </li>
  );
}

export function PersonalSettings({ base }: { readonly base: string }) {
  return (
    <ListGroup title="You">
      <SettingsLink href={base + "/adapters"}>
        Personal email and Telegram
      </SettingsLink>
      <Preference
        title="Theme"
        options={COLOR_SCHEMES}
        setting={useColorScheme()}
      />
      <Preference
        title="Key to send a message"
        options={SEND_KEYS}
        setting={useSendKey()}
      />
    </ListGroup>
  );
}

export function WorkspaceSettings({
  workspaceSlug,
  role,
  initialGuestLimits,
}: Pick<
  GovernanceClientProps,
  "role" | "workspaceSlug" | "initialGuestLimits"
>) {
  const base = "/w/" + workspaceSlug;
  return (
    <>
      <ListGroup title="Workspace">
        <SettingsLink href={base + "/billing"}>Plan and usage</SettingsLink>
        {role !== "member" ? (
          <SettingsLink href={base + "/adapters"}>
            Shared email and Telegram settings
          </SettingsLink>
        ) : null}
        {role !== "member" ? (
          <li className="px-4 py-2">
            <GuestLimitsCard
              workspaceSlug={workspaceSlug}
              initialLimits={initialGuestLimits ?? null}
            />
          </li>
        ) : null}
      </ListGroup>
      {role !== "member" ? (
        <ListGroup title="History and data">
          <SettingsLink href={base + "/activity"}>Activity</SettingsLink>
          <SettingsLink href={base + "/activity?tab=retention"}>
            Retention
          </SettingsLink>
          {role === "owner" ? (
            <SettingsLink href={base + "/activity?tab=exports"}>
              Workspace export
            </SettingsLink>
          ) : null}
          {role === "owner" ? (
            <SettingsLink href={base + "/activity?tab=deletion"}>
              Deletion
            </SettingsLink>
          ) : null}
        </ListGroup>
      ) : null}
    </>
  );
}
