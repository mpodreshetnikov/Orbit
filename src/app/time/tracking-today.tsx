"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, Check, GripHorizontal } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  useTimeWorkEntries,
  useTimeWorkMutation,
  type TrackingEntry,
} from "@/hooks/use-time-tracking-entries";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingEntryDialog } from "./tracking-entry";
import { trackingClock, trackingHoursMinutes } from "./tracking-model";
import { TrackingRecordList } from "./tracking-records";
import {
  trackingDateScope,
  trackingDaySlices,
  trackingDayTotals,
  trackingRetimedRange,
  trackingScalePositions,
  type TrackingDaySlice,
} from "./tracking-today-model";
import { useTrackingTimer } from "./tracking-timer";

export function useTrackingToday(
  workspaceId: string | undefined,
  memberId: string,
  date: string,
  refetchInterval?: number,
) {
  const timer = useTrackingTimer();
  const clockOffset = timer?.query.data?.clockOffset ?? 0;
  const query = useTimeWorkEntries(
    workspaceId,
    { ...trackingDateScope(date), memberId },
    refetchInterval,
  );
  const running = Boolean(query.data?.some((entry) => !entry.end_at));
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [running]);
  const now = (running ? clock : Date.now()) + clockOffset;
  const slices = query.data ? trackingDaySlices(query.data, date, now) : [];
  return { query, now, slices };
}

export function TrackingDayLoad({
  slices,
  now,
  planned,
  goal,
  pending,
  failed,
}: {
  slices: TrackingDaySlice[];
  now: number;
  planned: number;
  goal?: number;
  pending: boolean;
  failed: boolean;
}) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const totals = trackingDayTotals(slices, now);
  const goalSeconds = goal ? goal * 60 : undefined;
  const showGoal = Boolean(goalSeconds && !pending && !failed);
  const percent = goalSeconds ? Math.min(totals.actual / goalSeconds, 1) * 100 : 0;
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {showGoal && (
        <span
          role="meter"
          aria-valuemin={0}
          aria-valuemax={goalSeconds}
          aria-valuenow={Math.min(totals.actual, goalSeconds!)}
          aria-label={t("actualGoal")}
          aria-valuetext={t("actualAgainstGoal", {
            actual: trackingHoursMinutes(totals.actual),
            goal: trackingHoursMinutes(goalSeconds!),
          })}
          className="relative grid size-8 shrink-0 place-items-center rounded-full text-teal-700 dark:text-teal-400"
          style={{
            background: `conic-gradient(currentColor ${percent}%, var(--muted) ${percent}%)`,
          }}
        >
          <span className="size-6 rounded-full bg-card" />
          {percent === 100 && <Check className="absolute size-4" aria-hidden />}
        </span>
      )}
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap gap-x-2 gap-y-0.5 text-sm tabular-nums">
          <span>{t("planTotal", { total: trackingHoursMinutes(planned * 60) })}</span>
          {pending ? (
            <span role="status" className="text-muted-foreground">
              {common("loading")}
            </span>
          ) : failed ? (
            <span role="alert" className="inline-flex items-center gap-1 text-destructive">
              <AlertCircle className="size-3.5" aria-hidden />
              {t("recordUnavailable")}
            </span>
          ) : (
            <span className="font-semibold">
              {t("loggedTime", { actual: trackingHoursMinutes(totals.actual) })}
            </span>
          )}
        </p>
        {!failed && !pending && (showGoal || totals.actual > 0) && (
          <p className="flex flex-wrap gap-x-2 text-xs tabular-nums text-muted-foreground">
            {showGoal && (
              <span>
                {t("remainingGoal", {
                  total: trackingHoursMinutes(Math.max(0, goalSeconds! - totals.actual)),
                })}
              </span>
            )}
            {totals.sources
              .filter((item) => item.seconds > 0)
              .map((item) => (
                <span key={item.source}>
                  {t(`source.${item.source}`)} {trackingHoursMinutes(item.seconds)}
                </span>
              ))}
          </p>
        )}
      </div>
    </div>
  );
}

export function TrackingTodayRecords({
  slices,
  data,
  now,
  scale,
}: {
  slices: TrackingDaySlice[];
  data: TimeWorkspace;
  now: number;
  scale: boolean;
}) {
  const t = useTranslations("time.tracking");
  const visible = scale ? slices.filter(({ record }) => record.is_time_approximate) : slices;
  const bounds = new Map(visible.map((slice) => [slice.record.id, slice]));
  const planned = visible
    .filter(({ record }) => !record.session.is_unplanned)
    .map(({ record }) => record);
  const offPlan = visible
    .filter(({ record }) => record.session.is_unplanned)
    .map(({ record }) => record);
  return (
    <>
      {planned.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">{t(scale ? "actualUntimed" : "actual")}</h3>
          <TrackingRecordList data={data} entries={planned} now={now} bounds={bounds} />
        </section>
      )}
      {offPlan.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="text-sm font-semibold">{t("offPlan", { count: offPlan.length })}</h3>
          <TrackingRecordList data={data} entries={offPlan} now={now} bounds={bounds} />
        </section>
      )}
    </>
  );
}

const accents = {
  timer: "border-teal-600/70 bg-teal-100 text-teal-950 dark:bg-teal-950 dark:text-teal-200",
  manual: "border-blue-600/60 bg-blue-100 text-blue-950 dark:bg-blue-950 dark:text-blue-200",
  from_plan:
    "border-amber-600/60 bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200",
};
type Edge = "start" | "end";
type Drag = { pointerId: number; id: string; edge: Edge; y: number; delta: number };
type ScalePosition = ReturnType<typeof trackingScalePositions>[number];

export function TrackingActualScale({
  slices,
  data,
  date,
  now,
  hourHeight,
}: {
  slices: TrackingDaySlice[];
  data: TimeWorkspace;
  date: string;
  now: number;
  hourHeight: number;
}) {
  const t = useTranslations("time.tracking");
  const tracking = useTrackingTimer();
  const activeTimer = tracking?.query.data?.state?.status === "running" ? tracking : undefined;
  const mutation = useTimeWorkMutation(data.workspace.id);
  const [edit, setEdit] = useState<string>();
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<Drag>();
  const items = trackingScalePositions(slices, date);
  const offset = (minute: number) => (minute * hourHeight) / 60;

  function update(entry: TrackingEntry, edge: Edge, minutes: number) {
    if (!minutes) return;
    const range = trackingRetimedRange(entry, edge, minutes, now);
    if (!range) {
      toast.error(t("invalidRange"));
      return;
    }
    void mutation
      .mutateAsync({
        id: entry.id,
        revision: entry.revision,
        action: { type: "edit_interval", ...range },
      })
      .catch((error: unknown) => {
        const label =
          error instanceof TimeTrackingError && error.code === "23P01"
            ? "overlapRecord"
            : error instanceof TimeTrackingError && error.code === "PT409"
              ? "staleRecord"
              : "saveError";
        toast.error(t(label), {
          action: { label: t("editRecord"), onClick: () => setEdit(entry.id) },
        });
      });
  }

  function handle(item: ScalePosition, edge: Edge, title: string) {
    function currentDrag(pointerId: number) {
      const active = drag.current;
      return active?.pointerId === pointerId && active.id === item.record.id && active.edge === edge
        ? active
        : null;
    }
    function cancel(event: React.PointerEvent) {
      if (!currentDrag(event.pointerId)) return;
      drag.current = null;
      setDraft(undefined);
    }
    return (
      <button
        type="button"
        aria-label={t(edge === "start" ? "resizeStart" : "resizeEnd", { title })}
        disabled={mutation.isPending}
        className={cn(
          "absolute inset-x-0 z-10 grid h-3 touch-none cursor-ns-resize place-items-center opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-70",
          edge === "start" ? "top-0" : "bottom-0",
        )}
        onPointerDown={(event) => {
          if (event.button !== 0 || drag.current) return;
          drag.current = {
            pointerId: event.pointerId,
            id: item.record.id,
            edge,
            y: event.clientY,
            delta: 0,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          const active = currentDrag(event.pointerId);
          if (!active) return;
          const delta = Math.round(((event.clientY - active.y) * 60) / hourHeight);
          drag.current = { ...active, delta };
          setDraft(drag.current);
        }}
        onPointerUp={(event) => {
          const moved = currentDrag(event.pointerId);
          if (!moved) return;
          cancel(event);
          update(item.record, edge, moved.delta);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          if (!event.repeat) update(item.record, edge, event.key === "ArrowUp" ? -1 : 1);
        }}
      >
        <GripHorizontal className="size-3" aria-hidden />
      </button>
    );
  }

  return (
    <div className="relative min-w-0 border-s bg-muted/15" aria-label={t("actual")}>
      {Array.from({ length: 24 }, (_, hour) => (
        <div key={hour} className="border-b" style={{ height: hourHeight }} />
      ))}
      {items.map((item) => {
        const { record, lane, lanes } = item;
        const running = !record.end_at;
        const writable =
          data.me.kind === "human" && data.me.role !== "guest" && data.me.id === record.member_id;
        const name = record.task_title_snapshot ?? record.session.title ?? t("noTask");
        const delta = draft?.id === record.id ? draft.delta : 0;
        const start = Math.max(0, item.start + (draft?.edge === "start" ? delta : 0));
        const end = Math.min(1440, item.end + (draft?.edge === "end" ? delta : 0));
        const runningEditor = writable && running ? activeTimer : undefined;
        return (
          <div
            key={record.id}
            className={cn(
              "group absolute min-w-0 overflow-hidden rounded border px-1 text-xs",
              accents[record.source as keyof typeof accents],
            )}
            style={{
              top: offset(start),
              height: Math.max(22, offset(end - start)),
              insetInlineStart: `calc(${(100 * lane) / lanes}% + .125rem)`,
              width: `calc(${100 / lanes}% - .25rem)`,
            }}
          >
            <button
              type="button"
              className="max-w-full truncate py-0.5 text-start font-semibold focus-visible:outline-ring"
              title={`${name} · ${trackingClock(new Date(item.from), record.tz)}`}
              disabled={!writable || (running && !runningEditor)}
              onClick={() =>
                runningEditor
                  ? runningEditor.open({
                      kind: "moment",
                      action: "edit_start",
                      sessionId: record.session_id,
                    })
                  : setEdit(record.id)
              }
            >
              {name}
            </button>
            {writable && !running && !item.startClipped && handle(item, "start", name)}
            {writable && !running && !item.endClipped && handle(item, "end", name)}
          </div>
        );
      })}
      {edit && (
        <TrackingEntryDialog
          data={data}
          target={{ kind: "edit", intervalId: edit }}
          onClose={() => setEdit(undefined)}
        />
      )}
    </div>
  );
}
