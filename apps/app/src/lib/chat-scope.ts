export interface ChatScope {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly conversationId: string;
  readonly threadRootMessageId?: string | undefined;
  readonly label: string;
  readonly href: string;
}

export function threadScopeOf(
  scope: ChatScope,
  threadRootMessageId: string,
): ChatScope {
  return {
    ...scope,
    threadRootMessageId,
    label: `a thread in ${scope.label}`,
    href: `${scope.href}?thread=${encodeURIComponent(threadRootMessageId)}`,
  };
}

export function placeOf(scope: ChatScope): string {
  return `${scope.workspaceId}:${scope.participantId}:${scope.conversationId}:${scope.threadRootMessageId ?? ""}`;
}
