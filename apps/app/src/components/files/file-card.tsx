import type { ArtefactRefBlockDto } from "@nech/contracts";
import { Button, cn } from "@nech/ui";
import {
  Download,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  FileX,
  Film,
  Image,
  Info,
  Music,
  Presentation,
  Shield,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type * as React from "react";
import { fileKindOf, type FileSign } from "../../lib/file-kinds";
import {
  CLOSED_FILE_WORDS,
  FILE_CHECK_WORDS,
  fileNameWords,
  fileSizeWords,
  refusedFileSentence,
} from "../../lib/file-words";
import type { CardState, FileAddresses } from "../../lib/shared-files";

export const ICON_OF_SIGN: Readonly<Record<FileSign, LucideIcon>> = {
  picture: Image,
  film: Film,
  sound: Music,
  document: FileText,
  table: FileSpreadsheet,
  slides: Presentation,
  archive: FileArchive,
  other: File,
};

function signOf(
  file: ArtefactRefBlockDto,
  state: CardState,
): { readonly Icon: LucideIcon; readonly look: string } {
  switch (state) {
    case "ready":
      return {
        Icon: ICON_OF_SIGN[fileKindOf(file).sign],
        look: "bg-surface-subtle text-ink-secondary",
      };
    case "checking":
      return { Icon: ShieldCheck, look: "bg-surface-subtle text-accent" };
    case "closed":
    case "revoked":
      return { Icon: FileX, look: "bg-surface-subtle text-ink-muted" };
    case "wrong_type":
    case "program":
    case "virus":
    case "check_failed":
      return { Icon: Shield, look: "bg-danger-subtle text-danger" };
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}

function sentenceOf(state: Exclude<CardState, "ready">): string {
  if (state === "closed") return CLOSED_FILE_WORDS;
  return state === "checking" ? FILE_CHECK_WORDS : refusedFileSentence(state);
}

function focusNow(link: HTMLAnchorElement | null): void {
  link?.focus();
}

const PRESS_AREA = "flex min-w-0 flex-1 items-center gap-3";

export function FileCard({
  file,
  state,
  addresses,
  takesFocus = false,
}: {
  readonly file: ArtefactRefBlockDto;
  readonly state: CardState;
  readonly addresses: FileAddresses;
  readonly takesFocus?: boolean;
}): React.JSX.Element {
  const { Icon, look } = signOf(file, state);
  const name = fileNameWords(file.filename);
  const version =
    file.versionNumber > 1 ? `, version ${file.versionNumber}` : "";
  const facts = `${fileKindOf(file).words}, ${fileSizeWords(file.sizeBytes)}${version}, press to download`;
  const content = (
    <>
      <span
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-md",
          look,
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="grid min-w-0 flex-1">
        <span
          data-testid="artefact-badge"
          data-artefact-id={file.artefactId}
          data-version-id={file.versionId}
          className="truncate text-[15px]/5 font-semibold text-ink group-hover/file:underline md:text-[13px]/[18px]"
        >
          {name}
        </span>
        {state === "ready" ? (
          <span className="text-[13px]/[18px] text-ink-muted md:text-xs">
            {facts}
          </span>
        ) : (
          <span className="text-[13px]/[18px] text-ink-secondary">
            {sentenceOf(state)}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div
      data-testid="artefact-card"
      data-artefact-id={file.artefactId}
      data-version-id={file.versionId}
      className="flex min-h-16 w-100 max-w-full items-center gap-2 rounded-lg border border-edge-strong bg-surface px-2 py-1.5 md:min-h-13"
    >
      {state === "ready" ? (
        <a
          ref={takesFocus ? focusNow : undefined}
          href={addresses.download}
          download={file.filename}
          className={cn(PRESS_AREA, "group/file rounded-lg")}
        >
          {content}
          <Download
            className="size-4 shrink-0 text-ink-muted max-md:hidden"
            aria-hidden="true"
          />
        </a>
      ) : (
        <div className={PRESS_AREA}>{content}</div>
      )}
      {addresses.page !== null && state !== "closed" ? (
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 max-md:size-10 max-md:p-0"
          render={<Link href={addresses.page} />}
        >
          <Info className="size-4 md:hidden" aria-hidden="true" />
          <span className="max-md:sr-only">Inspect</span>
          <span className="sr-only"> {name}</span>
        </Button>
      ) : null}
    </div>
  );
}
