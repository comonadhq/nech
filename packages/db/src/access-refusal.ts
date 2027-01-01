export function describeAccessRefusal(action: string): string {
  return `Only the owner of an AI can ${action}. If this AI has no owner, an owner or admin of the Workspace can set one. For a service, only an owner or admin of the Workspace can do this.`;
}

export const POLICY_REFUSAL =
  "Only a person who manages this Channel can change its Policy or the Policy of its Requests. Only an owner or admin of the Workspace can change each other Policy.";

export const GUEST_TOKEN_REFUSAL =
  "Only a person who manages each Channel of this guest can replace its token. To stop the guest now, an owner of its first Channel, or an owner or admin of the Workspace, can end its access.";

export const TOPIC_WAITS_REFUSAL =
  "The first message of this link answers somebody outside, so your person reads it first. Send it with messages_send, and share its thread after your person sent it.";

export const REFUSED_TEXT_REFUSAL =
  "your person did not send this text, so do not send it again. Ask your person what to say";
