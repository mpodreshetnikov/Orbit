"use client";

import React from "react";
import { useLocale, useTranslations } from "next-intl";
import type { WorkReport, WorkReportRow } from "@/hooks/use-time-reports";
import {
  reportBuckets,
  reportSources,
  type ReportOptions,
  type ReportPeriod,
} from "./time-report-model";
import { WorkDuration } from "./time-report-records";

export function ReportSummary({ report }: { report: WorkReport }) {
  const t = useTranslations("time.reports");
  return (
    <div className="rounded-xl border bg-card p-3 sm:p-4">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">{t("total")}</dt>
          <dd className="text-xl font-semibold">
            <WorkDuration seconds={report.total_seconds} />
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("activeDays")}</dt>
          <dd className="text-xl font-semibold tabular-nums">{report.active_days}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("tasksWithTime")}</dt>
          <dd className="text-xl font-semibold tabular-nums">{report.task_count}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("average")}</dt>
          <dd className="text-xl font-semibold">
            <WorkDuration
              seconds={
                report.active_days ? Math.round(report.total_seconds / report.active_days) : 0
              }
            />
          </dd>
        </div>
      </dl>
      <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {reportSources.map((source) => (
          <span key={source}>
            {t(`sources.${source}`)} · <WorkDuration seconds={report.source_seconds[source]} />
          </span>
        ))}
        {report.has_running && (
          <span className="font-semibold text-teal-700 dark:text-teal-300">{t("running")}</span>
        )}
      </p>
      {report.overlap_seconds > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          {t("overlap")} <WorkDuration seconds={report.overlap_seconds} />
        </p>
      )}
      {report.sum_by_task_seconds !== report.total_seconds && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("sumTasks")} <WorkDuration seconds={report.sum_by_task_seconds} />
        </p>
      )}
    </div>
  );
}

export function ReportChart({
  period,
  report,
  active,
  onOpen,
}: {
  period: ReportPeriod;
  report: WorkReport;
  active?: string;
  onOpen?: (period: ReportPeriod) => void;
}) {
  const t = useTranslations("time.reports");
  const locale = useLocale();
  const buckets = reportBuckets(period, report.days);
  const maximum = Math.max(1, ...buckets.map(({ seconds }) => seconds));
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  return (
    <section className="min-w-0 rounded-xl border bg-card p-3" aria-label={t("chart")}>
      <h3 className="mb-2 text-sm font-semibold">{t("chart")}</h3>
      <div role="region" tabIndex={0} aria-label={t("chart")} className="overflow-x-auto">
        <div data-report-bars className="flex items-end gap-1.5">
          {buckets.map((bucket) => {
            const caption = formatter.format(new Date(`${bucket.from}T00:00:00Z`));
            const label = `${caption} · ${t("seconds", { count: bucket.seconds })}`;
            const contents = (
              <>
                <span className="relative grid h-20 w-4 items-end rounded-t bg-muted sm:w-5">
                  <span
                    className="rounded-t bg-teal-700 dark:bg-teal-400"
                    style={{ height: `${(bucket.seconds / maximum) * 100}%` }}
                  />
                </span>
                <span className="text-[10px]">{caption}</span>
              </>
            );
            return onOpen ? (
              <button
                type="button"
                className="grid min-w-12 flex-1 justify-items-center gap-1 rounded px-1 pb-1 hover:bg-muted/50 aria-[current=date]:bg-muted"
                key={bucket.from}
                title={label}
                aria-label={label}
                aria-current={active === bucket.from ? "date" : undefined}
                onClick={() => onOpen(bucket)}
              >
                {contents}
              </button>
            ) : (
              <span
                className="grid min-w-12 flex-1 justify-items-center gap-1 px-1"
                key={bucket.from}
                title={label}
              >
                {contents}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function ReportTable({
  report,
  options,
  onOpen,
}: {
  report: WorkReport;
  options: ReportOptions;
  onOpen?: (row: WorkReportRow, label: string) => void;
}) {
  const t = useTranslations("time.reports");
  const locale = useLocale();
  const name = (row: WorkReportRow) => row.title || t(`none.${options.group}`);
  const rows = [...report.rows].sort((a, b) => {
    const order =
      options.sort === "name"
        ? 0
        : options.sort === "asc"
          ? a.seconds - b.seconds
          : b.seconds - a.seconds;
    return (
      order ||
      name(a).localeCompare(name(b), locale) ||
      (a.group_id ?? "").localeCompare(b.group_id ?? "")
    );
  });
  if (!rows.length)
    return <p className="rounded-xl border p-4 text-sm text-muted-foreground">{t("empty")}</p>;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-start text-sm">
        <thead>
          <tr className="border-b bg-muted/40 text-muted-foreground">
            <th scope="col" className="p-2 text-start">
              {t(`groups.${options.group}`)}
            </th>
            <th scope="col" className="p-2 text-end">
              {t("total")}
            </th>
            <th scope="col" className="p-2 text-end">
              {t("shareOfTotal")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.group_id ?? ""}:${row.title ?? ""}`}
              className="border-b last:border-b-0"
            >
              <th scope="row" className="min-w-0 p-2 text-start font-medium">
                {onOpen ? (
                  <button
                    type="button"
                    className="break-words text-left underline-offset-2 hover:underline"
                    onClick={() => onOpen(row, name(row))}
                  >
                    {name(row)}
                  </button>
                ) : (
                  name(row)
                )}
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {reportSources
                    .filter((source) => row.source_seconds[source] > 0)
                    .map((source) => (
                      <span key={source} className="me-2">
                        {t(`sources.${source}`)} ·{" "}
                        <WorkDuration seconds={row.source_seconds[source]} />
                      </span>
                    ))}
                </span>
              </th>
              <td className="p-2 text-end align-top">
                <WorkDuration seconds={row.seconds} />
              </td>
              <td className="p-2 text-end align-top tabular-nums">
                {report.total_seconds ? Math.round((row.seconds / report.total_seconds) * 100) : 0}%
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
