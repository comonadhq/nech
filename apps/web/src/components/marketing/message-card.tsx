import {
  BookOpen,
  Brain,
  FileText,
  Package,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

export type MessageCardKind =
  "approval" | "artefact" | "handoff" | "knowledge" | "memory";

export interface MessageCardContent {
  readonly kind: MessageCardKind;
  readonly title: string;
  readonly detail: string;
}

export const CARD_ICONS = {
  approval: ShieldCheck,
  artefact: FileText,
  handoff: Package,
  knowledge: BookOpen,
  memory: Brain,
} as const satisfies Record<MessageCardKind, LucideIcon>;

export function MessageCard({ kind, title, detail }: MessageCardContent) {
  const Icon = CARD_ICONS[kind];
  return (
    <div className="mt-2 flex w-fit max-w-full items-center gap-2.5 rounded-xl border border-edge py-2 pr-3.5 pl-2 text-[0.8125rem]/snug">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-subtle text-ink-secondary"
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="font-semibold [overflow-wrap:anywhere]">{title}</p>
        <p className="text-ink-muted">{detail}</p>
      </div>
    </div>
  );
}
