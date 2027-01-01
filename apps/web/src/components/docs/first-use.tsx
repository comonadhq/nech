"use client";

import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";

const FIRST_USE_EVENTS = ["pointerover", "focusin", "click"] as const;

type FindButton = () => HTMLButtonElement | null | undefined;

const findNothing: FindButton = () => null;

const findIn =
  (id: string): FindButton =>
  () =>
    document.getElementById(id)?.querySelector("button");

function ReportReady({ report }: { readonly report: (isReady: true) => void }) {
  useEffect(() => report(true), [report]);
  return null;
}

export function onFirstUse<Props extends object>(
  load: () => Promise<(props: Props) => ReactNode>,
  Still: ComponentType<Props>,
  ownsAddress: (id: string) => boolean = () => false,
) {
  let markUsed = () => {};
  const used = new Promise<void>((resolve) => {
    markUsed = resolve;
  });
  const Working: ComponentType<Props> = lazy(async () => {
    if (typeof window !== "undefined") await used;
    return { default: await load() };
  });

  return function FirstUse(props: Props) {
    const region = useRef<HTMLDivElement>(null);
    const findChosen = useRef(findNothing);
    const [isReady, setIsReady] = useState(false);

    useEffect(() => {
      if (isReady) {
        findChosen.current()?.click();
        return;
      }
      const useControl = () =>
        load().then(markUsed, (error: unknown) => {
          findChosen.current = findNothing;
          throw error;
        });
      const address = location.hash.slice(1);
      const isInside =
        region.current?.contains(document.getElementById(address)) === true;
      if (isInside) findChosen.current = findIn(address);
      if (isInside || ownsAddress(address)) void useControl();
      const listening = new AbortController();
      const onUse = (event: Event) => {
        const { type, target } = event;
        const part = region.current;
        if (!(target instanceof Element) || !part?.contains(target)) return;
        if (type === "click") {
          const button = target.closest("button");
          const row = target.closest("[id]");
          if (button) {
            const place = [...part.querySelectorAll("button")].indexOf(button);
            findChosen.current = () => part.querySelectorAll("button")[place];
            event.stopImmediatePropagation();
          } else if (part.contains(row) && !row?.querySelector("button"))
            findChosen.current = findIn(row?.id ?? "");
        }
        void useControl();
      };
      for (const type of FIRST_USE_EVENTS)
        window.addEventListener(type, onUse, {
          capture: true,
          signal: listening.signal,
        });
      return () => listening.abort();
    }, [isReady]);

    return (
      <div ref={region} className="contents">
        <Suspense fallback={<Still {...props} />}>
          <Working {...props} />
          <ReportReady report={setIsReady} />
        </Suspense>
      </div>
    );
  };
}
