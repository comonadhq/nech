"use client";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import {
  directions,
  policies,
  providers,
  states,
  targets,
  type Destination,
  type SyncChanges,
} from "../../lib/channel-sync";
import { Credentials } from "./credentials";
import { saveSync, type Sync } from "./sync-context";

function Choice<T extends string>({
  label,
  options,
  value,
  change,
  disabled,
}: {
  label: string;
  options: Record<T, string>;
  value: T;
  change: (value: T) => void;
  disabled?: boolean;
}) {
  const values = Object.keys(options).filter((key): key is T =>
    Object.hasOwn(options, key),
  );
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const selected = values.find((key) => key === next);
        if (selected) change(selected);
      }}
    >
      <SelectLabel className="mb-1 block text-sm font-medium">
        {label}
      </SelectLabel>
      <SelectTrigger disabled={disabled ?? false}>
        <SelectValue>{options[value]}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectList>
          {values.map((key) => (
            <SelectItem key={key} value={key}>
              {options[key]}
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  );
}
function NewDestination({ sync, close }: { sync: Sync; close: () => void }) {
  const id = useId();
  const [provider, setProvider] = useState<Destination["provider"]>("slack");
  const [direction, setDirection] =
    useState<Destination["direction"]>("two_way");
  const [aiSyncMode, setPolicy] = useState<Destination["aiSyncMode"]>("hold");
  const create = useMutation({
    mutationFn: ({
      displayName,
      targetRef,
    }: {
      displayName: string;
      targetRef: string;
    }) =>
      saveSync(sync.base, {
        conversationId: sync.channel.conversationId,
        provider,
        direction,
        aiSyncMode,
        displayName,
        targetRef,
      }),
    onSuccess: async () => {
      await sync.refresh();
      close();
    },
  });
  return (
    <form
      method="post"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (!create.isPending)
          create.mutate({
            displayName: String(data.get("name")).trim(),
            targetRef: String(data.get("target")).trim(),
          });
      }}
    >
      <Choice
        label="Provider"
        value={provider}
        options={providers}
        change={setProvider}
      />
      <div>
        <Label htmlFor={id + "-name"}>Display name</Label>
        <Input
          id={id + "-name"}
          name="name"
          required
          maxLength={80}
          placeholder="Customer orders"
        />
      </div>
      <div>
        <Label htmlFor={id}>Destination</Label>
        <Input
          key={provider}
          id={id}
          name="target"
          placeholder={targets[provider]}
          required
          minLength={2}
          maxLength={255}
        />
      </div>
      <Choice
        label="Direction"
        options={directions}
        value={direction}
        change={setDirection}
      />
      <Choice
        label="AI messages"
        options={policies}
        value={aiSyncMode}
        change={setPolicy}
      />
      {direction !== "inbound" ? (
        <p className="text-sm text-ink-secondary">
          People’s messages go to {providers[provider]} unless they choose “Keep
          in Nech only”.
        </p>
      ) : null}
      {create.isError ? (
        <Alert tone="danger">
          <AlertDescription>
            Nech could not add this destination. Check the address and the list
            before you try again.
          </AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={create.isPending}>
          Save destination
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={close}
          disabled={create.isPending}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
function DestinationRow({ sync, item }: { sync: Sync; item: Destination }) {
  const [panel, setPanel] = useState<"credentials" | "disable" | null>(null);
  const update = useMutation({
    mutationFn: (change: SyncChanges) =>
      saveSync(sync.base + "/" + item.id, change, "PATCH"),
    onSuccess: (_, change) => {
      if (change.status === "disabled") sync.rememberDisabled(item);
      setPanel(null);
    },
    onSettled: sync.refresh,
  });
  const editable = sync.canManage && item.status !== "disabled";
  const active = item.status === "active";
  return (
    <li className="min-w-0 space-y-2 border-b border-edge py-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="font-medium">{item.displayName}</strong>
        <Badge>{providers[item.provider]}</Badge>
        <Badge>{states[item.status]}</Badge>
      </div>
      <p className="text-ink-secondary">
        <span>{item.targetRef}</span> · {directions[item.direction]}
      </p>
      {editable ? (
        <>
          <Choice
            label="AI messages"
            options={policies}
            value={item.aiSyncMode}
            disabled={update.isPending}
            change={(aiSyncMode) => update.mutate({ aiSyncMode })}
          />
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              aria-expanded={panel === "credentials"}
              onClick={() =>
                setPanel(panel === "credentials" ? null : "credentials")
              }
            >
              Credentials
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={update.isPending}
              onClick={() =>
                update.mutate({ status: active ? "paused" : "active" })
              }
            >
              {active ? "Pause" : "Resume"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="text-danger"
              disabled={update.isPending}
              onClick={() => setPanel("disable")}
            >
              Disable
            </Button>
          </div>
          {panel === "credentials" ? (
            <Credentials sync={sync} id={item.id} />
          ) : null}
          {panel === "disable" ? (
            <div className="space-y-2">
              <p>
                Disable {item.displayName}? Copies already sent stay there. To
                reconnect, add the destination again.
              </p>
              <Button
                type="button"
                size="sm"
                variant="danger"
                disabled={update.isPending}
                onClick={() => update.mutate({ status: "disabled" })}
              >
                Disable destination
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setPanel(null)}
              >
                Cancel
              </Button>
            </div>
          ) : null}
          {update.isError ? (
            <Alert tone="danger">
              <AlertDescription>
                Nech could not update this destination. Check its status and try
                again.
              </AlertDescription>
            </Alert>
          ) : null}
        </>
      ) : (
        <p>{policies[item.aiSyncMode]}</p>
      )}
    </li>
  );
}
export function Destinations({ sync }: { sync: Sync }) {
  const [adding, setAdding] = useState(false);
  if (adding && sync.canManage)
    return <NewDestination sync={sync} close={() => setAdding(false)} />;
  const items = [...sync.destinations, ...sync.disabled];
  return (
    <div className="space-y-3">
      {items.length ? (
        <ul>
          {items.map((item) => (
            <DestinationRow key={item.id} sync={sync} item={item} />
          ))}
        </ul>
      ) : (
        <p className="text-sm">This channel has no destinations.</p>
      )}
      {sync.canManage ? (
        <Button type="button" onClick={() => setAdding(true)}>
          Add destination
        </Button>
      ) : (
        <p className="text-sm text-ink-secondary">
          A channel manager, workspace owner or admin can change destinations.
        </p>
      )}
    </div>
  );
}
