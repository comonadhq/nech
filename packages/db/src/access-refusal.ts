export function describeAccessRefusal(action: string): string {
  return `Only the owner of an AI can ${action}. If this AI has no owner, an owner or admin of the Workspace can set one. For a service, only an owner or admin of the Workspace can do this.`;
}
