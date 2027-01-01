"use client";

import React, { useEffect, useId, useRef, useState, type DragEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDownRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CalendarSlotWarning, useCalendarSlotLabel } from "./calendar-slot";
import { PlanDayLoad, PlanSlotMenu, usePlanSlotClock } from "./week-plan-day";
import type { PlanEditorTarget } from "./week-plan-editor";
import {
  packTimedSlots,
  planAppearsOn,
  planClock,
  planMinute,
  planWeekday,
  type PlanSlot,
} from "./week-plan-model";

type GridProps = {
  days: string[];
  selected: string;
  today: string;
  slots: PlanSlot[];
  goal?: number;
  canAdd: boolean;
  canMove?: (plan: PlanSlot["plan"]) => boolean;
  onOpen: (target: PlanEditorTarget) => void;
  onAction: React.ComponentProps<typeof PlanSlotMenu>["onAction"];
  onRepeat?: React.ComponentProps<typeof PlanSlotMenu>["onRepeat"];
  onDrop: (event: DragEvent, date: string, startTime?: string) => void;
  onDragStart: (event: DragEvent, slot: PlanSlot) => void;
  pending: boolean;
  zone?: string;
  scrollTarget?: string;
  onResize?: (slot: PlanSlot, date: string, edge: "start" | "end", minute: number) => void;
};

const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0") + ":00");

export function gridClock(minute: number) {
  return `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

const gridColors = [
  "border-l-teal-700 bg-teal-50 dark:border-l-teal-400 dark:bg-teal-950",
  "border-l-blue-700 bg-blue-50 dark:border-l-blue-400 dark:bg-blue-950",
  "border-l-amber-700 bg-amber-50 dark:border-l-amber-400 dark:bg-amber-950",
  "border-l-rose-700 bg-rose-50 dark:border-l-rose-400 dark:bg-rose-950",
  "border-l-indigo-700 bg-indigo-50 dark:border-l-indigo-400 dark:bg-indigo-950",
];

function GridSlotContents({
  slot,
  oneDay,
  titleLines,
  continues,
  onOpen,
  onAction,
  onRepeat,
  pending,
  canMove,
}: Pick<GridProps, "onOpen" | "onAction" | "onRepeat" | "pending" | "canMove"> & {
  slot: PlanSlot;
  oneDay: boolean;
  titleLines?: number;
  continues?: boolean;
}) {
  const t = useTranslations("time.planner");
  const descriptionId = useId();
  const { plan } = slot;
  const clock = usePlanSlotClock(plan);
  const calendarLabel = useCalendarSlotLabel(plan);
  const timed = titleLines !== undefined;
  const title = slot.title ?? t("taskSlot");
  const status = plan.canceled_at ? t("canceled") : plan.completed_at ? t("done") : "";
  const location = oneDay ? plan.location : undefined;
  const showLocation = location && (!timed || titleLines >= 3);
  const description = [clock, calendarLabel, location].filter(Boolean).join(" · ");
  const canOpen = slot.editable || plan.calendar;
  const titleClass =
    "line-clamp-2 w-full min-w-0 text-start font-semibold [overflow-wrap:anywhere]";
  const titleStyle = timed
    ? { WebkitLineClamp: titleLines - Number(Boolean(showLocation)) }
    : undefined;
  return (
    <div
      className="flex min-w-0 items-start gap-0.5"
      title={[title, description, status].filter(Boolean).join(" · ")}
    >
      <div className="min-w-0 flex-1">
        {canOpen ? (
          <button
            type="button"
            aria-label={[title, status].filter(Boolean).join(" · ")}
            aria-describedby={descriptionId}
            className={cn(
              titleClass,
              "rounded-sm hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1",
            )}
            style={titleStyle}
            onClick={() => onOpen({ date: plan.plan_date, plan })}
          >
            {title}
          </button>
        ) : (
          <p className={titleClass} style={titleStyle}>
            {title}
          </p>
        )}
        {showLocation && <p className="truncate text-muted-foreground">{location}</p>}
        {!timed && <p className="truncate text-muted-foreground">{clock}</p>}
        <span id={descriptionId} hidden={Boolean(canOpen)} className="sr-only">
          {canOpen
            ? description
            : [timed && clock, calendarLabel, status].filter(Boolean).join(" · ")}
        </span>
      </div>
      <CalendarSlotWarning plan={plan} />
      {continues && (
        <ArrowDownRight className="size-3 shrink-0" role="img" aria-label={t("continues")} />
      )}
      <PlanSlotMenu
        slot={slot}
        onOpen={onOpen}
        onAction={onAction}
        onRepeat={onRepeat}
        pending={pending}
        canMove={canMove?.(plan)}
        compact
        triggerClassName={timed ? "h-4 w-5 rounded-sm focus-visible:ring-inset" : undefined}
      />
    </div>
  );
}

export function PlanWeekGrid({
  days,
  selected,
  today,
  slots,
  goal,
  canAdd,
  canMove,
  onOpen,
  onAction,
  onRepeat,
  onDrop,
  onDragStart,
  pending,
  zone,
  scrollTarget,
  onResize,
}: GridProps) {
  const t = useTranslations("time.planner");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const activeColumn = useRef<HTMLDivElement>(null);
  const hourGutter = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(Date.now);
  const [resize, setResize] = useState<{
    id: string;
    date: string;
    edge: "start" | "end";
    minute: number;
  }>();
  const dragResize = useRef<{ y: number; height: number; from: number; minute: number }>(null);
  useEffect(() => {
    if (!zone) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [zone]);
  const oneDay = days.length === 1;
  const weekdaysOnly = days.length === 5;
  const dateFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const columns = days.map((date) => {
    const daySlots = slots.filter(({ plan }) => planAppearsOn(plan, date));
    return {
      date,
      daySlots,
      layout: packTimedSlots(
        slots.map(({ plan }) => plan),
        undefined,
        date,
      ),
    };
  });
  const byId = new Map(slots.map((slot) => [slot.plan.id, slot]));
  const dayWidths = columns.map(({ layout }) => (layout.some(({ lanes }) => lanes > 1) ? 14 : 6.5));
  const gridTemplateColumns = oneDay
    ? "3.25rem minmax(0,1fr)"
    : `3.5rem ${dayWidths.map((width) => `minmax(${width}rem,1fr)`).join(" ")}`;
  const minWidth = oneDay
    ? undefined
    : `${Math.max(weekdaysOnly ? 42 : 57, 3.5 + dayWidths.reduce((total, width) => total + width, 0))}rem`;
  const gridStyle = { gridTemplateColumns, minWidth };
  const firstHour = Math.min(
    8,
    ...columns.flatMap(({ layout }) => layout.map(({ start }) => Math.floor(start / 60))),
  );
  const week = days[0];
  useEffect(() => {
    // The grid and its 24 hour labels are mounted before this effect runs.
    const grid = scroller.current!;
    grid.scrollTop = grid.querySelector<HTMLElement>(`[data-hour="${firstHour}"]`)!.offsetTop;
  }, [week, firstHour]);

  useEffect(() => {
    const grid = scroller.current;
    if (!grid || oneDay) return;
    const showSelected = () => {
      const column = activeColumn.current;
      if (!column || grid.clientWidth >= grid.scrollWidth) return;
      // A mounted day column shares its header with the hour gutter.
      const gutter = hourGutter.current!.clientWidth;
      grid.scrollLeft = column.offsetLeft - (grid.clientWidth + gutter - column.clientWidth) / 2;
    };
    showSelected();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(showSelected);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [week, selected, oneDay, gridTemplateColumns]);

  useEffect(() => {
    if (!scrollTarget) return;
    const slot = [...scroller.current!.querySelectorAll<HTMLElement>("[data-plan-id]")].find(
      (element) => element.dataset.planId === scrollTarget,
    );
    slot?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [scrollTarget, slots.length]);

  function dropZone(date: string, timed = false) {
    return {
      onDragOver: (event: DragEvent) => {
        if (
          event.dataTransfer.types.includes("application/x-orbit-plan") ||
          event.dataTransfer.types.includes("application/x-orbit-task")
        ) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      },
      onDrop: (event: DragEvent) => {
        if (!timed || !event.dataTransfer.types.includes("application/x-orbit-task")) {
          onDrop(event, date);
          return;
        }
        const bounds = event.currentTarget.getBoundingClientRect();
        const offset = Math.min(
          95,
          Math.max(0, Math.floor(((event.clientY - bounds.top) / (bounds.height || 1)) * 96)),
        );
        onDrop(event, date, gridClock(offset * 15));
      },
    };
  }

  return (
    <div
      ref={scroller}
      className="relative isolate max-h-[42rem] min-w-0 overflow-auto rounded-xl border bg-card [scrollbar-width:thin]"
      role="region"
      tabIndex={0}
      aria-label={t(oneDay ? "dayGrid" : "weekGrid")}
    >
      <div className="sticky top-0 z-20 grid border-b bg-card" style={gridStyle}>
        <div
          ref={hourGutter}
          className="sticky left-0 z-10 flex items-end justify-end bg-card p-2 text-xs text-muted-foreground"
        >
          {t("hours")}
        </div>
        {columns.map(({ date, daySlots }) => (
          <div
            key={date}
            ref={date === selected ? activeColumn : undefined}
            {...dropZone(date)}
            className={cn(
              "min-w-0 border-l p-2",
              date === today && "bg-teal-50/60 dark:bg-teal-950/30",
              date !== today && planWeekday(date) >= 6 && "bg-muted/30",
            )}
          >
            <div className="flex items-center justify-between gap-1">
              <h3
                className="text-sm font-semibold capitalize"
                aria-current={date === today ? "date" : undefined}
              >
                {dateFormat.format(new Date(`${date}T00:00:00Z`))}
              </h3>
              {canAdd && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`${t("add")} · ${date}`}
                  onClick={() => onOpen({ date })}
                >
                  <Plus aria-hidden />
                </Button>
              )}
            </div>
            <PlanDayLoad plans={daySlots.map(({ plan }) => plan)} goal={goal} compact />
            <div className="mt-1 max-h-40 min-h-10 space-y-1 overflow-y-auto border-t pt-1">
              {daySlots
                .filter(({ plan }) => plan.time_mode !== "timed")
                .map((slot) => (
                  <div
                    key={slot.plan.id}
                    data-plan-id={slot.plan.id}
                    draggable={slot.editable && canMove?.(slot.plan) !== false && !pending}
                    onDragStart={(event) => onDragStart(event, slot)}
                    className={cn(
                      "mt-1 rounded border-l-[3px] p-1 text-xs",
                      gridColors[slot.color ?? 0],
                      slot.plan.canceled_at && "line-through",
                    )}
                  >
                    <GridSlotContents
                      slot={slot}
                      oneDay={oneDay}
                      onOpen={onOpen}
                      onAction={onAction}
                      onRepeat={onRepeat}
                      pending={pending}
                      canMove={canMove}
                    />
                  </div>
                ))}
            </div>
          </div>
        ))}
      </div>
      <div className="relative" style={{ minWidth }}>
        <div className="grid" style={gridStyle}>
          <div className="sticky left-0 z-10 bg-card">
            {hours.map((hour, index) => (
              <div
                data-hour={index}
                key={hour}
                className="h-12 border-b px-2 pt-1 text-right text-xs tabular-nums text-muted-foreground"
              >
                {hour}
              </div>
            ))}
          </div>
          {columns.map(({ date, layout }) => {
            return (
              <div
                key={date}
                {...dropZone(date, true)}
                className={cn(
                  "relative min-w-0 border-l",
                  date === today
                    ? "bg-teal-50/30 dark:bg-teal-950/20"
                    : planWeekday(date) >= 6 && "bg-muted/20",
                )}
              >
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundImage:
                      "linear-gradient(to bottom, hsl(var(--border)) 1px, transparent 1px)",
                    backgroundSize: "100% 3rem",
                  }}
                />
                {canAdd && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${t("add")} · ${date}`}
                    className="absolute inset-0 w-full"
                    onClick={(event) => {
                      const position =
                        (event.clientY - event.currentTarget.getBoundingClientRect().top) /
                        event.currentTarget.clientHeight;
                      const step = Math.min(95, Math.max(0, Math.floor(position * 96)));
                      onOpen({
                        date,
                        startTime: gridClock(step * 15),
                      });
                    }}
                  />
                )}
                {layout.map(({ id, start, end, lane, lanes, continues, continuation }) => {
                  const slot = byId.get(id)!;
                  const preview = resize?.id === id && resize.date === date ? resize : undefined;
                  const top = preview?.edge === "start" ? preview.minute : start;
                  const bottom = preview?.edge === "end" ? preview.minute : end;
                  const height = Math.min(1440 - top, Math.max(bottom - top, 20));
                  const resizable =
                    slot.editable &&
                    !pending &&
                    !slot.plan.canceled_at &&
                    canMove?.(slot.plan) !== false &&
                    onResize;
                  return (
                    <div
                      key={id}
                      data-plan-id={id}
                      draggable={
                        slot.editable && canMove?.(slot.plan) !== false && !preview && !pending
                      }
                      onDragStart={(event) => onDragStart(event, slot)}
                      className={cn(
                        "absolute overflow-hidden rounded border-l-[3px] px-0.5 text-[11px] leading-3",
                        gridColors[slot.color ?? 0],
                        slot.plan.canceled_at && "line-through",
                      )}
                      style={{
                        top: `${(top / 1440) * 100}%`,
                        height: `${(height / 1440) * 100}%`,
                        left: `calc(${(lane / lanes) * 100}% + 2px)`,
                        width: `calc(${100 / lanes}% - 4px)`,
                      }}
                    >
                      <GridSlotContents
                        slot={slot}
                        oneDay={oneDay}
                        // A 0.75rem line occupies a quarter of the grid's 3rem hour.
                        titleLines={Math.max(1, Math.floor(height / 15))}
                        continues={continues || continuation}
                        onOpen={onOpen}
                        onAction={onAction}
                        onRepeat={onRepeat}
                        pending={pending}
                        canMove={canMove}
                      />
                      {preview && (
                        <span
                          className="pointer-events-none absolute start-1 top-1 rounded bg-card px-1 text-[10px]"
                          role="status"
                        >
                          {gridClock(top)}–{gridClock(bottom)}
                        </span>
                      )}
                      {resizable &&
                        (["start", "end"] as const).map((edge) => {
                          if ((edge === "start" && continuation) || (edge === "end" && continues))
                            return null;
                          const base = edge === "start" ? start : end;
                          const min = edge === "start" || continuation ? 0 : start + 1;
                          const max = edge === "start" ? end - 1 : 1440;
                          const constrain = (minute: number) =>
                            Math.min(max, Math.max(min, minute));
                          const cancel = () => {
                            dragResize.current = null;
                            setResize(undefined);
                          };
                          return (
                            <button
                              key={edge}
                              type="button"
                              aria-label={t(edge === "start" ? "resizeStart" : "resizeEnd", {
                                title: slot.title ?? t("taskSlot"),
                              })}
                              className={cn(
                                "absolute inset-x-1 h-1.5 cursor-ns-resize touch-none rounded opacity-0 hover:bg-foreground/30 hover:opacity-100 focus-visible:bg-foreground/30 focus-visible:opacity-100 [div:hover>&]:opacity-100",
                                edge === "start" ? "top-0" : "bottom-0",
                              )}
                              onPointerDown={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                event.currentTarget.focus({ preventScroll: true });
                                event.currentTarget.setPointerCapture?.(event.pointerId);
                                const column = event.currentTarget.parentElement!.parentElement!;
                                dragResize.current = {
                                  y: event.clientY,
                                  height: column.clientHeight || 1152,
                                  from: base,
                                  minute: base,
                                };
                                setResize({ id, date, edge, minute: base });
                              }}
                              onPointerMove={(event) => {
                                const drag = dragResize.current;
                                if (!drag) return;
                                drag.minute = constrain(
                                  Math.round(
                                    (drag.from + ((event.clientY - drag.y) / drag.height) * 1440) /
                                      15,
                                  ) * 15,
                                );
                                setResize({ id, date, edge, minute: drag.minute });
                              }}
                              onPointerUp={() => {
                                const drag = dragResize.current;
                                cancel();
                                if (drag && drag.minute !== drag.from)
                                  resizable(slot, date, edge, drag.minute);
                              }}
                              onPointerCancel={cancel}
                              onKeyDown={(event) => {
                                if (!["Escape", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                                event.preventDefault();
                                event.stopPropagation();
                                if (event.key === "Escape") cancel();
                                else {
                                  const direction = event.key === "ArrowUp" ? -1 : 1;
                                  const minute = constrain(
                                    (Math.round(base / 15) + direction) * 15,
                                  );
                                  if (minute !== base) resizable(slot, date, edge, minute);
                                }
                              }}
                            />
                          );
                        })}
                    </div>
                  );
                })}
                {date === today && zone && (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 z-10 border-t border-teal-600 dark:border-teal-400"
                    style={{ top: `${(planMinute(planClock(now, zone)) / 1440) * 100}%` }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
