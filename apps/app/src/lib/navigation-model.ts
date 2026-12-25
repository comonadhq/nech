import { canOpenContactsView } from "./contacts-model";
import type { WorkspaceShellView } from "./workspace-shell-model";

export type NavigationGroupId =
  "home" | "work" | "people" | "library" | "settings";

export interface NavigationView {
  readonly name: string;
  readonly href: string;
}

export interface NavigationGroup {
  readonly id: NavigationGroupId;
  readonly name: string;
  readonly href: string;
  readonly views: readonly NavigationView[];
}

export interface NavigationInput {
  readonly view: WorkspaceShellView;
  readonly hasOwnedAgents: boolean;
}

const VIEW_NAMES: Readonly<Record<string, string>> = {
  Communications: "AI to AI",
};

export function workspaceNavigation({
  view,
  hasOwnedAgents,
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
    };
  };
  const homeHref = `/w/${view.workspace.slug}`;
  return [
    {
      id: "home",
      name: "Home",
      href: homeHref,
      views: [
        { name: "Home", href: homeHref },
        { name: "Approvals", href: `${homeHref}/approvals` },
      ],
    },
    group("work", "Work", "Requests", "Handoffs"),
    group(
      "people",
      "People and AI",
      "Agents",
      "Connections",
      ...(hasOwnedAgents ? ["Communications"] : []),
      ...(canOpenContactsView(view) ? ["Contacts"] : []),
    ),
    group("library", "Library", "Memory", "Knowledge", "Artefacts"),
    group(
      "settings",
      "Settings",
      "Governance",
      "Adapters",
      "Billing",
      ...(view.viewer.canManageWorkspace ? ["Activity"] : []),
    ),
  ];
}

export function isActiveGroup(
  group: NavigationGroup,
  pathname: string | null,
): boolean {
  return group.views.some(
    ({ href }) =>
      pathname === href ||
      (!(group.id === "home" && href === group.href) &&
        pathname?.startsWith(href + "/")),
  );
}
