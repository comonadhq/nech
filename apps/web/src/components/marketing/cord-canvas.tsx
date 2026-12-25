"use client";

import { Button, cn } from "@nech/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAgentPicks } from "./agent-picks";
import { BOARD_AGENTS } from "./agents";
import { pageIsReady } from "./cord-art";
import { createCordBoard, SIDE_BLEED, type CordBoard } from "./cord-board";

const REVEAL_WITHOUT_CANVAS =
  "motion-safe:[@media(scripting:enabled)]:transition-opacity motion-safe:[@media(scripting:enabled)]:delay-[3s] motion-safe:[@media(scripting:enabled)]:starting:opacity-0";

function handlesIn(element: HTMLElement) {
  return new Map(
    BOARD_AGENTS.flatMap(({ id }) => {
      const handle = element.querySelector<HTMLElement>(`[data-grab="${id}"]`);
      return handle === null ? [] : [[id, handle] as const];
    }),
  );
}

export function CordCanvas({ children }: { readonly children: ReactNode }) {
  const { act, choices } = useAgentPicks();
  const [isLive, setIsLive] = useState(false);
  const areaRef = useRef<HTMLDivElement>(null);
  const finishedRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const boardRef = useRef<CordBoard | null>(null);

  useEffect(() => {
    const element = areaRef.current;
    const finished = finishedRef.current;
    const pen = canvasRef.current?.getContext("2d");
    if (element === null || finished === null || !pen) return;
    const board = createCordBoard({
      element,
      panel: element.closest<HTMLElement>("[data-cord-panel]") ?? element,
      pen,
      handles: handlesIn(element),
      act,
    });
    let isMounted = true;
    boardRef.current = board;
    void pageIsReady().then(() => {
      if (!isMounted) return;
      board.start(getComputedStyle(finished).opacity !== "0");
      setIsLive(true);
    });
    return () => {
      isMounted = false;
      boardRef.current = null;
      board.stop();
    };
  }, [act]);

  useEffect(() => {
    boardRef.current?.follow(choices);
  }, [choices]);

  return (
    <div
      ref={areaRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-[calc(-0.375rem-var(--tile-foot))] bottom-[calc(var(--rail)/-2)]"
    >
      <div
        ref={finishedRef}
        className={cn("size-full", REVEAL_WITHOUT_CANVAS, isLive && "hidden")}
      >
        {children}
      </div>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 h-full"
        style={{
          left: -SIDE_BLEED,
          width: `calc(100% + ${SIDE_BLEED * 2}px)`,
        }}
      />
      {BOARD_AGENTS.map(({ id }) => (
        <Button
          key={id}
          variant="ghost"
          tabIndex={-1}
          data-grab={id}
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "pointer-events-auto absolute top-0 left-0 p-0 hover:bg-transparent size-[max(2.75rem,calc(var(--cord)*5.4))] cursor-grab touch-none select-none data-held:cursor-grabbing",
            !isLive && "hidden",
          )}
        />
      ))}
    </div>
  );
}
