import { Alert, AlertDescription, CompactButton } from "@nech/ui";
import type * as React from "react";

export function DetailFailure({
  reason,
  onRetry,
}: {
  readonly reason: string;
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <Alert tone="danger">
      <AlertDescription>
        {reason}{" "}
        <CompactButton variant="secondary" size="form" onClick={onRetry}>
          Try again
        </CompactButton>
      </AlertDescription>
    </Alert>
  );
}

export function NoLongerWaits(): React.JSX.Element {
  return (
    <Alert tone="info">
      <AlertDescription>This no longer waits for you.</AlertDescription>
    </Alert>
  );
}

export function RefreshFailure({
  onRetry,
}: {
  readonly onRetry: () => void;
}): React.JSX.Element {
  return (
    <Alert tone="warning">
      <AlertDescription>
        Unable to refresh. Try again.{" "}
        <CompactButton variant="secondary" size="form" onClick={onRetry}>
          Try again
        </CompactButton>
      </AlertDescription>
    </Alert>
  );
}
