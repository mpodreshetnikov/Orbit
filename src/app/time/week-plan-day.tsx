"use client";

import React, { useState, type DragEvent } from "react";
import { useTranslations } from "next-intl";
import {
  CalendarClock,
  CalendarDays,
  Check,
  Circle,
  CircleCheck,
  CircleX,
  Flag,
  MoreHorizontal,
  Pause,
  Play,
  UsersRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { CalendarSlotBadge } from "./calendar-slot";
import { localDay } from "./task-views";
import { TrackingEntryDialog } from "./tracking-entry";
import { useTrackingTimer } from "./tracking-timer";
import { type PlanEditorTarget } from "./week-plan-editor";
import type { RepeatTarget } from "./week-repeat-editor";
import {
  effortMinutes,
  planClock,
  planTotals,
  shiftPlanDate,
  type PlanSlot,
} from "./week-plan-model";

export type PlanCommand = "complete" | "cancel" | "reopen" | "trash" | "restore";

type SlotControls = {
  onOpen?: (target: PlanEditorTarget) => void;
  onRepeat?: (target: RepeatTarget) => void;
  onAction?: (plan: TimePlan, command: PlanCommand) => void;
  onCompleteTask?: (task: TimeTask) => void;
  onReorder?: (plan: TimePlan, by: -1 | 1) => void;
  onDragStart?: (event: DragEvent, slot: PlanSlot) => void;
  pending?: boolean;
  canMove?: boolean;
};

const slotColors = [
  "border-l-teal-600 dark:border-l-teal-400",
  "border-l-blue-600 dark:border-l-blue-400",
  "border-l-amber-600 dark:border-l-amber-400",
  "border-l-rose-600 dark:border-l-rose-400",
  "border-l-indigo-600 dark:border-l-indigo-400",
];

export function usePlanDuration(minutes: number) {
  const t = useTranslations("time.planner");
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours
    ? remainder
      ? t("hoursMinutes", { hours, minutes: remainder })
      : t("durationHours", { count: hours })
    : t("minutes", { count: minutes });
}

export function PlanDayLoad({
  plans,
  goal,
  compact = false,
}: {
  plans: TimePlan[];
  goal?: number;
  compact?: boolean;
}) {
  const t = useTranslations("time.planner");
  const { minutes, unestimated } = planTotals(plans);
  if (!goal) return <p className="text-xs tabular-nums">{t("minutes", { count: minutes })}</p>;
  const overload = minutes > goal;
  const progress = Math.min(1, minutes / goal) * 100;
  return (
    <div className={cn("flex items-center gap-2", overload && "font-medium text-destructive")}>
      <span
        className="relative grid size-6 shrink-0 place-items-center rounded-full text-teal-700 dark:text-teal-400"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(minutes, goal)}
        aria-label={t("dayGoal")}
        aria-valuetext={t("dayLoad", { minutes, goal })}
        style={{
          background: `conic-gradient(${overload ? "hsl(var(--destructive))" : "currentColor"} ${progress}%, hsl(var(--muted-foreground) / 0.35) ${progress}%)`,
        }}
      >
        <span className="size-[18px] rounded-full bg-card" />
        {minutes >= goal && <Check className="absolute size-3" aria-hidden />}
      </span>
      <div className={cn("min-w-0 tabular-nums", compact ? "text-xs" : "text-sm")}>
        <p>{t(compact ? "compactLoad" : "dayLoad", { minutes, goal })}</p>
        {!compact && unestimated > 0 && (
          <p className="text-xs text-muted-foreground">
            {t("unestimated", { count: unestimated })}
          </p>
        )}
      </div>
    </div>
  );
}

export function PlanSlotMenu({
  slot,
  onOpen,
  onRepeat,
  onAction,
  onCompleteTask,
  onReorder,
  pending,
  canMove = true,
  compact,
  triggerClassName,
}: SlotControls & { slot: PlanSlot; compact?: boolean; triggerClassName?: string }) {
  const t = useTranslations("time.planner");
  const repeatText = useTranslations("time.repeat");
  const trackingText = useTranslations("time.tracking");
  const calendarText = useTranslations("time.googleCalendar");
  const tracking = useTrackingTimer();
  const [recording, setRecording] = useState(false);
  const { plan, editable, task } = slot;
  const canRecord =
    tracking?.canUse &&
    tracking.show &&
    plan.member_id === tracking.memberId &&
    !plan.deleted_at &&
    !plan.canceled_at &&
    (plan.plan_date < localDay(new Date(), plan.time_zone) ||
      Boolean(
        plan.starts_at && Date.parse(plan.starts_at) + effortMinutes(plan) * 60_000 < Date.now(),
      ));
  const startTracking =
    tracking?.canUse &&
    tracking.show &&
    plan.member_id === tracking.memberId &&
    !plan.completed_at &&
    !plan.canceled_at &&
    !plan.deleted_at
      ? () =>
          tracking.openStart({
            planId: plan.id,
            taskId: plan.task_id ?? undefined,
            title: slot.title,
          })
      : undefined;
  const completeTask =
    onCompleteTask &&
    task &&
    !task.completed_at &&
    !task.canceled_at &&
    !plan.completed_at &&
    !plan.canceled_at
      ? () => onCompleteTask(task)
      : undefined;
  if (
    (!editable && !(plan.calendar && onOpen)) ||
    (!onOpen &&
      !onRepeat &&
      !onAction &&
      !onReorder &&
      !completeTask &&
      !startTracking &&
      !canRecord)
  )
    return null;
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={pending}
          className={cn("shrink-0", compact ? "size-6" : "size-10", triggerClassName)}
          aria-label={t("slotActions", { title: slot.title ?? t("taskSlot") })}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {editable && startTracking && (
          <DropdownMenuItem onSelect={startTracking}>{trackingText("start")}</DropdownMenuItem>
        )}
        {editable && canRecord && (
          <DropdownMenuItem onSelect={() => setRecording(true)}>
            {trackingText("recordAsTime")}
          </DropdownMenuItem>
        )}
        {onOpen && (
          <>
            <DropdownMenuItem onSelect={() => onOpen({ plan, date: plan.plan_date })}>
              {!editable
                ? calendarText("slotDetails")
                : plan.series_id
                  ? repeatText("editOne")
                  : t("edit")}
            </DropdownMenuItem>
            {editable && canMove && (
              <>
                <DropdownMenuItem
                  onSelect={() => onOpen({ plan, date: plan.plan_date, intent: "move" })}
                >
                  {t("move")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    onOpen({ plan, date: shiftPlanDate(plan.plan_date, 7), intent: "move" })
                  }
                >
                  {t("nextWeek")}
                </DropdownMenuItem>
              </>
            )}
          </>
        )}
        {editable &&
          plan.source !== "calendar" &&
          onRepeat &&
          (plan.series_id ? (
            <>
              <DropdownMenuItem
                onSelect={() => onRepeat({ date: plan.occurrence_date ?? plan.plan_date, plan })}
              >
                {repeatText("editFuture")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  onRepeat({ date: plan.occurrence_date ?? plan.plan_date, plan, action: "end" })
                }
              >
                {repeatText("end")}
              </DropdownMenuItem>
            </>
          ) : (
            !plan.completed_at &&
            !plan.canceled_at && (
              <DropdownMenuItem onSelect={() => onRepeat({ date: plan.plan_date, plan, task })}>
                {repeatText("repeat")}
              </DropdownMenuItem>
            )
          ))}
        {editable && onReorder && (
          <>
            <DropdownMenuItem onSelect={() => onReorder(plan, -1)}>{t("moveUp")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onReorder(plan, 1)}>{t("moveDown")}</DropdownMenuItem>
          </>
        )}
        {editable && completeTask && (
          <DropdownMenuItem onSelect={completeTask}>{t("completeTask")}</DropdownMenuItem>
        )}
        {editable && onAction && (
          <>
            {!plan.completed_at && !plan.canceled_at && plan.kind === "meeting" && (
              <DropdownMenuItem onSelect={() => onAction(plan, "complete")}>
                {t("completeMeeting")}
              </DropdownMenuItem>
            )}
            {!plan.completed_at && !plan.canceled_at && (
              <DropdownMenuItem onSelect={() => onAction(plan, "cancel")}>
                {t("cancelSlot")}
              </DropdownMenuItem>
            )}
            {((plan.canceled_at && !task?.completed_at && !task?.canceled_at) ||
              (plan.completed_at && plan.kind === "meeting")) && (
              <DropdownMenuItem onSelect={() => onAction(plan, "reopen")}>
                {t("reopenSlot")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onSelect={() => onAction(plan, "trash")}
            >
              {plan.series_id ? repeatText("removeOne") : t("removeSlot")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
  return (
    <>
      {menu}
      {recording && tracking && (
        <TrackingEntryDialog
          data={tracking.workspaceData}
          target={{
            kind: "create",
            date: plan.plan_date,
            title: slot.title,
            taskId: plan.task_id ?? undefined,
            planId: plan.id,
            startAt: plan.starts_at ?? undefined,
            durationMinutes: effortMinutes(plan) || undefined,
          }}
          onClose={() => setRecording(false)}
        />
      )}
    </>
  );
}

export function usePlanSlotClock(plan: TimePlan) {
  const t = useTranslations("time.planner");
  if (!plan.starts_at || !plan.duration_minutes)
    return t(plan.time_mode === "all_day" ? "allDay" : "noTime");
  const end = Date.parse(plan.starts_at) + plan.duration_minutes * 60_000;
  return `${planClock(plan.starts_at, plan.time_zone)}–${planClock(end, plan.time_zone)}`;
}

export function PlanSlotClock({ plan }: { plan: TimePlan }) {
  return usePlanSlotClock(plan);
}

function CompactPlanSlot({
  slot,
  highlight,
  ...controls
}: SlotControls & {
  slot: PlanSlot;
  highlight: boolean;
}) {
  const t = useTranslations("time.planner");
  const tt = useTranslations("time.tracking");
  const tracking = useTrackingTimer();
  const { onOpen } = controls;
  const { plan, task } = slot;
  const clock = usePlanSlotClock(plan);
  const effort = effortMinutes(plan);
  const duration = usePlanDuration(effort);
  const title = slot.title ?? t("taskSlot");
  const timer = tracking?.query.data;
  const current =
    timer?.state &&
    timer.sessions.some((session) => session.plan_id === plan.id && !session.finished_at)
      ? timer.state
      : undefined;
  const canStart =
    tracking?.canUse &&
    tracking.show &&
    timer &&
    plan.member_id === tracking.memberId &&
    !plan.calendarMasked &&
    !plan.completed_at &&
    !plan.canceled_at &&
    !plan.deleted_at;
  const running = current && current.status === "running";
  const TimerIcon = running ? Pause : Play;
  const StatusIcon = plan.completed_at ? CircleCheck : plan.canceled_at ? CircleX : Circle;
  const priority = plan.priority_override ?? task?.priority;
  const path = task
    ? [slot.projectName ?? t("noProject"), slot.directionName].filter(Boolean).join(" / ")
    : plan.location;
  const status = plan.canceled_at ? t("canceled") : plan.completed_at ? t("done") : t("openSlot");
  const titleStyle = cn("break-words text-start font-semibold", plan.canceled_at && "line-through");

  if (plan.calendarMasked)
    return (
      <li
        className="flex min-h-12 items-center gap-3 px-2 text-sm text-muted-foreground"
        key={plan.id}
      >
        <span className="w-24 shrink-0 text-xs tabular-nums">{clock}</span>
        <span>{title}</span>
      </li>
    );
  return (
    <li
      className={cn(
        "grid min-h-12 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-1.5 px-2 py-1 text-sm sm:grid-cols-[auto_6.75rem_minmax(0,1fr)_4.5rem_auto] sm:gap-x-2",
        (highlight || current) && "bg-teal-50 dark:bg-teal-950/60",
      )}
      draggable={slot.editable && !current && !controls.pending && Boolean(controls.onDragStart)}
      onDragStart={(event) => controls.onDragStart?.(event, slot)}
    >
      <div className="flex items-center gap-1 self-center">
        <StatusIcon
          role="img"
          aria-label={status}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div className="w-7">
          {canStart && (
            <Button
              size="icon"
              variant="ghost"
              className="size-7"
              aria-label={tt(current ? (running ? "pause" : "resume") : "start")}
              title={tt(current ? (running ? "pause" : "resume") : "start")}
              disabled={tracking.pending}
              onClick={() => {
                if (current) tracking.toggle();
                else if (timer.state || task?.completed_at || task?.canceled_at)
                  tracking.openStart({ planId: plan.id, taskId: plan.task_id ?? undefined, title });
                else
                  void tracking.run({
                    type: "start",
                    plan_id: plan.id,
                    task_id: plan.task_id,
                    title,
                  });
              }}
            >
              <TimerIcon aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <span className="col-start-2 text-xs tabular-nums text-muted-foreground sm:col-auto">
        {plan.time_mode === "date_only" ? t("onThisDay") : clock}
      </span>
      <div className="col-start-2 min-w-0 self-center sm:col-auto">
        {(slot.editable || plan.calendar) && onOpen ? (
          <button
            type="button"
            className={cn(titleStyle, "hover:underline")}
            onClick={() => onOpen({ date: plan.plan_date, plan })}
          >
            {title}
          </button>
        ) : (
          <p className={titleStyle}>{title}</p>
        )}
        {path && <p className="break-words text-xs text-muted-foreground">{path}</p>}
        {plan.source === "calendar" && <CalendarSlotBadge plan={plan} hideIcon />}
      </div>
      <span className="hidden text-end text-xs tabular-nums text-muted-foreground sm:block">
        {effort ? duration : "—"}
      </span>
      <div className="col-start-3 row-start-1 row-span-2 flex items-center justify-end sm:col-auto sm:row-auto">
        {!!priority && (
          <Flag
            className="size-3 text-muted-foreground"
            role="img"
            aria-label={t("slotPriorityValue", { priority })}
          />
        )}
        <PlanSlotMenu slot={slot} {...controls} compact canMove={!current} />
      </div>
    </li>
  );
}

export function PlanDayList({
  slots,
  empty,
  showNotes,
  hideCalendarIcons,
  compact,
  highlightId,
  ...controls
}: SlotControls & {
  slots: PlanSlot[];
  empty?: string | null;
  showNotes?: boolean;
  hideCalendarIcons?: boolean;
  compact?: boolean;
  highlightId?: string;
}) {
  const t = useTranslations("time.planner");
  const { onOpen } = controls;
  if (!slots.length)
    return empty === null ? null : (
      <p
        className={cn(
          "text-sm text-muted-foreground",
          compact ? "px-2 py-3" : "px-4 py-8 text-center",
        )}
      >
        {empty ?? t("emptyDay")}
      </p>
    );
  return (
    <ul className={compact ? "divide-y" : "grid gap-2"} aria-label={t("daySlots")}>
      {slots.map((slot) => {
        const { plan } = slot;
        if (compact)
          return (
            <CompactPlanSlot
              key={plan.id}
              slot={slot}
              highlight={plan.id === highlightId}
              {...controls}
            />
          );
        const Icon = plan.completed_at
          ? CircleCheck
          : plan.kind === "meeting"
            ? UsersRound
            : hideCalendarIcons
              ? null
              : plan.time_mode === "timed"
                ? CalendarClock
                : CalendarDays;
        const label = slot.title ?? t("taskSlot");
        const metadata = [slot.identifier, slot.projectName, slot.teamName, plan.location]
          .filter(Boolean)
          .join(" · ");
        const effort = effortMinutes(plan);
        return (
          <li
            key={plan.id}
            className={cn(
              "flex items-start gap-2 rounded-lg border border-l-[3px] bg-card p-2 text-sm sm:gap-3 sm:p-3",
              slotColors[slot.color ?? 0],
            )}
            draggable={slot.editable && !controls.pending && Boolean(controls.onDragStart)}
            onDragStart={(event) => controls.onDragStart?.(event, slot)}
          >
            {Icon && (
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                <Icon className="size-4" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1 self-center">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                {(slot.editable || plan.calendar) && onOpen ? (
                  <button
                    className={cn(
                      "max-w-full break-words text-left font-semibold hover:underline",
                      plan.canceled_at && "line-through",
                    )}
                    onClick={() => onOpen({ date: plan.plan_date, plan })}
                  >
                    {label}
                  </button>
                ) : (
                  <p
                    className={cn("break-words font-semibold", plan.canceled_at && "line-through")}
                  >
                    {label}
                  </p>
                )}
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  <PlanSlotClock plan={plan} />
                </span>
                <CalendarSlotBadge plan={plan} hideIcon={hideCalendarIcons} />
              </div>
              <p className="break-words text-xs text-muted-foreground">
                {[
                  metadata,
                  effort ? t("minutes", { count: effort }) : "",
                  plan.canceled_at ? t("canceled") : plan.completed_at ? t("done") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {showNotes && plan.notes && (
                <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                  {plan.notes}
                </p>
              )}
            </div>
            <PlanSlotMenu slot={slot} {...controls} />
          </li>
        );
      })}
    </ul>
  );
}
