"use client";

import React, { useEffect, useRef, type DragEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDownRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CalendarSlotBadge } from "./calendar-slot";
import { PlanDayLoad, PlanSlotClock, PlanSlotMenu } from "./week-plan-day";
import type { PlanEditorTarget } from "./week-plan-editor";
import { packTimedSlots, planAppearsOn, type PlanSlot } from "./week-plan-model";

type GridProps = {
  days: string[];
  selected: string;
  today: string;
  slots: PlanSlot[];
  goal?: number;
  canAdd: boolean;
  onOpen: (target: PlanEditorTarget) => void;
  onAction: React.ComponentProps<typeof PlanSlotMenu>["onAction"];
  onRepeat?: React.ComponentProps<typeof PlanSlotMenu>["onRepeat"];
  onDrop: (event: DragEvent, date: string) => void;
  onDragStart: (event: DragEvent, slot: PlanSlot) => void;
  pending: boolean;
};

const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0") + ":00");

const gridColors = [
  "border-l-teal-700 bg-teal-50 dark:border-l-teal-400 dark:bg-teal-950",
  "border-l-blue-700 bg-blue-50 dark:border-l-blue-400 dark:bg-blue-950",
  "border-l-amber-700 bg-amber-50 dark:border-l-amber-400 dark:bg-amber-950",
  "border-l-rose-700 bg-rose-50 dark:border-l-rose-400 dark:bg-rose-950",
  "border-l-indigo-700 bg-indigo-50 dark:border-l-indigo-400 dark:bg-indigo-950",
];

export function PlanWeekGrid({
  days,
  selected,
  today,
  slots,
  goal,
  canAdd,
  onOpen,
  onAction,
  onRepeat,
  onDrop,
  onDragStart,
  pending,
}: GridProps) {
  const t = useTranslations("time.planner");
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const activeColumn = useRef<HTMLDivElement>(null);
  const oneDay = days.length === 1;
  const weekdaysOnly = days.length === 5;
  const minWidth = weekdaysOnly ? "min-w-[42rem]" : "min-w-[57rem]";
  const gridColumns = cn(
    "grid",
    !oneDay && minWidth,
    oneDay
      ? "grid-cols-[3.25rem_minmax(0,1fr)]"
      : weekdaysOnly
        ? "grid-cols-[3.5rem_repeat(5,minmax(0,1fr))]"
        : "grid-cols-[3.5rem_repeat(7,minmax(0,1fr))]",
  );
  const dateFormat = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const columns = days.map((date) => {
    const daySlots = slots.filter(({ plan }) => planAppearsOn(plan, date));
    return { date, daySlots, layout: packTimedSlots(daySlots.map(({ plan }) => plan)) };
  });
  const firstHour = Math.min(
    8,
    ...columns.flatMap(({ layout }) => layout.map(({ start }) => Math.floor(start / 60))),
  );
  const week = days[0];
  useEffect(() => {
    const hour = scroller.current?.querySelector<HTMLElement>(`[data-hour="${firstHour}"]`);
    if (scroller.current && hour) scroller.current.scrollTop = hour.offsetTop;
  }, [week, firstHour]);

  useEffect(() => {
    const grid = scroller.current;
    if (!grid || oneDay) return;
    const showSelected = () => {
      const column = activeColumn.current;
      if (!column || grid.clientWidth >= grid.scrollWidth) return;
      const gutter = column.parentElement?.firstElementChild?.clientWidth ?? 0;
      grid.scrollLeft = column.offsetLeft - (grid.clientWidth + gutter - column.clientWidth) / 2;
    };
    showSelected();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(showSelected);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [week, selected, oneDay, weekdaysOnly]);

  function slotContents(slot: PlanSlot, timed: boolean) {
    const { plan } = slot;
    const title = slot.title ?? t("taskSlot");
    const status = plan.canceled_at ? t("canceled") : plan.completed_at ? t("done") : "";
    return (
      <div className="flex min-w-0 items-start justify-between gap-0.5">
        <div className="min-w-0 self-center">
          {timed && (
            <div className="flex min-w-0 items-center gap-1 text-[10px] tabular-nums">
              <CalendarSlotBadge plan={plan} compact />
              <span className="truncate">
                <PlanSlotClock plan={plan} />
              </span>
            </div>
          )}
          <div className="flex min-w-0 items-center gap-1">
            {!timed && <CalendarSlotBadge plan={plan} compact />}
            {slot.editable || plan.calendar ? (
              <button
                title={title}
                aria-label={[title, status].filter(Boolean).join(" · ")}
                className="min-w-0 flex-1 truncate text-left font-semibold hover:underline"
                onClick={() => onOpen({ date: plan.plan_date, plan })}
              >
                {title}
              </button>
            ) : (
              <p title={title} className="truncate font-semibold">
                {title}
              </p>
            )}
          </div>
          {oneDay && plan.location && (
            <p className="truncate text-xs text-muted-foreground">{plan.location}</p>
          )}
          {!timed && (
            <p className="truncate text-xs text-muted-foreground">
              <PlanSlotClock plan={plan} />
            </p>
          )}
        </div>
        <PlanSlotMenu
          slot={slot}
          onOpen={onOpen}
          onAction={onAction}
          onRepeat={onRepeat}
          pending={pending}
          compact
        />
      </div>
    );
  }

  function dropZone(date: string) {
    return {
      onDragOver: (event: DragEvent) => {
        if (event.dataTransfer.types.includes("application/x-orbit-plan")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      },
      onDrop: (event: DragEvent) => onDrop(event, date),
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
      <div className={cn(gridColumns, "sticky top-0 z-20 border-b bg-card")}>
        <div className="sticky left-0 z-10 flex items-end justify-end bg-card p-2 text-xs text-muted-foreground">
          {t("hours")}
        </div>
        {columns.map(({ date, daySlots }) => (
          <div
            key={date}
            ref={date === selected ? activeColumn : undefined}
            {...dropZone(date)}
            className={cn(
              "max-h-56 min-w-0 overflow-y-auto border-l p-2",
              date === today && "bg-teal-50/60 dark:bg-teal-950/30",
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
            {daySlots
              .filter(({ plan }) => plan.time_mode !== "timed")
              .map((slot) => (
                <div
                  key={slot.plan.id}
                  draggable={slot.editable && !pending}
                  onDragStart={(event) => onDragStart(event, slot)}
                  className={cn(
                    "mt-1 rounded border-l-[3px] p-1 text-xs",
                    gridColors[slot.color ?? 0],
                    slot.plan.canceled_at && "line-through",
                  )}
                >
                  {slotContents(slot, false)}
                </div>
              ))}
          </div>
        ))}
      </div>
      <div className={cn("relative", !oneDay && minWidth)}>
        <div className={gridColumns}>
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
          {columns.map(({ date, daySlots, layout }) => {
            const byId = new Map(daySlots.map((slot) => [slot.plan.id, slot]));
            return (
              <div key={date} {...dropZone(date)} className="relative min-w-0 border-l">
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
                        startTime: `${String(Math.floor(step / 4)).padStart(2, "0")}:${String((step % 4) * 15).padStart(2, "0")}`,
                      });
                    }}
                  />
                )}
                {layout.map(({ id, start, end, lane, lanes, continues }) => {
                  const slot = byId.get(id)!;
                  return (
                    <div
                      key={id}
                      draggable={slot.editable && !pending}
                      onDragStart={(event) => onDragStart(event, slot)}
                      className={cn(
                        "absolute overflow-hidden rounded border-l-[3px] p-0.5 text-[11px] leading-tight",
                        gridColors[slot.color ?? 0],
                        slot.plan.canceled_at && "line-through",
                      )}
                      style={{
                        top: `${(start / 1440) * 100}%`,
                        height: `${(Math.min(1440 - start, Math.max(end - start, 20)) / 1440) * 100}%`,
                        left: `calc(${(lane / lanes) * 100}% + 2px)`,
                        width: `calc(${100 / lanes}% - 4px)`,
                      }}
                    >
                      {slotContents(slot, true)}
                      {continues && (
                        <ArrowDownRight
                          className="absolute bottom-0 right-1 size-3"
                          aria-label={t("continues")}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
