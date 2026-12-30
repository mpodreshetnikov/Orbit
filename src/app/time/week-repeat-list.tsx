"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { MoreHorizontal, Plus, Repeat2 } from "lucide-react";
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
import {
  useTimeRecurrenceMutation,
  useTimeRecurrenceNearest,
  useTimeRecurrenceSeries,
  type TimeRecurrenceSeries,
} from "@/hooks/use-time-recurrences";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskDate } from "./task-date";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";
import { repeatWeekdayLabel } from "./week-repeat-model";

function RuleText({ series }: { series: TimeRecurrenceSeries }) {
  const t = useTranslations("time.repeat");
  const locale = useLocale();
  const frequency =
    series.preset === "custom"
      ? t(`intervals.${series.frequency}`, { count: series.interval })
      : t(`presets.${series.preset}`);
  const weekdays =
    series.preset !== "weekdays"
      ? series.weekdays.map((day) => repeatWeekdayLabel(day, locale)).join(", ")
      : "";
  const ordinal =
    series.monthly_pattern === "weekday_ordinal" && series.month_ordinal
      ? t(`ordinals.n${series.month_ordinal}`)
      : "";
  return (
    <p className="break-words text-xs text-muted-foreground">
      {[frequency, [ordinal, weekdays].filter(Boolean).join(" "), series.start_time?.slice(0, 5)]
        .filter(Boolean)
        .join(" · ")}
      {series.end_kind === "on" && series.end_date && (
        <>
          {" "}
          · {t("until")} <TaskDate date={series.end_date} />
        </>
      )}
      {series.end_kind === "after" && <> · {t("countLimit", { count: series.end_count ?? 0 })}</>}
    </p>
  );
}

export function WeekRepeatList({
  data,
  today,
  onClose,
}: {
  data: TimeWorkspace;
  today: string;
  onClose: () => void;
}) {
  const t = useTranslations("time.repeat");
  const common = useTranslations("common");
  const workspaceId = data.workspace.id;
  const list = useTimeRecurrenceSeries(workspaceId, data.me.id);
  const nearest = useTimeRecurrenceNearest(workspaceId, data.me.id, today);
  const mutation = useTimeRecurrenceMutation(workspaceId);
  const [trash, setTrash] = useState(false);
  const [edit, setEdit] = useState<RepeatTarget>();
  const [error, setError] = useState(false);
  const series = list.data?.filter((item) => Boolean(item.deleted_at) === trash) ?? [];
  if (edit)
    return <WeekRepeatEditor data={data} target={edit} onClose={() => setEdit(undefined)} />;

  function act(item: TimeRecurrenceSeries, type: "resume" | "restore") {
    setError(false);
    mutation.mutate(
      { type: "apply", series: item, change: { type } },
      { onError: () => setError(true) },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("heading")}</DialogTitle>
          <DialogDescription>{t("listHint")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap justify-between gap-2">
          <Button
            variant={trash ? "secondary" : "outline"}
            aria-pressed={trash}
            onClick={() => setTrash(!trash)}
          >
            {t("deleted")}
          </Button>
          {!trash && (
            <Button onClick={() => setEdit({ date: today })}>
              <Plus aria-hidden />
              {t("create")}
            </Button>
          )}
        </div>
        {(list.isPending || nearest.isPending) && <p role="status">{common("loading")}</p>}
        {(list.isError || nearest.isError || error) && (
          <div className="flex flex-wrap justify-between gap-2">
            <p role="alert" className="text-sm text-destructive">
              {t(error ? "saveError" : "loadError")}
            </p>
            {!error && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void Promise.all([list.refetch(), nearest.refetch()])}
              >
                {common("retry")}
              </Button>
            )}
          </div>
        )}
        {list.data &&
          (series.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t(trash ? "emptyTrash" : "empty")}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {series.map((item) => {
                const next = nearest.data?.[item.id];
                const cutover = next?.occurrenceDate;
                const date =
                  cutover && cutover >= today
                    ? cutover
                    : item.anchor_date > today
                      ? item.anchor_date
                      : today;
                return (
                  <li
                    key={item.id}
                    className="flex min-w-0 items-center gap-2 p-2.5 sm:gap-3 sm:p-3"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                      <Repeat2 aria-hidden className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-semibold">{item.title}</p>
                      <RuleText series={item} />
                      <p className="text-xs text-muted-foreground">
                        {item.deleted_at ? (
                          t("trashed")
                        ) : !item.enabled ? (
                          t("paused")
                        ) : next ? (
                          <>
                            {t("next")} <TaskDate date={next.date} />
                          </>
                        ) : (
                          t("noNext")
                        )}
                        {item.time_zone !== (data.settings.time_zone ?? data.workspace.time_zone) &&
                          ` · ${t("zoneWarning", { zone: item.time_zone })}`}
                      </p>
                    </div>
                    {item.deleted_at ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={mutation.isPending}
                        onClick={() => act(item, "restore")}
                      >
                        {t("restore")}
                      </Button>
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={mutation.isPending}
                            aria-label={t("actions", { title: item.title })}
                          >
                            <MoreHorizontal aria-hidden />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {cutover && cutover >= today && (
                            <>
                              <DropdownMenuItem
                                onSelect={() => setEdit({ date: cutover, seriesId: item.id })}
                              >
                                {t("editFuture")}
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() =>
                                  setEdit({ date: cutover, seriesId: item.id, action: "end" })
                                }
                              >
                                {t("end")}
                              </DropdownMenuItem>
                            </>
                          )}
                          {item.enabled ? (
                            <DropdownMenuItem
                              onSelect={() => setEdit({ date, seriesId: item.id, action: "pause" })}
                            >
                              {t("pause")}
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onSelect={() => act(item, "resume")}>
                              {t("resume")}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setEdit({ date, seriesId: item.id, action: "trash" })}
                          >
                            {t("trash")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </li>
                );
              })}
            </ul>
          ))}
      </DialogContent>
    </Dialog>
  );
}
