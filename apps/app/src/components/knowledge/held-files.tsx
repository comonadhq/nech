"use client";

import * as React from "react";
import { showHiddenCharacters } from "../../lib/approval-text";
import {
  closedFilesOf,
  closedFileWords,
  failureWords,
  HELD_PICTURE_NAME,
  openFilesOf,
  type HeldFilesState,
} from "../../lib/held-files";
import { useClientTimeContext } from "../../lib/message-feed-model";
import type { FileSurface, SentPicture } from "../../lib/shared-files";
import { MessageFiles } from "../files/message-files";
import { PictureLayer } from "../files/picture-gallery";
import { DetailFailure } from "../list-page/detail-states";

export function HeldFiles({
  heldTextId,
  agentName,
  surface,
  state,
  fileCount,
  pictures,
  isSending,
  onReadAgain,
  onPictureSettled,
}: {
  readonly heldTextId: string;
  readonly agentName: string;
  readonly surface: FileSurface;
  readonly state: HeldFilesState;
  readonly fileCount: number;
  readonly pictures: readonly SentPicture[] | null;
  readonly isSending: boolean;
  readonly onReadAgain: () => void;
  readonly onPictureSettled: (pictureKey: string) => void;
}): React.JSX.Element {
  const timeContext = useClientTimeContext();
  const placeRef = React.useRef<HTMLElement>(null);
  const files = state.kind === "there" ? state.files : [];
  const shown = openFilesOf(files);
  return (
    <PictureLayer
      addressName={HELD_PICTURE_NAME}
      isOwnKey={(key) => key.startsWith(`${heldTextId}:`)}
      mayOpen={!isSending}
      listPictures={() => pictures}
      hasMorePictures={false}
      goneWords="This text does not wait any more, so its files are closed."
      surface={surface}
      timeContext={timeContext}
    >
      <section
        ref={placeRef}
        tabIndex={-1}
        aria-label="Files"
        data-testid="held-files"
        className="space-y-2 empty:hidden"
      >
        {state.kind === "loading" ? (
          <p className="text-sm text-ink-secondary">
            {fileCount === 1 ? "Loading the file" : "Loading the files"}
          </p>
        ) : null}
        {state.kind === "failed" ? (
          <DetailFailure
            reason={failureWords(fileCount)}
            onRetry={() => {
              placeRef.current?.focus();
              onReadAgain();
            }}
          />
        ) : null}
        {shown.length === 0 ? null : (
          <MessageFiles
            messageId={heldTextId}
            files={shown}
            surface={surface}
            onPictureSettled={onPictureSettled}
          />
        )}
        {closedFilesOf(files).map((file, index) => (
          <div
            key={`${file.versionId}-${index}`}
            className="rounded-lg border border-edge px-3 py-2 text-sm"
          >
            {file.reason === "gone" ? null : (
              <p className="font-medium">
                {showHiddenCharacters(file.filename)}
              </p>
            )}
            <p className="text-ink-secondary">
              {closedFileWords(file, agentName)}
            </p>
          </div>
        ))}
      </section>
    </PictureLayer>
  );
}
