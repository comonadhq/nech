"use client";

import { nameMessageFiles, type GetHandoffResponseDto } from "@nech/contracts";
import {
  Button,
  CompactButton,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  CopyCodeBlock,
  PaneSection,
} from "@nech/ui";
import {
  Bookmark,
  ChevronDown,
  Download,
  EyeOff,
  FileText,
  Link2,
  MessageSquare,
} from "lucide-react";
import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import {
  describeExport,
  describeFactNow,
  describeHidden,
} from "../../lib/handoff-package";
import {
  formatByteSize,
  isAmbiguousSubmissionStatus,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { submitHandoffExport } from "../handoffs/handoffs-api";

type Detail = GetHandoffResponseDto;

function Thing({
  Icon,
  testId,
  children,
  end,
}: {
  readonly Icon: typeof FileText;
  readonly testId: string;
  readonly children: React.ReactNode;
  readonly end?: React.ReactNode;
}): React.JSX.Element {
  return (
    <li data-testid={testId} className="flex items-start gap-2">
      <Icon
        aria-hidden="true"
        className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted"
      />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere] [unicode-bidi:plaintext]">
        {children}
      </div>
      {end}
    </li>
  );
}

function Quiet({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return <p className="whitespace-pre-wrap text-ink-secondary">{children}</p>;
}

function DownloadLink({
  href,
  filename,
}: {
  readonly href: string;
  readonly filename: string;
}): React.JSX.Element {
  return (
    <CompactButton
      variant="secondary"
      size="form"
      aria-label={`Download ${filename}`}
      render={<a href={href} download={filename} />}
    >
      <Download aria-hidden="true" className="h-3.5 w-3.5" />
      Download
    </CompactButton>
  );
}

function Evidence({
  item,
  fileBase,
}: {
  readonly item: Detail["items"][number];
  readonly fileBase: string;
}): React.JSX.Element {
  if (item.redacted)
    return (
      <Thing Icon={EyeOff} testId="redacted-evidence-item">
        <Quiet>{describeHidden(item.reason)}</Quiet>
      </Thing>
    );
  if (item.itemKind === "message")
    return (
      <Thing Icon={MessageSquare} testId="evidence-message-item">
        <p className="whitespace-pre-wrap">
          {showHiddenCharacters(
            item.blocks
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("\n") || nameMessageFiles(item.blocks),
          )}
        </p>
        <Quiet>{item.senderDisplayName}</Quiet>
      </Thing>
    );
  return (
    <Thing
      Icon={FileText}
      testId="evidence-artefact-item"
      end={
        <DownloadLink
          href={`${fileBase}/${encodeURIComponent(item.artefactId)}/download?version=${item.versionNumber}`}
          filename={item.filename}
        />
      }
    >
      <p>{showHiddenCharacters(item.filename)}</p>
      <Quiet>{formatByteSize(item.sizeBytes)}</Quiet>
    </Thing>
  );
}

function GoesAlong({
  detail,
  fileBase,
}: {
  readonly detail: Detail;
  readonly fileBase: string;
}): React.JSX.Element | null {
  const facts = detail.manifest.memories ?? [];
  const { citations } = detail.handoff;
  if (detail.items.length + facts.length + citations.length === 0) return null;
  return (
    <PaneSection title="Goes with it">
      <ul className="space-y-2">
        {facts.map((fact) =>
          fact.redacted ? (
            <Thing
              key={fact.memoryItemId}
              Icon={EyeOff}
              testId="redacted-memory-item"
            >
              <Quiet>{describeHidden(fact.reason)}</Quiet>
            </Thing>
          ) : (
            <Thing
              key={fact.memoryItemId}
              Icon={Bookmark}
              testId="pinned-memory-item"
            >
              <p>{showHiddenCharacters(fact.title)}</p>
              {[fact.summary, fact.note, describeFactNow(fact.currentStatus)]
                .filter((text) => text !== null)
                .map((text) => (
                  <Quiet key={text}>{showHiddenCharacters(text)}</Quiet>
                ))}
            </Thing>
          ),
        )}
        {detail.items.map((item) => (
          <Evidence key={item.itemId} item={item} fileBase={fileBase} />
        ))}
        {citations.map(({ label, reference }) => (
          <Thing
            key={`${label} ${reference}`}
            Icon={Link2}
            testId="citation-item"
          >
            <p>{showHiddenCharacters(label)}</p>
            <Quiet>{showHiddenCharacters(reference)}</Quiet>
          </Thing>
        ))}
      </ul>
    </PaneSection>
  );
}

export function HandoffPackage({
  workspaceSlug,
  detail,
  onChanged,
}: {
  readonly workspaceSlug: string;
  readonly detail: Detail;
  readonly onChanged: () => Promise<void>;
}): React.JSX.Element {
  const fileBase = `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts`;
  const handoffId = detail.handoff.id;
  const [isBusy, setIsBusy] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  const pendingKey = React.useRef<string | null>(null);

  async function makeZip() {
    setIsBusy(true);
    setFailure("");
    pendingKey.current ??= crypto.randomUUID();
    const result = await submitHandoffExport({
      workspaceSlug,
      handoffId,
      idempotencyKey: pendingKey.current,
    });
    const isUnknown = !result.ok && isAmbiguousSubmissionStatus(result.status);
    if (!isUnknown) pendingKey.current = null;
    if (!result.ok)
      setFailure(
        isUnknown
          ? "The result is unknown. Press again, and Nech makes one file."
          : "The server did not make the file.",
      );
    setIsBusy(false);
    await onChanged();
  }

  return (
    <>
      <GoesAlong detail={detail} fileBase={fileBase} />
      <Collapsible className="mt-6">
        <CollapsibleTrigger className="min-h-10 w-auto justify-start gap-1.5 text-ink-secondary">
          <ChevronDown aria-hidden="true" className="h-4 w-4" />
          Save as a file
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="grid gap-3 pt-1">
            <p className="text-ink-secondary">
              A ZIP file has this work with its files. Only you can download
              your file.
            </p>
            <Button
              variant="secondary"
              className="justify-self-start"
              disabled={isBusy}
              onClick={() => void makeZip()}
            >
              Make a ZIP file
            </Button>
            <p aria-live="polite" className="text-danger empty:sr-only">
              {failure}
            </p>
            {detail.exports.length === 0 ? null : (
              <ul className="space-y-2" data-testid="handoff-exports-list">
                {detail.exports.map((one) => {
                  const words = describeExport(one);
                  return (
                    <Thing
                      key={one.id}
                      Icon={FileText}
                      testId="handoff-export-item"
                      end={
                        words.artefactId === null ? null : (
                          <DownloadLink
                            href={`${fileBase}/${encodeURIComponent(words.artefactId)}/download`}
                            filename={`handoff-${handoffId.slice(0, 8)}.zip`}
                          />
                        )
                      }
                    >
                      <p>{formatUtcDateTime(one.createdAt)} UTC</p>
                      <Quiet>
                        {words.text}
                        {one.archiveSizeBytes === null
                          ? null
                          : ` ${formatByteSize(one.archiveSizeBytes)}.`}
                        {one.redactedItemCount === 0
                          ? null
                          : ` ${one.redactedItemCount} hidden items are not in it.`}
                      </Quiet>
                    </Thing>
                  );
                })}
              </ul>
            )}
            <CopyCodeBlock
              label="HANDOFF.md"
              code={detail.markdown}
              testId="handoff-markdown-preview"
            />
            <CopyCodeBlock
              label="Manifest"
              language="json"
              code={JSON.stringify(detail.manifest, null, 2)}
              testId="handoff-manifest-preview"
            />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}
