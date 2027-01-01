import type { ParticipantProfileDto } from "@nech/contracts";
import { CompactButton, PaneSection } from "@nech/ui";
import type * as React from "react";
import type { ParticipantPaneProps } from "./pane-props";
import { AiSign } from "./people-row-parts";
import { PaneRow, Topics } from "./profile-parts";
import { OpenTasks } from "./profile-tasks";

export function PersonPaneContent({
  view,
  profile,
  person,
  nowMs,
  hrefOf,
  onOpen,
  onEdit,
}: Pick<
  ParticipantPaneProps,
  "view" | "person" | "nowMs" | "hrefOf" | "onOpen"
> & {
  readonly profile: ParticipantProfileDto;
  readonly onEdit: () => void;
}): React.JSX.Element {
  const { participantId, displayName, active } = profile;
  const isYou = participantId === view.viewer.participantId;
  return (
    <>
      <Topics
        title={
          isYou
            ? "Others can ask you about"
            : active
              ? `Ask ${displayName} about`
              : `Others could ask ${displayName} about`
        }
        workspaceSlug={view.workspace.slug}
        profile={profile}
        empty={
          isYou
            ? "Say what others can ask you."
            : active
              ? `${displayName} did not write this yet.`
              : null
        }
        end={
          isYou && active ? (
            <CompactButton
              variant="ghost"
              aria-label="Edit what others can ask you"
              onClick={onEdit}
            >
              Edit
            </CompactButton>
          ) : null
        }
      />
      {person === null ? null : (
        <PaneSection
          title={isYou ? "Your AIs" : "AIs"}
          fact={person.rows.length === 0 ? undefined : person.rows.length}
        >
          {person.rows.length === 0 ? (
            <p className="text-ink-secondary">
              {isYou
                ? "You have no AI here yet."
                : `${displayName} has no AI here yet.`}
            </p>
          ) : (
            <ul>
              {person.rows.map((ai) => {
                const place = {
                  kind: "participant",
                  participantId: ai.participantId,
                } as const;
                return (
                  <PaneRow
                    key={ai.participantId}
                    lead={<AiSign ai={ai} />}
                    title={ai.name}
                    end={ai.topics.join(", ")}
                    href={hrefOf(place)}
                    onOpen={() => onOpen(place)}
                  />
                );
              })}
            </ul>
          )}
        </PaneSection>
      )}
      <OpenTasks
        title={isYou ? "Your open tasks" : "Open tasks that you can see"}
        view={view}
        participantId={participantId}
        known={null}
        nowMs={nowMs}
      />
    </>
  );
}
