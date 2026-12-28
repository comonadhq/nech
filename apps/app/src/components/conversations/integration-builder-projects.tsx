import type { WorkspaceShellChannelDto } from "@nech/contracts";
import { CompactButton } from "@nech/ui";
import { Plus, Trash2 } from "lucide-react";
import type {
  ProjectRow,
  ProjectEdit,
} from "../../lib/integration-builder-model";
import { Choice, TextField } from "../chrome/workspace-controls";

export function ProjectRows({
  rows,
  channels,
  edit,
}: {
  rows: readonly ProjectRow[];
  channels: readonly WorkspaceShellChannelDto[];
  edit: (edit: ProjectEdit) => void;
}) {
  const options = channels
    .filter((c) => !c.archivedAt)
    .map((c) => ({ id: c.conversationId, label: "#" + c.slug }));
  return (
    <div className="space-y-3">
      {rows.map(({ id, conversationId, repository }, index) => (
        <div
          className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 @xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]"
          key={id}
        >
          <div className="col-span-full min-w-0 @xl:col-span-1">
            <Choice
              label={"Channel " + (index + 1)}
              options={options}
              value={
                options.some((o) => o.id === conversationId)
                  ? conversationId
                  : ""
              }
              onChange={(value) =>
                edit({ kind: "update", id, change: { conversationId: value } })
              }
            />
          </div>
          <TextField
            label={"Repository " + (index + 1)}
            value={repository}
            onChange={(value) =>
              edit({ kind: "update", id, change: { repository: value } })
            }
          />
          <CompactButton
            size="bar-icon"
            className="touch:size-11"
            variant="ghost"
            aria-label={"Remove project " + (index + 1)}
            disabled={rows.length === 1}
            onClick={() => edit({ kind: "remove", id })}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </CompactButton>
        </div>
      ))}
      <CompactButton
        variant="secondary"
        size="form"
        onClick={() => edit({ kind: "add", channels })}
      >
        <Plus aria-hidden="true" className="size-4" />
        Add project
      </CompactButton>
    </div>
  );
}
