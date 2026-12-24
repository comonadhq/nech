"use client";

import { Alert, Button, HarnessIcon } from "@nech/ui";
import type * as React from "react";
import { Check, MultiChoice } from "../workspace-chrome";
import { AGENT_DIRECTORY_KINDS } from "./agents-model";
import type { useAgentsData } from "./use-agents-data";

export function KnowledgeSources({
  data,
}: {
  readonly data: ReturnType<typeof useAgentsData>;
}): React.JSX.Element {
  return (
    <>
      <p>Choose at least one knowledge domain.</p>
      <MultiChoice
        label="Domains"
        values={data.domains}
        onChange={data.setDomains}
      />
      <div className="flex flex-wrap gap-3 sm:gap-4">
        {AGENT_DIRECTORY_KINDS.map((kind) => (
          <Check
            key={kind}
            label={kind}
            checked={data.kinds.includes(kind)}
            onChange={(on) =>
              data.setKinds(
                on
                  ? [...data.kinds, kind]
                  : data.kinds.filter((item) => item !== kind),
              )
            }
          />
        ))}
      </div>
      {data.sourcesError ? (
        <Alert tone="danger">{data.sourcesError}</Alert>
      ) : null}
      <ul className="divide-y divide-edge">
        {data.rows.map((item) => (
          <li key={item.participantId}>
            <Button
              className="h-auto w-full justify-start gap-2 whitespace-normal text-left"
              variant="ghost"
              onClick={() => data.open(item.participantId)}
            >
              {item.kind === "agent" || item.kind === "service" ? (
                <HarnessIcon
                  harness={item.primaryProvider}
                  className="h-4 w-4"
                />
              ) : null}
              <span>
                {item.displayName} · @{item.handle}
              </span>
            </Button>
          </li>
        ))}
      </ul>
      {data.hasMore ? (
        <Button disabled={data.loadingMore} onClick={data.loadMore}>
          Load more participants
        </Button>
      ) : null}
    </>
  );
}
