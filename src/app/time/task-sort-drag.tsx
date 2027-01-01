"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskDropZone } from "./task-sort-model";

type Point = { x: number; y: number };
type Drop = { id: string; markerId: string; zone: TaskDropZone };
type Preview = Point & { title: string; drop?: Drop };
type Gesture = {
  source: string;
  title: string;
  pointer: number;
  start: Point;
  point: Point;
  type: string;
  active: boolean;
  timer?: number;
  frame?: number;
  scrollable?: HTMLElement;
};

function scrollParent(row: HTMLElement) {
  let parent = row.parentElement;
  while (parent && parent !== document.body) {
    if (
      /(auto|scroll)/.test(window.getComputedStyle(parent).overflowY) &&
      parent.scrollHeight > parent.clientHeight
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
}

function edgeScroll(point: Point, parent?: HTMLElement) {
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const divisor = reduced ? 8 : 4;
  const rect = parent?.getBoundingClientRect();
  const top = Math.max(0, rect?.top ?? 0);
  const bottom = Math.min(window.innerHeight, rect?.bottom ?? window.innerHeight);
  const edge = Math.min(64, (bottom - top) / 4);
  if (edge <= 0) return;
  const speed =
    point.y < top + edge
      ? -Math.ceil((top + edge - point.y) / divisor)
      : point.y > bottom - edge
        ? Math.ceil((point.y - bottom + edge) / divisor)
        : 0;
  if (speed) (parent ?? window).scrollBy?.({ top: speed, behavior: "instant" });
}

export function useTaskSortDrag({
  resolveDrop,
  commitDrop,
}: {
  resolveDrop: (source: string, target: string, pointY: number, rect: DOMRect) => Drop | undefined;
  commitDrop: (source: string, drop: Drop) => void;
}) {
  const active = useRef<Gesture | undefined>(undefined);
  const [preview, setPreview] = useState<Preview>();
  const resolve = useRef(resolveDrop);
  const commit = useRef(commitDrop);
  useEffect(() => {
    resolve.current = resolveDrop;
    commit.current = commitDrop;
  });

  function stop() {
    const gesture = active.current;
    if (gesture?.timer !== undefined) window.clearTimeout(gesture.timer);
    if (gesture?.frame !== undefined) window.cancelAnimationFrame(gesture.frame);
    active.current = undefined;
    setPreview(undefined);
  }

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && active.current) stop();
    }
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("keydown", escape);
      const gesture = active.current;
      if (gesture?.timer !== undefined) window.clearTimeout(gesture.timer);
      if (gesture?.frame !== undefined) window.cancelAnimationFrame(gesture.frame);
    };
    // Stryker disable next-line ArrayDeclaration: both [] and one constant string keep the listener for the mounted lifetime.
  }, []);

  function hovered(gesture: Gesture) {
    const { x, y } = gesture.point;
    const element = document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-task-sort-row]");
    if (!element) return;
    const id = element.dataset.taskSortRow;
    return id ? resolve.current(gesture.source, id, y, element.getBoundingClientRect()) : undefined;
  }

  function tick(gesture: Gesture) {
    if (active.current !== gesture) return;
    edgeScroll(gesture.point, gesture.scrollable);
    const drop = hovered(gesture);
    setPreview((previous) =>
      previous?.x === gesture.point.x &&
      previous.y === gesture.point.y &&
      previous.drop?.id === drop?.id &&
      previous.drop?.zone === drop?.zone &&
      previous.drop?.markerId === drop?.markerId
        ? previous
        : { ...gesture.point, title: gesture.title, drop },
    );
    gesture.frame = window.requestAnimationFrame(() => tick(gesture));
  }

  function activate(gesture: Gesture) {
    gesture.active = true;
    tick(gesture);
  }

  function handle(id: string, title: string) {
    return {
      onPointerDown(event: React.PointerEvent<HTMLButtonElement>) {
        if (event.button !== 0 || active.current) return;
        const point = { x: event.clientX, y: event.clientY };
        const gesture: Gesture = {
          source: id,
          title,
          pointer: event.pointerId,
          type: event.pointerType,
          start: point,
          point,
          active: false,
          scrollable: scrollParent(event.currentTarget),
        };
        active.current = gesture;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        if (event.pointerType === "touch") {
          gesture.timer = window.setTimeout(() => {
            if (active.current === gesture) activate(gesture);
          }, 350);
        }
      },
      onPointerMove(event: React.PointerEvent<HTMLButtonElement>) {
        const gesture = active.current;
        if (!gesture || event.pointerId !== gesture.pointer) return;
        gesture.point = { x: event.clientX, y: event.clientY };
        if (gesture.active) return;
        const distance = Math.hypot(
          event.clientX - gesture.start.x,
          event.clientY - gesture.start.y,
        );
        if (gesture.type === "touch" && distance > 8) stop();
        if (gesture.type !== "touch" && distance > 4) activate(gesture);
      },
      onPointerUp(event: React.PointerEvent<HTMLButtonElement>) {
        const gesture = active.current;
        if (!gesture || event.pointerId !== gesture.pointer) return;
        gesture.point = { x: event.clientX, y: event.clientY };
        const drop = gesture.active ? hovered(gesture) : undefined;
        stop();
        if (drop) commit.current(gesture.source, drop);
      },
      onPointerCancel: stop,
      onLostPointerCapture: stop,
      onContextMenu: (event: React.MouseEvent<HTMLButtonElement>) => event.preventDefault(),
    };
  }

  return { preview, handle };
}

export function TaskSortHandle({
  title,
  phoneMode,
  handleProps,
}: {
  title: string;
  phoneMode: boolean;
  handleProps: ReturnType<ReturnType<typeof useTaskSortDrag>["handle"]>;
}) {
  const t = useTranslations("time.batch");
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={t("dragTask", { title })}
      title={t("dragTask", { title })}
      className={cn(
        "size-11 shrink-0 touch-none select-none place-items-center rounded text-muted-foreground active:cursor-grabbing sm:grid sm:w-7 sm:cursor-grab",
        phoneMode ? "grid" : "hidden",
      )}
      {...handleProps}
    >
      <GripVertical aria-hidden className="size-4" />
    </button>
  );
}

export function TaskSortPreview({ preview }: { preview: Preview | undefined }) {
  if (!preview) return null;
  const left = Math.max(8, Math.min(preview.x + 12, window.innerWidth - 200));
  const top = Math.max(8, Math.min(preview.y + 16, window.innerHeight - 52));
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed z-50 max-w-48 truncate rounded-lg border bg-popover px-3 py-2 text-sm font-medium text-popover-foreground shadow-lg"
      style={{ left, top }}
    >
      {preview.title}
    </div>
  );
}
