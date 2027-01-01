"use client";

import React, { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { Clock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { TimePlan } from "@/hooks/use-time-plans";
import { PlanSlotMenu, type PlanCommand } from "./week-plan-day";
import type { PlanEditorTarget } from "./week-plan-editor";
import { packTimedSlots, planClock, planMinute, type PlanSlot } from "./week-plan-model";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingActualScale } from "./tracking-today";
import { trackingScalePositions, type TrackingDaySlice } from "./tracking-today-model";

const hourHeight = 68;
const offset = (minute: number) => (minute * hourHeight) / 60;
const clocks = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);

export function TodayScale({
  slots,
  date,
  now,
  zone,
  isToday,
  pending,
  onOpen,
  onAction,
  onCompleteTask,
  canAdd,
  actual,
}: {
  slots: PlanSlot[];
  date: string;
  now: Date;
  zone: string;
  isToday: boolean;
  pending: boolean;
  onOpen: (target: PlanEditorTarget) => void;
  onAction: (plan: TimePlan, command: PlanCommand) => void;
  onCompleteTask: (task: TimeTask) => void;
  canAdd: boolean;
  actual?: { data: TimeWorkspace; now: number; slices: TrackingDaySlice[] };
}) {
  const t = useTranslations("time.today");
  const text = useTranslations("time.planner");
  const tracking = useTranslations("time.tracking");
  const scroller = useRef<HTMLDivElement>(null);
  const positions = packTimedSlots(slots.map(({ plan }) => plan));
  const byId = new Map(slots.map((slot) => [slot.plan.id, slot]));
  const clock = planClock(now.getTime(), zone);
  const minute = planMinute(clock);
  const firstActual = actual ? trackingScalePositions(actual.slices, date)[0]?.start : undefined;
  const firstSlot = Math.min(positions[0]?.start ?? Infinity, firstActual ?? Infinity);
  const columns = actual
    ? "grid-cols-[2.75rem_minmax(0,1.15fr)_minmax(0,1fr)]"
    : "grid-cols-[3.25rem_minmax(0,1fr)]";
  useEffect(() => {
    // Stryker disable next-line ConditionalExpression: the scale scroller is unconditionally mounted before this effect runs.
    if (scroller.current)
      scroller.current.scrollTop = offset(
        Math.max(0, (Number.isFinite(firstSlot) ? firstSlot : 9 * 60) - 30),
      );
  }, [date, firstSlot]);

  function scrollToNow() {
    // Stryker disable next-line OptionalChaining: the scale and its Now control mount and unmount together.
    scroller.current?.scrollTo({ top: Math.max(0, offset(minute - 45)) });
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-lg border bg-card">
      {isToday && (
        <div className="flex justify-end border-b px-2 py-1">
          <Button type="button" size="sm" variant="ghost" onClick={scrollToNow}>
            <Clock aria-hidden />
            {t("now")}
          </Button>
        </div>
      )}
      {actual && (
        <div className={cn("grid border-b text-xs font-medium text-muted-foreground", columns)}>
          <span aria-hidden />
          <p className="px-2 py-1">{t("dayPlan")}</p>
          <p className="border-s px-2 py-1">{tracking("actual")}</p>
        </div>
      )}
      <div
        ref={scroller}
        tabIndex={0}
        role="region"
        aria-label={t("scale")}
        className="h-[max(20rem,45vh)] overflow-y-auto overscroll-contain focus-visible:outline-ring"
      >
        <div
          className={cn("relative grid", columns)}
          style={{ height: hourHeight * clocks.length }}
        >
          <div
            className="border-e text-end text-[11px] tabular-nums text-muted-foreground"
            aria-hidden
          >
            {clocks.map((label) => (
              <div key={label} className="px-2 pt-1.5" style={{ height: hourHeight }}>
                {label}
              </div>
            ))}
          </div>
          <div className="relative min-w-0">
            {clocks.map((label) => (
              <div key={label} className="group relative border-b" style={{ height: hourHeight }}>
                {canAdd && (
                  <button
                    type="button"
                    className="absolute end-1 top-1 grid size-8 place-items-center rounded text-muted-foreground opacity-0 hover:bg-muted focus-visible:opacity-100 group-hover:opacity-100"
                    aria-label={t("scheduleAt", { time: label })}
                    onClick={() => onOpen({ date, startTime: label })}
                  >
                    <Plus className="size-4" aria-hidden />
                  </button>
                )}
              </div>
            ))}
            {positions.map(({ id, start, end, lane, lanes, continues }) => {
              const slot = byId.get(id)!;
              const { plan } = slot;
              const title = slot.title ?? text("taskSlot");
              return (
                <div
                  key={id}
                  className={cn(
                    "absolute flex min-w-0 items-start overflow-hidden rounded border border-teal-700/70 bg-teal-50 ps-1.5 text-xs text-teal-950 dark:border-teal-400/70 dark:bg-teal-950 dark:text-teal-100",
                    plan.canceled_at && "border-dashed opacity-70",
                  )}
                  style={{
                    top: offset(start),
                    height: Math.max(24, offset(end - start)),
                    insetInlineStart: `calc(${(lane / lanes) * 100}% + .125rem)`,
                    width: `calc(${100 / lanes}% - .25rem)`,
                  }}
                >
                  <button
                    type="button"
                    className={cn(
                      "min-w-0 flex-1 truncate py-1 text-start font-semibold focus-visible:outline-ring",
                      plan.canceled_at && "line-through",
                    )}
                    onClick={() => onOpen({ plan, date })}
                    disabled={!slot.editable || pending}
                    title={title}
                  >
                    {title}
                    {continues && " ↦"}
                  </button>
                  <PlanSlotMenu
                    slot={slot}
                    onOpen={onOpen}
                    onAction={onAction}
                    onCompleteTask={onCompleteTask}
                    pending={pending}
                    compact
                  />
                </div>
              );
            })}
            {isToday && (
              <div
                className="pointer-events-none absolute inset-x-0 z-10 border-t border-rose-600 dark:border-rose-400"
                style={{ top: offset(minute) }}
                aria-label={t("nowAt", { time: clock })}
              />
            )}
          </div>
          {actual && (
            <TrackingActualScale
              data={actual.data}
              date={date}
              now={actual.now}
              slices={actual.slices}
              hourHeight={hourHeight}
            />
          )}
        </div>
      </div>
    </div>
  );
}
