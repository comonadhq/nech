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
    const pressed = useRef<HTMLButtonElement | null>(null);
    const [isReady, setIsReady] = useState(false);

    useEffect(() => {
      if (isReady) {
        pressed.current?.click();
        return;
      }
      const useControl = () =>
        load().then(markUsed, (error: unknown) => {
          pressed.current = null;
          throw error;
        });
      const address = location.hash.slice(1);
      const named = document.getElementById(address);
      const isInside = region.current?.contains(named) === true;
      if (isInside) pressed.current = named?.querySelector("button") ?? null;
      if (isInside || ownsAddress(address)) void useControl();
      const listening = new AbortController();
      const onUse = (event: Event) => {
        const { type, target } = event;
        if (!(target instanceof Element) || !region.current?.contains(target))
          return;
        if (type === "click") {
          pressed.current = target.closest("button");
          if (pressed.current) event.stopImmediatePropagation();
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
