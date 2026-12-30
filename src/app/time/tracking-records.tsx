"use client";

import React, { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Ellipsis, Link2, Play, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import {
  useTimeWorkEntries,
  useTimeWorkMutation,
  type TrackingEntry,
  type WorkEdit,
} from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TrackingAddTimeButton, TrackingEntryDialog } from "./tracking-entry";
import { trackingClock, trackingHoursMinutes, trackingUnionSeconds } from "./tracking-model";
import { useTrackingTimer } from "./tracking-timer";

type WorkIntent = { id: string; revision: number; action: WorkEdit };

export function TrackingRecordActions({
  data,
  intervalId,
  intervalRevision,
  running,
  needsReview,
}: {
  data: TimeWorkspace;
  intervalId: string;
  intervalRevision: number;
  running: boolean;
  needsReview?: boolean;
}) {
  const t = useTranslations("time.tracking");
  const catalog = useTranslations("time.catalog");
  const [edit, setEdit] = useState(false);
  const mutation = useTimeWorkMutation(data.workspace.id);
  if (running) return null;
  const target = { id: intervalId, revision: intervalRevision };
  function report(error: unknown) {
    toast.error(
      t(error instanceof TimeTrackingError && error.code === "PT409" ? "staleRecord" : "saveError"),
    );
  }
  async function trash() {
    try {
      const result = await mutation.mutateAsync({ ...target, action: { type: "trash_interval" } });
      const revision =
        result &&
        typeof result === "object" &&
        "revision" in result &&
        typeof result.revision === "number"
          ? result.revision
          : intervalRevision + 1;
      toast.success(t("recordTrashed"), {
        action: {
          label: catalog("undo"),
          onClick: () =>
            void mutation
              .mutateAsync({ id: intervalId, revision, action: { type: "restore_interval" } })
              .catch(report),
        },
      });
    } catch (error) {
      report(error);
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            disabled={mutation.isPending}
            aria-label={t("recordActions")}
          >
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEdit(true)}>{t("editRecord")}</DropdownMenuItem>
          {needsReview && (
            <DropdownMenuItem
              onSelect={() =>
                void mutation
                  .mutateAsync({ ...target, action: { type: "acknowledge_interval" } })
                  .catch(report)
              }
            >
              {t("checked")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => void trash()}
            className="text-destructive focus:text-destructive"
          >
            {t("trashRecord")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {edit && (
        <TrackingEntryDialog
          data={data}
          target={{ kind: "edit", intervalId }}
          onClose={() => setEdit(false)}
        />
      )}
    </>
  );
}

export function TrackingRecordList({
  data,
  entries,
  now = Date.now(),
  bounds,
}: {
  data: TimeWorkspace;
  entries: TrackingEntry[];
  now?: number;
  bounds?: ReadonlyMap<string, { from: number; to: number }>;
}) {
  const t = useTranslations("time.tracking");
  const format = useFormatter();
  const parallel = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (!entry.parallel_group_id) continue;
    const set = parallel.get(entry.parallel_group_id) ?? new Set<string>();
    set.add(entry.session_id);
    parallel.set(entry.parallel_group_id, set);
  }
  if (!entries.length)
    return <p className="px-3 py-4 text-sm text-muted-foreground">{t("emptyRecords")}</p>;
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {entries.map((entry) => {
        const slice = bounds?.get(entry.id);
        const start = new Date(slice?.from ?? entry.start_at);
        const running = !entry.end_at;
        const finish = new Date(slice?.to ?? entry.end_at ?? now);
        const endsHere = !running || Boolean(slice && slice.to < now);
        const duration = Math.max(0, Math.floor((finish.getTime() - start.getTime()) / 1000));
        const grouped = (parallel.get(entry.parallel_group_id ?? "")?.size ?? 0) > 1;
        return (
          <li
            key={entry.id}
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2 py-2 text-sm sm:px-3"
          >
            <div className="min-w-0 flex-[1_1_10rem]">
              <p className="break-words font-medium">
                {entry.task_title_snapshot ?? entry.session.title ?? t("noTask")}
              </p>
              <p className="text-xs tabular-nums text-muted-foreground">
                {format.dateTime(start, { timeZone: entry.tz, month: "short", day: "numeric" })}
                {" · "}
                {t(`source.${entry.source as "manual" | "timer" | "from_plan"}`)}
                {" · "}
                {entry.is_time_approximate
                  ? t("approximate")
                  : `${trackingClock(start, entry.tz)}–${endsHere ? trackingClock(finish, entry.tz) : t("running")}`}
              </p>
            </div>
            {grouped && (
              <Link2 className="size-4 text-muted-foreground" aria-label={t("parallel")} />
            )}
            {entry.needs_review && (
              <span className="rounded bg-amber-100 px-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {t("needsReview")}
              </span>
            )}
            <span className="text-sm tabular-nums" title={t("seconds", { total: duration })}>
              {trackingHoursMinutes(duration)}
            </span>
            {entry.member_id === data.me.id && (
              <TrackingRecordActions
                data={data}
                intervalId={entry.id}
                intervalRevision={entry.revision}
                running={running}
                needsReview={entry.needs_review}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TrackingTaskPanel({
  data,
  task,
  estimateUnit,
}: {
  data: TimeWorkspace;
  task: TimeTask;
  estimateUnit?: string;
}) {
  const t = useTranslations("time.tracking");
  const show = data.settings.show_time_tracking;
  const tracking = useTrackingTimer();
  const canUse = Boolean(tracking?.canUse);
  const query = useTimeWorkEntries(show ? data.workspace.id : undefined, { taskId: task.id });
  if (!show) return null;
  const entries = query.data ?? [];
  const now = Date.now() + (tracking?.query.data?.clockOffset ?? 0);
  const members = new Set(entries.map((entry) => entry.member_id));
  const seconds = [...members].reduce(
    (total, member) =>
      total +
      trackingUnionSeconds(
        entries.filter((entry) => entry.member_id === member),
        now,
      ),
    0,
  );
  const estimate = task.estimate && estimateUnit === "minutes" ? task.estimate * 60 : undefined;
  return (
    <section className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold">
          <Timer className="size-4 text-teal-700" aria-hidden />
          {t("actual")}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {canUse && !task.archived_at && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => tracking?.openStart({ taskId: task.id })}
            >
              <Play aria-hidden />
              {t("start")}
            </Button>
          )}
          {canUse && !task.archived_at && <TrackingAddTimeButton data={data} taskId={task.id} />}
        </div>
      </div>
      {!query.isPending && !query.isError && (
        <p className="text-xs tabular-nums text-muted-foreground">
          {estimate
            ? t("estimateActual", {
                estimate: trackingHoursMinutes(estimate),
                actual: trackingHoursMinutes(seconds),
                percent: Math.round((seconds * 100) / estimate),
              })
            : t("loggedTime", { actual: trackingHoursMinutes(seconds) })}
        </p>
      )}
      {query.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {t("recordUnavailable")}
        </p>
      ) : (
        entries.length > 0 && <TrackingRecordList data={data} entries={entries} now={now} />
      )}
    </section>
  );
}

export function TrackingTrash({ data }: { data: TimeWorkspace }) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const catalog = useTranslations("time.catalog");
  const query = useTimeWorkEntries(data.workspace.id, { memberId: data.me.id, trash: true });
  const mutation = useTimeWorkMutation(data.workspace.id);
  const [purge, setPurge] = useState<WorkIntent>();
  const entries = query.data ?? [];
  const seenSessions = new Set<string>();
  const visible = entries.filter((entry) => {
    if (!entry.session.deleted_at) return true;
    if (seenSessions.has(entry.session.id)) return false;
    seenSessions.add(entry.session.id);
    return true;
  });
  async function apply(intent: WorkIntent) {
    try {
      await mutation.mutateAsync(intent);
      setPurge(undefined);
      toast.success(t(intent.action.type === "purge_session" ? "recordPurged" : "recordRestored"));
    } catch {
      toast.error(t("saveError"));
    }
  }
  if (query.isPending) return <p role="status">{common("loading")}</p>;
  if (query.isError) return <p role="alert">{t("recordUnavailable")}</p>;
  if (!visible.length)
    return <p className="rounded-lg border p-4 text-sm text-muted-foreground">{t("emptyTrash")}</p>;
  return (
    <div>
      <ul className="divide-y rounded-lg border bg-card">
        {visible.map((entry) => {
          const session = entry.session;
          const deleted = Boolean(session.deleted_at);
          const target = deleted
            ? { id: session.id, revision: session.revision }
            : { id: entry.id, revision: entry.revision };
          return (
            <li key={entry.id} className="flex flex-wrap items-center gap-2 p-2 text-sm">
              <p className="min-w-0 flex-1 break-words">
                {entry.task_title_snapshot ?? session.title ?? t("noTask")}
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() =>
                  void apply({
                    ...target,
                    action: { type: deleted ? "restore_session" : "restore_interval" },
                  })
                }
              >
                {catalog("restore")}
              </Button>
              {deleted && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  disabled={mutation.isPending}
                  onClick={() => setPurge({ ...target, action: { type: "purge_session" } })}
                >
                  {catalog("purge")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {purge && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setPurge(undefined);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{catalog("purge")}</DialogTitle>
              <DialogDescription>{t("confirmPurge")}</DialogDescription>
            </DialogHeader>
            <Button
              variant="destructive"
              disabled={mutation.isPending}
              onClick={() => void apply(purge)}
            >
              {catalog("purge")}
            </Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
