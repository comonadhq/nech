"use client";

import { useQueryState } from "nuqs";
import * as React from "react";
import type { HELD_PICTURE_NAME } from "../../lib/held-files";
import type { ClientTimeContext } from "../../lib/message-feed-model";
import {
  fileAddressesOf,
  listSentPictures,
  type FileSurface,
  type SentPicture,
} from "../../lib/shared-files";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { useAddressEntry } from "../use-address-entry";
import { PictureDialog } from "./picture-dialog";

type OpenPicture = (pictureKey: string, pressed: HTMLElement) => void;

const subscribeNever = (): (() => void) => () => undefined;

const GalleryContext = React.createContext<OpenPicture | null>(null);

export function useOpenPicture(): OpenPicture {
  const openPicture = React.useContext(GalleryContext);
  if (openPicture === null) {
    throw new Error("A picture in a message needs a PictureLayer around it.");
  }
  return openPicture;
}

interface PressedPlace {
  readonly picture: HTMLElement;
  readonly list: HTMLElement | null;
}

function findPlace(
  pressed: PressedPlace | null,
  shown: SentPicture,
): HTMLElement | null {
  if (pressed?.picture.isConnected === true) return pressed.picture;
  return (
    document.querySelector<HTMLElement>(
      `[data-version-id="${CSS.escape(shown.file.versionId)}"]`,
    ) ??
    pressed?.list ??
    null
  );
}

export function PictureLayer({
  addressName,
  isOwnKey,
  mayOpen = true,
  listPictures,
  hasMorePictures,
  goneWords,
  surface,
  timeContext,
  children,
}: {
  readonly addressName: "picture" | "threadPicture" | typeof HELD_PICTURE_NAME;
  readonly isOwnKey?: (pictureKey: string) => boolean;
  readonly mayOpen?: boolean;
  readonly listPictures: () => readonly SentPicture[] | null;
  readonly hasMorePictures: boolean;
  readonly goneWords: string;
  readonly surface: FileSurface;
  readonly timeContext: ClientTimeContext;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const [addressKey, setOpenKey] = useQueryState(addressName);
  const openKey =
    addressKey === null || isOwnKey?.(addressKey) === false ? null : addressKey;
  const { isLeaving, open, close } = useAddressEntry({
    layer: addressName,
    isOpen: openKey !== null,
    write: (patch) => void setOpenKey(patch[addressName] ?? null),
  });
  const isInBrowser = React.useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [pressed, setPressed] = React.useState<PressedPlace | null>(null);
  const [shown, setShown] = React.useState<SentPicture | null>(null);
  const openPicture = React.useCallback<OpenPicture>(
    (pictureKey, picture) => {
      if (!mayOpen) return;
      const list = picture.parentElement?.closest<HTMLElement>("[tabindex]");
      setPressed({ picture, list: list ?? null });
      open({ [addressName]: pictureKey });
    },
    [addressName, mayOpen, open],
  );

  const key = openKey ?? shown?.key ?? null;
  const known = key === null ? [] : listPictures();
  const pictures = known ?? [];
  const place = pictures.findIndex((picture) => picture.key === key);
  const present = pictures[place];
  if (openKey !== null && present !== undefined && shown?.key !== present.key) {
    setShown(present);
  }
  const isUnknown =
    openKey !== null &&
    known !== null &&
    present === undefined &&
    shown?.key !== openKey;
  React.useEffect(() => {
    if (isUnknown) close({ [addressName]: null });
  }, [isUnknown, close, addressName]);

  return (
    <GalleryContext.Provider value={openPicture}>
      {children}
      {shown === null || !isInBrowser ? null : (
        <PictureDialog
          isOpen={openKey !== null && !isUnknown && !isLeaving}
          picture={present ?? shown}
          addresses={fileAddressesOf((present ?? shown).file, surface)}
          place={place}
          total={pictures.length}
          hasMore={hasMorePictures}
          goneWords={goneWords}
          timeContext={timeContext}
          findFocus={() => findPlace(pressed, shown)}
          onStep={(step) => {
            const next = pictures[place + step];
            if (present !== undefined && next !== undefined) {
              open({ [addressName]: next.key });
            }
          }}
          onClose={() => close({ [addressName]: null })}
          onClosed={() => {
            setShown(null);
            setPressed(null);
          }}
        />
      )}
    </GalleryContext.Provider>
  );
}

export function PictureGallery({
  addressName = "picture",
  messages,
  hasMoreMessages,
  surface,
  timeContext,
  children,
}: {
  readonly addressName?: "picture" | "threadPicture";
  readonly messages: readonly WebConversationMessage[];
  readonly hasMoreMessages: boolean;
  readonly surface: FileSurface;
  readonly timeContext: ClientTimeContext;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  return (
    <PictureLayer
      addressName={addressName}
      listPictures={() => listSentPictures(messages, surface.kind)}
      hasMorePictures={hasMoreMessages}
      goneWords="This picture is no longer in this chat."
      surface={surface}
      timeContext={timeContext}
    >
      {children}
    </PictureLayer>
  );
}
