"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  useTimeWorkSlices,
  type ReportInput,
  type WorkSlice,
  type WorkSource,
} from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskDate } from "./task-date";
import { TrackingEntryDialog } from "./tracking-entry";
import { TrackingRecordActions } from "./tracking-records";

export function WorkDuration({ seconds }: { seconds: number }) {
  const t = useTranslations("time.reports");
  const minutes = Math.floor(seconds / 60);
  return (
    <span className="whitespace-nowrap tabular-nums" title={t("seconds", { count: seconds })}>
      {minutes
        ? minutes < 60
          ? t("minutes", { count: minutes })
          : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`
        : seconds
          ? t("underMinute")
          : t("minutes", { count: 0 })}
    </span>
  );
}

export type RecordScope = {
  input: ReportInput;
  label?: string;
  include?: (slice: WorkSlice) => boolean;
};
const limit = 50;

export function TimeRecordDrawer({
  data,
  scope,
  onClose,
}: {
  data: TimeWorkspace;
  scope: RecordScope;
  onClose: () => void;
}) {
  const t = useTranslations("time.reports");
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        className="grid h-dvh w-full min-w-0 auto-rows-max grid-cols-1 content-start gap-4 overflow-y-auto p-4 sm:max-w-2xl sm:p-6"
      >
        <SheetHeader className="pr-6 text-left">
          <SheetTitle>{scope.label || t("records")}</SheetTitle>
          <SheetDescription>{t("recordsHint")}</SheetDescription>
        </SheetHeader>
        <TimeReportRecords data={data} scope={scope} />
      </SheetContent>
    </Sheet>
  );
}

export function TimeReportRecords({
  data,
  scope,
  date,
}: {
  data: TimeWorkspace;
  scope: RecordScope;
  date?: string;
}) {
  const t = useTranslations("time.reports");
  const common = useTranslations("common");
  const locale = useLocale();
  const [page, setPage] = useState(0);
  const [add, setAdd] = useState(false);
  const query = useTimeWorkSlices(scope.input, page, limit);
  const visible = (query.data ?? []).filter((row) => !scope.include || scope.include(row));
  const days = new Map<string, Map<string, WorkSlice[]>>();
  for (const row of visible) {
    const sessions = days.get(row.day) ?? new Map<string, WorkSlice[]>();
    const intervals = sessions.get(row.session_id) ?? [];
    intervals.push(row);
    sessions.set(row.session_id, intervals);
    days.set(row.day, sessions);
  }
  return (
    <section className="grid min-w-0 gap-3" aria-label={t("records")}>
      {date && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">
            <TaskDate date={date} />
          </h3>
          {data.me.role !== "guest" && (
            <Button onClick={() => setAdd(true)} size="sm">
              <Plus aria-hidden />
              {t("addTime")}
            </Button>
          )}
        </div>
      )}
      {query.isPending && <p role="status">{common("loading")}</p>}
      {query.isError && (
        <div className="flex flex-wrap justify-between gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {common("retry")}
          </Button>
        </div>
      )}
      {query.data && !visible.length && (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">{t("emptyRecords")}</p>
      )}
      {[...days].map(([day, sessions]) => (
        <section key={day} className="grid min-w-0 gap-1.5">
          {!date && (
            <h3 className="text-sm font-semibold">
              <TaskDate date={day} />
            </h3>
          )}
          {[...sessions].map(([session, intervals]) => {
            const first = intervals[0];
            const seconds = intervals.reduce((total, row) => total + row.duration_seconds, 0);
            return (
              <details key={session} className="min-w-0 rounded-lg border bg-card p-2.5 text-sm">
                <summary className="cursor-pointer break-words">
                  <span className="me-2 font-medium">
                    {first.task_title_snapshot ?? first.title ?? t("none.task")}
                  </span>
                  <WorkDuration seconds={seconds} />
                </summary>
                <ul className="mt-2 grid gap-2 border-t pt-2">
                  {intervals.map((row) => {
                    const local = new Intl.DateTimeFormat(locale, {
                      timeZone: row.tz,
                      hour: "numeric",
                      minute: "2-digit",
                    });
                    return (
                      <li
                        key={`${row.interval_id}:${row.day}`}
                        className="flex min-w-0 items-center justify-between gap-2"
                      >
                        <div className="grid min-w-0 gap-0.5">
                          <p className="break-words font-medium">
                            {local.format(new Date(row.start_at))}–
                            {local.format(new Date(row.end_at))} ·{" "}
                            <WorkDuration seconds={row.duration_seconds} />
                          </p>
                          <p className="break-words text-xs text-muted-foreground">
                            {[
                              t(`sources.${row.source as WorkSource}`),
                              row.team_name_snapshot,
                              row.project_name_snapshot,
                              row.is_running ? t("running") : "",
                              row.needs_review ? t("needsReview") : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {row.note && (
                            <p className="whitespace-pre-wrap break-words text-sm">{row.note}</p>
                          )}
                        </div>
                        {row.member_id === data.me.id && (
                          <TrackingRecordActions
                            data={data}
                            intervalId={row.interval_id}
                            intervalRevision={row.revision}
                            running={row.is_running}
                            needsReview={row.needs_review}
                          />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            );
          })}
        </section>
      ))}
      {(page > 0 || query.data?.length === limit) && (
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label={t("previousRecords")}
            disabled={!page || query.isFetching}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <p className="text-sm text-muted-foreground">{t("page", { number: page + 1 })}</p>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("nextRecords")}
            disabled={query.data?.length !== limit || query.isFetching}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
      )}
      {add && (
        <TrackingEntryDialog
          data={data}
          target={{ kind: "create", date }}
          onClose={() => setAdd(false)}
        />
      )}
    </section>
  );
}
