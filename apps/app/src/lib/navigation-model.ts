import { buildSettingsRulesHref } from "./rules-for-ai-model";
import { canOpenContactsView } from "./contacts-model";
import { buildPeopleHref } from "./people-address";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type NavigationGroupId =
  "home" | "chats" | "work" | "people" | "library" | "settings";

export interface NavigationView {
  readonly name: string;
  readonly href: string;
}

export interface NavigationGroup {
  readonly id: NavigationGroupId;
  readonly name: string;
  readonly href: string;
  readonly views: readonly NavigationView[];
  readonly otherPaths: readonly string[];
}

export interface NavigationInput {
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
}

const VIEW_NAMES: Readonly<Record<string, string>> = {
  Agents: "People and AI",
};

export function workspaceNavigation({
  view,
}: NavigationInput): readonly NavigationGroup[] {
  const group = (
    id: NavigationGroupId,
    name: string,
    first: string,
    ...others: readonly string[]
  ): NavigationGroup => {
    const views = [first, ...others].map((viewName) => ({
      name: VIEW_NAMES[viewName] ?? viewName,
      href: `/w/${view.workspace.slug}/${viewName.toLowerCase()}`,
    }));
    return {
      id,
      name,
      href: `/w/${view.workspace.slug}/${first.toLowerCase()}`,
      views,
      otherPaths: [],
    };
  };
  const homeHref = `/w/${view.workspace.slug}`;
  return [
    {
      id: "home",
      name: "Home",
      href: homeHref,
      views: [{ name: "Home", href: homeHref }],
      otherPaths: [],
    },
    group("work", "Work", "Work"),
    {
      ...group("people", "People and AI", "Agents"),
      otherPaths: [`${homeHref}/connections`, `${homeHref}/communications`],
    },
    group("library", "Library", "Memory", "Knowledge", "Artefacts"),
    {
      ...group(
        "settings",
        "Settings",
        "Settings",
        "Adapters",
        "Billing",
        ...(view.viewer.canManageWorkspace ? ["Activity"] : []),
      ),
      otherPaths: [`${homeHref}/governance`],
    },
  ];
}

export function phoneNavigation(
  input: NavigationInput,
): readonly NavigationGroup[] {
  const base = `/w/${input.view.workspace.slug}`;
  const chats: NavigationGroup = {
    id: "chats",
    name: "Chats",
    href: `${base}/chats`,
    views: [{ name: "Chats", href: `${base}/chats` }],
    otherPaths: [`${base}/channels`, `${base}/dm`],
  };
  return workspaceNavigation(input).flatMap((group) =>
    group.id === "home" ? [group, chats] : [group],
  );
}

export function formatCount(count: number): string {
  return count > 99 ? "99+" : String(count);
}

export function listWorkShortcuts(
  workspaceSlug: string,
): readonly NavigationView[] {
  const work = `/w/${workspaceSlug}/work`;
  return [
    { name: "New request", href: `${work}?new=request` },
    { name: "Requests", href: `${work}?kind=request` },
    {
      name: "Handoffs, work that somebody passed on",
      href: `${work}?kind=handoff`,
    },
    { name: "Approvals", href: `${work}?view=approvals` },
  ];
}

export function listPeopleShortcuts({
  view,
  hasOwnedAgents,
}: NavigationInput): readonly NavigationView[] {
  const base = `/w/${view.workspace.slug}`;
  return [
    ...(canOpenContactsView(view)
      ? [
          {
            name: "Guests",
            href: buildPeopleHref(view.workspace.slug, { show: "guests" }),
          },
        ]
      : []),
    { name: "Connections and keys", href: `${base}/connections` },
    ...(hasOwnedAgents
      ? [{ name: "AI to AI", href: `${base}/communications` }]
      : []),
  ];
}

export function isActiveGroup(
  group: NavigationGroup,
  pathname: string | null,
): boolean {
  return [...group.views.map(({ href }) => href), ...group.otherPaths].some(
    (href) =>
      pathname === href ||
      (!(group.id === "home" && href === group.href) &&
        pathname?.startsWith(href + "/")),
  );
}

export function rulesShortcut(
  slug: string,
  query: string,
): readonly NavigationView[] {
  const name = "Rules for AI";
  return [
    name,
    "Settings",
    "Governance",
    "Policy",
    "wake",
    "hop",
    "chain",
    "quiet hours",
  ].some((word) => word.toLowerCase().includes(query.trim().toLowerCase()))
    ? [{ name, href: buildSettingsRulesHref(slug) }]
    : [];
}
