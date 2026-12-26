import type { ConnectionSummaryDto } from "@nech/contracts";
import type * as React from "react";
import type { AiTasks } from "../../lib/ai-tasks";
import type { AiTrouble } from "../../lib/ai-trouble";
import type {
  ContactAction,
  ContactRow,
  InvitationRow,
} from "../../lib/contacts-model";
import type { NotDecidedItem } from "../../lib/decision-news";
import type { GuestRow } from "../../lib/guest-rows";
import type { ItemMemory } from "../../lib/item-memory";
import type { PeoplePlace } from "../../lib/people-address";
import type { DirectoryRow } from "../../lib/people-directory-model";
import type { PersonGroup } from "../../lib/people-list";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { ProfileDraft } from "./profile-draft";

export interface PeopleNews {
  readonly text: string;
  readonly action?: {
    readonly label: string;
    readonly onPress: () => void;
  };
}

export interface PeoplePaneProps {
  readonly view: WorkspaceShellView;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly nowMs: number;
  readonly hrefOf: (place: PeoplePlace) => string;
  readonly onOpen: (place: PeoplePlace) => void;
  readonly onClose: () => void;
  readonly onNews: (news: PeopleNews) => void;
  readonly onChanged: () => Promise<void>;
}

export interface ParticipantPaneProps extends PeoplePaneProps {
  readonly participantId: string;
  readonly drafts: ItemMemory<ProfileDraft>;
  readonly person: PersonGroup | null;
  readonly ai: DirectoryRow | null;
  readonly trouble: AiTrouble | null;
  readonly tasks: AiTasks | null;
  readonly connections: readonly ConnectionSummaryDto[] | undefined;
}

export type GuestRead =
  | { readonly kind: "running" | "done" }
  | { readonly kind: "failed"; readonly onRetry: () => void };

export interface GuestPaneProps extends PeoplePaneProps {
  readonly guest: GuestRow;
  readonly read?: GuestRead;
  readonly isBusy: boolean;
  readonly error: string | null;
  readonly onErrorClosed: () => void;
  readonly onAct: (contact: ContactRow, action: ContactAction) => Promise<void>;
}

export interface LinksPaneProps extends PeoplePaneProps {
  readonly mayManage: boolean;
  readonly links: readonly InvitationRow[] | undefined;
  readonly hasReadFailed: boolean;
  readonly onInvite: (() => void) | null;
  readonly onRetry: () => void;
  readonly managed: ReadonlySet<string>;
  readonly isBusy: boolean;
  readonly failures: readonly NotDecidedItem[];
  readonly onFailureClosed: (itemId: string) => void;
  readonly onStop: (link: InvitationRow) => Promise<void>;
}
