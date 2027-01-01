"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { BarChart3, ChevronLeft, ChevronRight, Clock3, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import { useTimeWorkReport } from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDay } from "./task-views";
import { TaskDate } from "./task-date";
import { TimeReportFilters } from "./time-report-filters";
import {
  reportBounds,
  reportPeriod,
  reportSearch,
  readReportOptions,
  readReportPeriod,
  validReportPeriod,
  type ReportPreset,
} from "./time-report-model";
import { TimeRecordDrawer, TimeReportRecords, type RecordScope } from "./time-report-records";
import { shiftPlanDate } from "./week-plan-model";
import { drilldown, reportQuery } from "./time-report-scope";
import { ReportChart, ReportSummary, ReportTable } from "./time-report-views";
import { TimeReportExport } from "./time-report-export-controls";

function loadOptions(storageKey: string) {
  if (typeof window === "undefined") return "";
  if (new URLSearchParams(window.location.search).get("section") === "reports")
    return window.location.search;
  try {
    return window.localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

export function TimeReports({ data }: { data: TimeWorkspace }) {
  const t = useTranslations("time.reports");
  const common = useTranslations("common");
  const zone = data.settings.time_zone ?? data.workspace.time_zone;
  const today = localDay(new Date(), zone);
  const storageKey = `time:report:${data.workspace.id}:${data.me.id}`;
  const [initial] = useState(() => loadOptions(storageKey));
  const [preset, setPreset] = useState<ReportPreset>(
    readReportPeriod(initial) ? "custom" : "this_week",
  );
  const [period, setPeriod] = useState(
    () => readReportPeriod(initial) ?? reportPeriod("this_week", today),
  );
  const [options, setOptions] = useState(() => readReportOptions(new URLSearchParams(initial)));
  const [history, setHistory] = useState(false);
  const [day, setDay] = useState(today);
  const [selection, setSelection] = useState<RecordScope>();
  const [share, setShare] = useState<"copied" | "visible">();
  const catalog = useTimeCatalog(data.workspace.id);
  const actualPeriod = history ? reportPeriod("this_week", day) : period;
  const visibleOptions = {
    ...options,
    direction: catalog.data?.directions.some(({ id }) => id === options.direction)
      ? options.direction
      : "",
    excluded: options.excluded.filter((id) =>
      catalog.data?.projects.some((project) => project.id === id),
    ),
  };
  const tracking = data.settings.show_time_tracking;
  const request =
    catalog.data && tracking
      ? { catalog: catalog.data, input: reportQuery(data, actualPeriod, zone, visibleOptions) }
      : undefined;
  const input = request?.input;
  const query = useTimeWorkReport(input);
  const stateSearch = reportSearch(period, options);
  useEffect(() => {
    if (!validReportPeriod(period)) return;
    try {
      window.localStorage.setItem(storageKey, stateSearch);
    } catch {
      /* The share link still carries the report state. */
    }
  }, [period, stateSearch, storageKey]);

  function selectView(newHistory: boolean) {
    setHistory(newHistory);
    if (newHistory && (options.group === "team" || options.group === "member"))
      setOptions({ ...options, group: "task" });
  }

  async function copyReport() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/time?${stateSearch}`);
      setShare("copied");
    } catch {
      setShare("visible");
    }
  }

  if (!tracking)
    return <p className="rounded-xl border p-4 text-sm text-muted-foreground">{t("disabled")}</p>;
  return (
    <section className="min-w-0 space-y-3" aria-label={t("heading")}>
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{t(history ? "history" : "heading")}</h2>
          <p className="text-sm text-muted-foreground">
            {validReportPeriod(actualPeriod) && (
              <>
                <TaskDate date={actualPeriod.from} /> – <TaskDate date={actualPeriod.to} />
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-muted p-0.5" role="group" aria-label={t("heading")}>
            <Button
              size="sm"
              variant={history ? "ghost" : "secondary"}
              aria-pressed={!history}
              onClick={() => selectView(false)}
            >
              <BarChart3 aria-hidden />
              {t("heading")}
            </Button>
            <Button
              size="sm"
              variant={history ? "secondary" : "ghost"}
              aria-pressed={history}
              onClick={() => selectView(true)}
            >
              <Clock3 aria-hidden />
              {t("history")}
            </Button>
          </div>
          {!history && data.me.role !== "guest" && request?.input && query.data && (
            <TimeReportExport
              data={data}
              input={request.input}
              period={period}
              options={options}
              report={query.data}
              zone={zone}
              filterLabels={[
                visibleOptions.source && t(`sources.${visibleOptions.source}`),
                visibleOptions.unplanned && t("unplannedOnly"),
                visibleOptions.review && t("reviewOnly"),
                !visibleOptions.noProject && t("export.withoutNoProject"),
                request.catalog.directions.find(
                  (direction) => direction.id === visibleOptions.direction,
                )?.name,
                ...request.catalog.projects
                  .filter((project) => visibleOptions.excluded.includes(project.id))
                  .map((project) => t("export.excluded", { title: project.name })),
              ].filter((label): label is string => Boolean(label))}
            />
          )}
          {!history && (
            <Button
              size="icon"
              variant="outline"
              aria-label={t("share")}
              disabled={!input}
              onClick={() => void copyReport()}
            >
              <Link2 aria-hidden />
            </Button>
          )}
        </div>
      </header>
      {share === "copied" && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("copied")}
        </p>
      )}
      {share === "visible" && (
        <Input
          readOnly
          value={`${window.location.origin}/time?${stateSearch}`}
          aria-label={t("share")}
          onFocus={(event) => event.target.select()}
        />
      )}
      {history && (
        <div className="flex flex-wrap items-end gap-2">
          <Button
            size="icon"
            variant="outline"
            aria-label={t("previousWeek")}
            onClick={() => setDay(shiftPlanDate(day, -7))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            {t("day")}
            <Input
              type="date"
              value={day}
              onChange={(event) => {
                if (event.target.value) setDay(event.target.value);
              }}
            />
          </label>
          <Button
            size="icon"
            variant="outline"
            aria-label={t("nextWeek")}
            onClick={() => setDay(shiftPlanDate(day, 7))}
          >
            <ChevronRight aria-hidden />
          </Button>
          <Button variant="ghost" onClick={() => setDay(today)}>
            {t("today")}
          </Button>
        </div>
      )}
      <TimeReportFilters
        data={data}
        catalog={catalog.data}
        history={history}
        period={period}
        preset={preset}
        options={options}
        onOptions={setOptions}
        onPeriod={setPeriod}
        onPreset={(value) => {
          setPreset(value);
          if (value !== "custom") setPeriod(reportPeriod(value, today));
        }}
      />
      {catalog.data && validReportPeriod(actualPeriod) && !input && (
        <p role="alert" className="text-sm text-destructive">
          {t("invalidScope")}
        </p>
      )}
      {!validReportPeriod(actualPeriod) && (
        <p role="alert" className="text-sm text-destructive">
          {t("invalidPeriod")}
        </p>
      )}
      {(catalog.isError || query.isError) && (
        <div className="flex flex-wrap justify-between gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (catalog.isError) void catalog.refetch();
              if (query.isError) void query.refetch();
            }}
          >
            {common("retry")}
          </Button>
        </div>
      )}
      {(catalog.isPending || (input && query.isPending)) && (
        <p role="status">{common("loading")}</p>
      )}
      {input && query.data && (
        <>
          <ReportSummary report={query.data} />
          <ReportChart
            period={actualPeriod}
            report={query.data}
            active={history ? day : undefined}
            onOpen={(bucket) => {
              if (history) setDay(bucket.from);
              else setSelection({ input: { ...input, ...reportBounds(bucket, zone) } });
            }}
          />
          <ReportTable
            report={query.data}
            options={options}
            onOpen={(row, label) => setSelection(drilldown(input, row, label))}
          />
          {history && (
            <TimeReportRecords
              key={`${day}:${stateSearch}`}
              data={data}
              date={day}
              scope={{ input: { ...input, ...reportBounds({ from: day, to: day }, zone) } }}
            />
          )}
        </>
      )}
      {selection && (
        <TimeRecordDrawer data={data} scope={selection} onClose={() => setSelection(undefined)} />
      )}
    </section>
  );
}
