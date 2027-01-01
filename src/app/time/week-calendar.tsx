"use client";

import React, { useId, type DragEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowRight, ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CalendarSlotWarning, useCalendarSlotLabel } from "./calendar-slot";
import { PlanDayList, PlanDayLoad, usePlanDuration, usePlanSlotClock } from "./week-plan-day";
import {
  planAppearsOn,
  planTotals,
  planWeekday,
  shiftPlanDate,
  type PlanSlot,
} from "./week-plan-model";

type DayControls = Omit<React.ComponentProps<typeof PlanDayList>, "slots">;
type CalendarDatesProps = {
  dates: string[];
  selected: string;
  today: string;
  slots: PlanSlot[];
  goal?: number;
  select: (date: string) => void;
  onDrop: (event: DragEvent, date: string) => void;
  controls: DayControls;
};

function dropOn(onDrop: CalendarDatesProps["onDrop"], date: string) {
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
    onDrop: (event: DragEvent) => onDrop(event, date),
  };
}

function compactMinutes(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return hours > 99 ? String(hours) : `${hours}:${String(minutes % 60).padStart(2, "0")}`;
}

function slotsByDay(slots: PlanSlot[], from: string, to: string) {
  const days = new Map<string, PlanSlot[]>();
  function add(date: string, slot: PlanSlot) {
    const bucket = days.get(date) ?? [];
    bucket.push(slot);
    days.set(date, bucket);
  }
  for (const slot of slots) {
    const date = slot.plan.plan_date;
    // Stryker disable next-line EqualityOperator: when the ISO dates match, either branch starts on the same day.
    let next = date < from ? from : date;
    while (next <= to && planAppearsOn(slot.plan, next)) {
      add(next, slot);
      next = shiftPlanDate(next, 1);
    }
  }
  return days;
}

function MonthSlot({ slot, controls }: { slot: PlanSlot; controls: DayControls }) {
  const { onOpen } = controls;
  const t = useTranslations("time.planner");
  const descriptionId = useId();
  const { plan } = slot;
  const label = slot.title ?? t("taskSlot");
  const clock = usePlanSlotClock(plan);
  const calendarLabel = useCalendarSlotLabel(plan);
  const status = plan.canceled_at ? t("canceled") : plan.completed_at ? t("done") : "";
  const description = [clock, calendarLabel, status].filter(Boolean).join(" · ");
  const tooltip = `${label} · ${description}`;
  const text = (
    <>
      <span className="flex items-start gap-0.5">
        <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
        <CalendarSlotWarning plan={plan} />
      </span>
      {plan.starts_at && (
        <span className="block truncate text-[10px] tabular-nums text-muted-foreground">
          {clock}
        </span>
      )}
    </>
  );
  const className = cn(
    "block w-full px-1 py-0.5 text-start text-xs",
    plan.canceled_at && "line-through",
  );
  return (slot.editable || plan.calendar) && onOpen ? (
    <button
      type="button"
      title={tooltip}
      aria-label={label}
      aria-describedby={descriptionId}
      draggable={slot.editable && Boolean(controls.onDragStart) && !controls.pending}
      onDragStart={(event) => controls.onDragStart?.(event, slot)}
      onClick={() => onOpen({ date: plan.plan_date, plan })}
      className={cn(className, "rounded bg-muted hover:bg-accent")}
    >
      {text}
      <span id={descriptionId} hidden>
        {description}
      </span>
    </button>
  ) : (
    <p className={className} title={tooltip}>
      {text}
      <span className="sr-only">
        {[!plan.starts_at && clock, calendarLabel, status].filter(Boolean).join(" · ")}
      </span>
    </p>
  );
}

export function CalendarMonth({
  dates,
  selected,
  today,
  slots,
  goal,
  select,
  onDrop,
  controls,
  narrow,
  hideWeekends,
  openDay,
}: CalendarDatesProps & {
  narrow: boolean;
  hideWeekends: boolean;
  openDay: (date: string) => void;
}) {
  const t = useTranslations("time.planner");
  const locale = useLocale();
  const dateLabel = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });
  const weekdayLabel = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const byDay = slotsByDay(slots, dates[0], dates[dates.length - 1]);
  const details = byDay.get(selected) ?? [];
  const visit = narrow ? select : openDay;
  const visible = hideWeekends ? dates.filter((date) => planWeekday(date) < 6) : dates;
  const weekLength = hideWeekends ? 5 : 7;
  const columns = hideWeekends ? "grid-cols-5" : "grid-cols-7";
  return (
    <div className="space-y-3">
      <div
        className="min-w-0 overflow-hidden rounded-xl border bg-card"
        aria-label={t("monthCalendar")}
        role="region"
      >
        <div
          className={cn(
            "grid border-b bg-muted/40 text-center text-xs text-muted-foreground",
            columns,
          )}
        >
          {visible.slice(0, weekLength).map((date) => (
            <span className="truncate px-1 py-2 first-letter:uppercase" key={date}>
              {weekdayLabel.format(new Date(`${date}T00:00:00Z`))}
            </span>
          ))}
        </div>
        <div className={cn("grid", columns)}>
          {visible.map((date, index) => {
            const entries = byDay.get(date) ?? [];
            const { minutes } = planTotals(entries.map(({ plan }) => plan));
            const overdue =
              date < today &&
              entries.some(
                ({ plan }) => plan.kind === "task" && !plan.completed_at && !plan.canceled_at,
              );
            const inMonth = date.slice(0, 7) === selected.slice(0, 7);
            const load = goal ? Math.min(1, minutes / goal) * 100 : 0;
            return (
              <div
                key={date}
                {...dropOn(onDrop, date)}
                className={cn(
                  "min-h-12 min-w-0 border-b border-e p-0.5 sm:min-h-24 sm:p-1.5",
                  (index + 1) % weekLength === 0 && "border-e-0",
                  index >= visible.length - weekLength && "border-b-0",
                  !inMonth && "bg-muted/30 text-muted-foreground",
                  selected === date &&
                    "bg-teal-50 ring-1 ring-inset ring-teal-700/40 dark:bg-teal-950/40",
                )}
              >
                <button
                  type="button"
                  className="flex min-h-8 w-full min-w-0 items-center justify-between gap-0.5 rounded px-1 text-start text-sm font-medium hover:bg-muted/70"
                  aria-current={date === today ? "date" : undefined}
                  aria-pressed={narrow ? selected === date : undefined}
                  aria-label={`${dateLabel.format(new Date(`${date}T00:00:00Z`))}${overdue ? ` · ${t("overdueDay")}` : ""}`}
                  onClick={() => visit(date)}
                >
                  <span
                    className={cn(date === today && "font-bold text-teal-800 dark:text-teal-300")}
                  >
                    {Number(date.slice(8))}
                  </span>
                  {overdue && (
                    <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-hidden />
                  )}
                </button>
                {minutes > 0 && (
                  <div
                    className="mx-1 mb-0.5 min-w-0"
                    title={
                      goal ? t("dayLoad", { minutes, goal }) : t("minutes", { count: minutes })
                    }
                  >
                    <p
                      className={cn(
                        "truncate text-[10px] tabular-nums",
                        goal && minutes > goal
                          ? "font-semibold text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      <span className="sm:hidden">{compactMinutes(minutes)}</span>
                      <span className="hidden sm:inline">{t("minutes", { count: minutes })}</span>
                    </p>
                    {!!goal && (
                      <div className="h-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full bg-teal-700 dark:bg-teal-400",
                            minutes > goal && "bg-destructive dark:bg-destructive",
                          )}
                          style={{ width: `${load}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}
                <div className="hidden min-w-0 space-y-0.5 sm:block">
                  {entries.slice(0, 3).map((slot) => (
                    <MonthSlot key={slot.plan.id} slot={slot} controls={controls} />
                  ))}
                  {entries.length > 3 && (
                    <button
                      className="w-full truncate px-1 text-start text-[11px] text-muted-foreground hover:underline"
                      onClick={() => openDay(date)}
                      type="button"
                    >
                      {t("moreSlots", { count: entries.length - 3 })}
                    </button>
                  )}
                </div>
                {entries.length > 0 && (
                  <p
                    className="px-1 text-[10px] text-muted-foreground sm:hidden"
                    aria-label={t("slotsOnDay", { count: entries.length })}
                  >
                    {entries.length}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <section className="space-y-2" aria-label={t("daySlots")}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold first-letter:uppercase">
            {dateLabel.format(new Date(`${selected}T00:00:00Z`))}
          </h3>
          <Button size="sm" variant="outline" onClick={() => openDay(selected)}>
            {t("openDay")}
            <ArrowRight aria-hidden />
          </Button>
        </div>
        <PlanDayLoad plans={details.map(({ plan }) => plan)} goal={goal} />
        <PlanDayList slots={details} {...controls} showNotes />
      </section>
    </div>
  );
}

export function CalendarAgenda({
  dates,
  selected,
  today,
  slots,
  goal,
  select,
  onDrop,
  controls,
  visibleRange,
  expanded,
  setExpanded,
  add,
  highlightId,
}: CalendarDatesProps & {
  visibleRange: { from: string; to: string };
  expanded: Record<string, boolean>;
  setExpanded: (date: string, value: boolean) => void;
  add?: (date: string) => void;
  highlightId?: string;
}) {
  const t = useTranslations("time.planner");
  const locale = useLocale();
  const weekdays = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const weekdaysFull = new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const agendaId = useId();
  const byDay = slotsByDay(slots, visibleRange.from, visibleRange.to);
  const agendaDays = new Set(dates);
  for (const date of byDay.keys()) agendaDays.add(date);
  return (
    <div className="min-w-0">
      <div
        className="mb-2 grid grid-cols-7 rounded-lg border p-1 sm:hidden"
        role="group"
        aria-label={t("days")}
      >
        {dates.map((date) => (
          <button
            key={date}
            type="button"
            aria-pressed={selected === date}
            aria-current={date === today ? "date" : undefined}
            aria-label={t("goToDay", { date: weekdaysFull.format(new Date(`${date}T00:00:00Z`)) })}
            {...dropOn(onDrop, date)}
            onClick={() => {
              setExpanded(date, true);
              select(date);
              requestAnimationFrame(() =>
                document
                  .getElementById(`${agendaId}-${date}`)
                  ?.scrollIntoView?.({ block: "start" }),
              );
            }}
            className={cn(
              "grid min-h-12 place-items-center rounded-lg px-0.5 py-1 text-xs first-letter:uppercase hover:bg-muted",
              selected === date &&
                "bg-teal-100 text-teal-950 hover:bg-teal-100 dark:bg-teal-950 dark:text-teal-100",
            )}
          >
            {weekdays.format(new Date(`${date}T00:00:00Z`))}
            <span className="text-base font-semibold tabular-nums">{Number(date.slice(8))}</span>
          </button>
        ))}
      </div>
      <div className="grid min-w-0 gap-3">
        {[...agendaDays].sort().map((date) => {
          const entries = byDay.get(date) ?? [];
          const label = weekdaysFull.format(new Date(`${date}T00:00:00Z`));
          const open = expanded[date] ?? (date >= today || date === selected);
          const detailId = `${agendaId}-details-${date}`;
          return (
            <section
              key={date}
              id={`${agendaId}-${date}`}
              className="min-w-0 scroll-mt-20"
              {...dropOn(onDrop, date)}
            >
              <div className="flex min-w-0 items-center gap-1 border-b bg-muted/25 px-1">
                <h3 className="min-w-0 flex-1">
                  <button
                    type="button"
                    aria-label={label}
                    aria-expanded={open}
                    aria-controls={detailId}
                    aria-current={date === today ? "date" : undefined}
                    className={cn(
                      "flex min-h-10 w-full flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded px-1.5 text-left text-sm font-semibold",
                      date === today && "text-teal-700 dark:text-teal-400",
                    )}
                    onClick={() => setExpanded(date, !open)}
                  >
                    <span className="flex items-center gap-1.5 first-letter:uppercase">
                      <ChevronDown
                        aria-hidden
                        className={cn("size-3.5 shrink-0", !open && "-rotate-90")}
                      />
                      {label}
                    </span>
                    {(entries.length > 0 || controls.empty !== null) && (
                      <AgendaWorkload slots={entries} day={date} goal={goal} />
                    )}
                  </button>
                </h3>
                {add && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9 shrink-0"
                    aria-label={t("addOnDay", { date: label })}
                    onClick={() => add(date)}
                  >
                    <Plus aria-hidden />
                  </Button>
                )}
              </div>
              <div id={detailId} hidden={!open}>
                {open && (
                  <PlanDayList slots={entries} {...controls} compact highlightId={highlightId} />
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function AgendaWorkload({ slots, day, goal }: { slots: PlanSlot[]; day: string; goal?: number }) {
  const t = useTranslations("time.planner");
  const totals = planTotals(slots.map(({ plan }) => plan).filter((plan) => plan.plan_date === day));
  const duration = usePlanDuration(totals.minutes);
  return (
    <span className="flex flex-wrap gap-x-2 text-xs font-normal tabular-nums text-muted-foreground">
      <span>
        {totals.done}/{totals.total}
      </span>
      <span className={goal && totals.minutes > goal ? "font-medium text-destructive" : undefined}>
        {duration}
      </span>
      {totals.unestimated > 0 && <span>{t("unestimated", { count: totals.unestimated })}</span>}
    </span>
  );
}
