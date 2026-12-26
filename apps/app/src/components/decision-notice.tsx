"use client";

import { Alert, AlertDescription, Button } from "@nech/ui";
import * as React from "react";

export function DecisionNotice({
  isUnknown,
  refusal,
  canSend,
  onSendAgain,
  again = "Send again",
  before,
  otherNews = null,
  children,
}: {
  readonly isUnknown: boolean;
  readonly refusal: string | null;
  readonly canSend: boolean;
  readonly onSendAgain: (event: { readonly detail: number }) => void;
  readonly again?: string;
  readonly before?: React.ReactNode;
  readonly otherNews?: string | null;
  readonly children?: React.ReactNode;
}): React.JSX.Element {
  const noticeRef = React.useRef<HTMLDivElement>(null);
  const news = isUnknown ? "unknown" : (refusal ?? otherNews);
  React.useEffect(() => {
    if (news === null) return;
    const { activeElement } = document;
    if (activeElement === null || activeElement === document.body)
      noticeRef.current?.focus({ preventScroll: true });
    noticeRef.current?.scrollIntoView({ block: "nearest" });
  }, [news]);
  return (
    <div
      ref={noticeRef}
      tabIndex={-1}
      className="space-y-3 empty:hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
    >
      {isUnknown ? (
        <Alert tone="warning">
          <AlertDescription>
            The result is unknown.{" "}
            {again === "Send again" ? again : "Try again"} to finish. The server
            counts it only once.
          </AlertDescription>
          <div className="mt-2 flex flex-wrap gap-2">
            {before}
            <Button
              size="lg"
              data-decision="send-again"
              disabled={!canSend}
              onClick={onSendAgain}
            >
              {again}
            </Button>
          </div>
        </Alert>
      ) : null}
      {isUnknown || refusal === null ? null : (
        <Alert tone="danger">
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      )}
      {children}
    </div>
  );
}
