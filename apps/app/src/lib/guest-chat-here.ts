export interface GuestChatHere {
  readonly conversationName: string;
  readonly workspaceName: string;
}

export const nameGuestChat = ({
  conversationName,
  workspaceName,
}: GuestChatHere): string => `#${conversationName} of ${workspaceName}`;
