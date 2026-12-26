"use client";

import * as React from "react";
import type { ClientTimeContext } from "../../lib/message-feed-model";
import {
  fileAddressesOf,
  listSentPictures,
  type FileSurface,
  type SentPicture,
} from "../../lib/shared-files";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { useBackStep } from "../use-back-step";
import { PictureDialog } from "./picture-dialog";

type OpenPicture = (pictureKey: string, pressed: HTMLElement) => void;

const GalleryContext = React.createContext<OpenPicture | null>(null);

export function useOpenPicture(): OpenPicture {
  const openPicture = React.useContext(GalleryContext);
  if (openPicture === null) {
    throw new Error("A picture in a message needs a PictureGallery around it.");
  }
  return openPicture;
}

interface LargeView {
  readonly pictureKey: string;
  readonly lastShown: SentPicture | null;
  readonly pressed: HTMLElement;
  readonly list: HTMLElement | null;
  readonly isOpen: boolean;
}

export function PictureGallery({
  messages,
  hasMoreMessages,
  surface,
  timeContext,
  children,
}: {
  readonly messages: readonly WebConversationMessage[];
  readonly hasMoreMessages: boolean;
  readonly surface: FileSurface;
  readonly timeContext: ClientTimeContext;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [largeView, setLargeView] = React.useState<LargeView | null>(null);
  const closeLarge = (): void =>
    setLargeView((view) => (view === null ? null : { ...view, isOpen: false }));
  const backStep = useBackStep(closeLarge);
  const openPicture = React.useCallback<OpenPicture>(
    (pictureKey, pressed) => {
      const list = pressed.parentElement?.closest<HTMLElement>("[tabindex]");
      backStep.add();
      setLargeView({
        pictureKey,
        lastShown: null,
        pressed,
        list: list ?? null,
        isOpen: true,
      });
    },
    [backStep],
  );
  const pictures =
    largeView === null ? [] : listSentPictures(messages, surface.kind);
  const place = pictures.findIndex(({ key }) => key === largeView?.pictureKey);
  const present = pictures[place];
  if (
    largeView !== null &&
    present !== undefined &&
    largeView.lastShown?.key !== present.key
  ) {
    setLargeView({ ...largeView, lastShown: present });
  }
  const picture = present ?? largeView?.lastShown ?? null;

  return (
    <GalleryContext.Provider value={openPicture}>
      {children}
      {largeView !== null && picture !== null ? (
        <PictureDialog
          isOpen={largeView.isOpen}
          picture={picture}
          addresses={fileAddressesOf(picture.file, surface)}
          place={place}
          total={pictures.length}
          hasMore={hasMoreMessages}
          timeContext={timeContext}
          findFocus={() =>
            largeView.pressed.isConnected ? largeView.pressed : largeView.list
          }
          onStep={(step) => {
            const next = pictures[place + step];
            if (present !== undefined && next !== undefined) {
              setLargeView({ ...largeView, pictureKey: next.key });
            }
          }}
          onClose={() => {
            closeLarge();
            backStep.take();
          }}
          onClosed={() => setLargeView(null)}
        />
      ) : null}
    </GalleryContext.Provider>
  );
}
