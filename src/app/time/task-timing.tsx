"use client";

import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTimePlans, type TimePlan } from "@/hooks/use-time-plans";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDayStartUtc } from "@/lib/mcp/local-day";
import { cn } from "@/lib/utils";
import { TaskDate } from "./task-date";
import { localDay } from "./task-views";
import { WorkDuration } from "./time-report-records";
import { useTrackingTimer } from "./tracking-timer";
import { useTrackingToday } from "./tracking-today";
import { trackingDayTotals } from "./tracking-today-model";
import { planClock } from "./week-plan-model";

function groupByTask<T>(items: readonly T[], taskId: (item: T) => string | null) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = taskId(item);
    if (!id) continue;
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

export function nearestTaskPlans(plans: readonly TimePlan[], now: number) {
  return plans
    .map((plan) => ({
      plan,
      start: Date.parse(plan.starts_at ?? localDayStartUtc(plan.plan_date, plan.time_zone)),
    }))
    .sort(
      (a, b) =>
        Math.abs(a.start - now) - Math.abs(b.start - now) ||
        a.start - b.start ||
        a.plan.sort_order - b.plan.sort_order ||
        a.plan.id.localeCompare(b.plan.id),
    )
    .map(({ plan }) => plan);
}

const TaskTimingContext = createContext<ReturnType<typeof useTiming> | null>(null);

function useTiming(data: TimeWorkspace, active: boolean) {
  const tracking = useTrackingTimer();
  const [slotsTask, setSlotsTask] = useState<TimeTask>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [active]);
  const today = localDay(new Date(now), data.settings.time_zone ?? data.workspace.time_zone);
  const plans = useTimePlans(data.workspace.id, {
    memberId: active ? data.me.id : undefined,
    openOnly: true,
  });
  const work = useTrackingToday(
    active && tracking?.show ? data.workspace.id : undefined,
    data.me.id,
    today,
    30_000,
  );
  const taskPlans = useMemo(() => {
    const groups = groupByTask(plans.data ?? [], (plan) =>
      plan.hidden_by_series || plan.deleted_at || plan.completed_at || plan.canceled_at
        ? null
        : plan.task_id,
    );
    for (const [id, slots] of groups) groups.set(id, nearestTaskPlans(slots, now));
    return groups;
  }, [plans.data, now]);
  const taskWork = groupByTask(work.slices, ({ record }) => record.session.task_id);
  const timer = tracking?.query.data;
  const sessions =
    timer?.sessions.filter(
      (session) =>
        !session.finished_at &&
        !session.deleted_at &&
        session.parallel_group_id === timer.state?.parallel_group_id,
    ) ?? [];
  const activeIds = new Set(sessions.map((session) => session.task_id));
  return {
    tracking,
    sessions,
    timer,
    activeIds,
    plans,
    work,
    taskPlans,
    taskWork,
    today,
    slotsTask,
    setSlotsTask,
  };
}

export function TaskTimingProvider({
  data,
  active = true,
  children,
}: {
  data: TimeWorkspace;
  active?: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("time.taskWeek");
  const timing = useTiming(data, active);
  const { slotsTask, setSlotsTask } = timing;
  return (
    <TaskTimingContext.Provider value={timing}>
      {children}
      {slotsTask && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSlotsTask(undefined);
          }}
        >
          <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl">
            <DialogHeader>
              <DialogTitle>{t("plannedSlots")}</DialogTitle>
              <DialogDescription>{slotsTask.title}</DialogDescription>
            </DialogHeader>
            <ul className="space-y-2 text-sm">
              {(timing.taskPlans.get(slotsTask.id) ?? []).map((slot) => (
                <li className="flex flex-wrap gap-2" key={slot.id}>
                  <SlotText slot={slot} />
                </li>
              ))}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </TaskTimingContext.Provider>
  );
}

export function useTaskFocus() {
  const timing = useContext(TaskTimingContext);
  return (id: string) =>
    timing?.tracking?.show && timing.activeIds.has(id) ? timing.timer?.state?.status : undefined;
}

function SlotText({ slot }: { slot: TimePlan }) {
  const t = useTranslations("time.planner");
  const task = useTranslations("time.task");
  const start = slot.starts_at;
  const end =
    start && slot.duration_minutes ? Date.parse(start) + slot.duration_minutes * 60_000 : undefined;
  const endDate = end === undefined ? undefined : localDay(new Date(end), slot.time_zone);
  const clock = start
    ? `${planClock(start, slot.time_zone)}${end === undefined ? "" : `–${planClock(end, slot.time_zone)}`}`
    : slot.time_mode === "all_day"
      ? t("allDay")
      : task("onThisDay");
  return (
    <>
      <span>{clock}</span>
      <span className="text-muted-foreground">
        <TaskDate date={slot.plan_date} />
        {endDate && endDate !== slot.plan_date && (
          <>
            –<TaskDate date={endDate} />
          </>
        )}
      </span>
    </>
  );
}

export function TaskRowSchedule({
  task,
  className,
  compact,
}: {
  task: TimeTask;
  className?: string;
  compact?: boolean;
}) {
  const timing = useContext(TaskTimingContext);
  const planner = useTranslations("time.planner");
  const week = useTranslations("time.taskWeek");
  const common = useTranslations("common");
  const slots = timing?.taskPlans.get(task.id) ?? [];
  if (timing?.plans.isError)
    return (
      <span className={cn(className, "text-xs text-destructive")}>{planner("loadError")}</span>
    );
  if (timing?.plans.isPending)
    return (
      <span className={cn(className, "text-xs text-muted-foreground")}>{common("loading")}</span>
    );
  if (!slots.length)
    return (
      <span aria-hidden className={cn(className, "hidden text-xs text-muted-foreground md:inline")}>
        —
      </span>
    );
  return (
    <div className={cn("min-w-0 text-xs tabular-nums", className)}>
      <button
        type="button"
        className={cn(
          "flex w-full min-w-0 rounded px-1 py-0.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring",
          compact
            ? "flex-wrap items-center justify-start gap-x-1 sm:justify-end"
            : "flex-wrap items-baseline gap-x-1 sm:items-start sm:flex-col",
        )}
        aria-label={`${week("plannedSlots")} · ${task.title}`}
        onClick={() => timing?.setSlotsTask(task)}
      >
        <SlotText slot={slots[0]} />
        {slots.length > 1 && <span className="text-muted-foreground">+{slots.length - 1}</span>}
      </button>
    </div>
  );
}

export function TaskRowTimer({
  task,
  writable,
  busy,
  closed,
}: {
  task: TimeTask;
  writable: boolean;
  busy?: boolean;
  closed: boolean;
}) {
  const timing = useContext(TaskTimingContext);
  const t = useTranslations("time.tracking");
  const tracking = useTrackingTimer();
  const timer = timing?.timer;
  if (!tracking?.show) return null;
  const current = timing?.activeIds.has(task.id);
  const running = current && timer?.state?.status === "running";
  const paused = current && timer?.state?.status === "paused";
  const parallel = (timing?.sessions.length ?? 0) > 1;
  const label = t(
    running
      ? parallel
        ? "pauseAll"
        : "pause"
      : paused
        ? parallel
          ? "resumeAll"
          : "resume"
        : timer?.state?.status === "paused"
          ? "switchAndStart"
          : "start",
  );

  function toggle() {
    if (!timer || !tracking || !timing) return;
    if (running || paused) {
      void tracking.run({ type: running ? "pause" : "resume" });
      return;
    }
    const mode = timer.state ? "switch" : "start";
    const todayPlans =
      timing.taskPlans.get(task.id)?.filter((slot) => slot.plan_date === timing.today) ?? [];
    if (timer.state?.status === "paused" || closed || todayPlans.length > 1) {
      tracking.open({ kind: "picker", mode, target: { taskId: task.id } });
      return;
    }
    const [slot] = todayPlans;
    void tracking.run({ type: mode, task_id: task.id, ...(slot ? { plan_id: slot.id } : {}) });
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-9 shrink-0"
      title={label}
      aria-label={`${label} · ${task.title}`}
      disabled={
        busy ||
        !timing ||
        tracking.pending ||
        !timer ||
        tracking.query.isError ||
        (!current && (!writable || timing.plans.isError || timing.plans.isPending))
      }
      onClick={toggle}
    >
      {running ? <Pause aria-hidden /> : <Play aria-hidden />}
    </Button>
  );
}

export function TaskRowActual({ task, className }: { task: TimeTask; className?: string }) {
  const timing = useContext(TaskTimingContext);
  const tracking = useTrackingTimer();
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const format = useFormatter();
  if (!tracking?.show) return null;
  const seconds = timing?.work.query.isSuccess
    ? trackingDayTotals(timing.taskWork.get(task.id) ?? [], timing.work.now).actual
    : undefined;
  return (
    <span
      className={cn("tabular-nums text-xs text-muted-foreground", className)}
      title={seconds === undefined ? undefined : t("today")}
    >
      {timing?.work.query.isError ? (
        <span className="text-destructive">{t("recordUnavailable")}</span>
      ) : seconds === undefined ? (
        common("loading")
      ) : seconds < 60 ? (
        format.number(seconds, { style: "unit", unit: "second", unitDisplay: "narrow" })
      ) : (
        <WorkDuration seconds={seconds} />
      )}
    </span>
  );
}

export function TaskListToday() {
  const timing = useContext(TaskTimingContext);
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  if (!timing?.tracking?.show) return null;
  const { query, slices, now } = timing.work;
  return (
    <span className="col-start-3 row-start-1 flex items-center gap-1 text-xs text-muted-foreground">
      {t("today")}
      {query.isError ? (
        <span className="text-destructive">{t("recordUnavailable")}</span>
      ) : query.isPending ? (
        common("loading")
      ) : (
        <WorkDuration seconds={trackingDayTotals(slices, now).actual} />
      )}
    </span>
  );
}
