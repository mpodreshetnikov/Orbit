"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  TimeExportLimit,
  useTimeAuditExport,
  useTimeExportSlices,
  type ReportInput,
  type WorkReport,
  type WorkSlice,
} from "@/hooks/use-time-reports";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskDate } from "./task-date";
import {
  csvHeader,
  downloadReportCsv,
  workRecordRows,
  workSummaryRows,
  workTotalRow,
} from "./time-report-export";
import type { ReportOptions, ReportPeriod } from "./time-report-model";
import { WorkDuration } from "./time-report-records";
import { ReportChart, ReportSummary, ReportTable } from "./time-report-views";

type ExportMode = "records" | "summary" | "pdf";
type ExportProps = {
  data: TimeWorkspace;
  input: ReportInput;
  period: ReportPeriod;
  options: ReportOptions;
  report: WorkReport;
  zone: string;
  filterLabels: string[];
};

const printReportStyles = `@media print {
  @page { size: A4; margin: 12mm; }
  body:has(> .time-report-print) > :not(.time-report-print) { display:none !important; }
  body > .time-report-print { display:block !important; color:#141414; background:#fff;
    --foreground:0 0% 8%; --muted-foreground:0 0% 26%; --muted:0 0% 94%; --card:0 0% 100%; --border:0 0% 82%;
    color-scheme:light; print-color-adjust:exact; -webkit-print-color-adjust:exact; }
  .time-report-print [data-report-bars] { display:grid; grid-template-columns:repeat(12,minmax(0,1fr)); }
  .time-report-print [data-report-bars] > span { min-width:0; }
  .time-report-print h2, .time-report-print h3 { break-after:avoid; }
  .time-report-print table { width:100%; table-layout:fixed; }
  .time-report-print tr { break-inside:avoid; }
  .time-report-print th, .time-report-print td { overflow-wrap:anywhere; }
}`;

export function TimeReportExport(props: ExportProps) {
  const t = useTranslations("time.reports.export");
  const { data, input, period, report } = props;
  const exporter = useTimeExportSlices(input.workspaceId);
  const audit = useTimeAuditExport(input.workspaceId);
  const [print, setPrint] = useState<{ props: ExportProps; rows: WorkSlice[] }>();
  const [error, setError] = useState<"failed" | "limit">();
  const [busy, setBusy] = useState(false);
  const members = Object.fromEntries(
    data.members.map((member) => [member.id, member.display_name]),
  );

  useEffect(() => {
    if (!print) return;
    function done() {
      setPrint(undefined);
    }
    window.addEventListener("afterprint", done, { once: true });
    const frame = window.requestAnimationFrame(() => window.print());
    return () => {
      window.removeEventListener("afterprint", done);
      window.cancelAnimationFrame(frame);
    };
  }, [print]);

  async function start(mode: ExportMode) {
    // Stryker disable next-line ConditionalExpression: selecting an item closes the menu and its only trigger is disabled while busy.
    if (busy) return;
    setError(undefined);
    setBusy(true);
    try {
      const rows = await exporter.mutateAsync(input);
      if (mode === "pdf") {
        await audit.mutateAsync({ input, format: "pdf", rowCount: rows.length });
        setPrint({ props, rows });
        return;
      }
      const records =
        mode === "summary" ? workSummaryRows(rows, members) : workRecordRows(rows, members);
      await audit.mutateAsync({ input, format: "csv", rowCount: records.length });
      downloadReportCsv(`orbit-time-${mode}-${period.from}-${period.to}.csv`, [
        csvHeader,
        ...records,
        workTotalRow(t("unionTotal"), report.total_seconds),
      ]);
    } catch (failure) {
      setError(failure instanceof TimeExportLimit ? "limit" : "failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" disabled={busy}>
            <Download aria-hidden />
            {t(busy ? "preparing" : "heading")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void start("records")}>{t("records")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void start("summary")}>{t("summary")}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void start("pdf")}>{t("pdf")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <p role="alert" className="w-full text-sm text-destructive">
          {t(error)}
        </p>
      )}
      {print && createPortal(<PrintReport {...print.props} rows={print.rows} />, document.body)}
    </>
  );
}

function PrintReport({
  data,
  period,
  options,
  report,
  zone,
  filterLabels,
  rows,
}: ExportProps & { rows: WorkSlice[] }) {
  const t = useTranslations("time.reports");
  const locale = useLocale();
  const dateLabels = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const clocks = new Map<string, Intl.DateTimeFormat>();
  function clockLabel(row: WorkSlice) {
    const clock =
      clocks.get(row.tz) ??
      new Intl.DateTimeFormat(locale, { timeZone: row.tz, hour: "numeric", minute: "2-digit" });
    clocks.set(row.tz, clock);
    return `${clock.format(new Date(row.start_at))}–${clock.format(new Date(row.end_at))}`;
  }
  const members = Object.fromEntries(
    data.members.map((member) => [member.id, member.display_name]),
  );
  const scope =
    options.scope === "me"
      ? data.me.display_name
      : options.scope === "team"
        ? data.teams.find((team) => team.id === options.team)?.name
        : t("scopes.workspace");
  const title = [scope, options.member && members[options.member], zone]
    .filter(Boolean)
    .join(" · ");
  return (
    <article className="time-report-print hidden space-y-4">
      <style>{printReportStyles}</style>
      <header>
        <h2 className="text-xl font-semibold">{t("heading")}</h2>
        <p>
          <TaskDate date={period.from} /> – <TaskDate date={period.to} />
        </p>
        <p>{title}</p>
        {filterLabels.length > 0 && <p>{filterLabels.join(" · ")}</p>}
      </header>
      <ReportSummary report={report} />
      <ReportChart period={period} report={report} />
      <ReportTable report={report} options={options} />
      <section>
        <h3 className="font-semibold">{t("records")}</h3>
        {rows.length ? (
          <table className="mt-2 border-collapse text-sm">
            <thead>
              <tr className="border-b">
                <th scope="col" className="p-1 text-start">
                  {t("day")}
                </th>
                <th scope="col" className="p-1 text-start">
                  {t("groups.task")}
                </th>
                <th scope="col" className="p-1 text-start">
                  {t("groups.member")}
                </th>
                <th scope="col" className="p-1 text-end">
                  {t("total")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.interval_id}:${row.day}`} className="border-b">
                  <td className="p-1">
                    <time dateTime={row.day}>
                      {dateLabels.format(new Date(`${row.day}T00:00:00Z`))}
                    </time>
                    <p className="text-xs tabular-nums">{clockLabel(row)}</p>
                  </td>
                  <td className="p-1">
                    {row.task_title_snapshot ?? row.title ?? t("none.task")}
                    <p className="text-xs">
                      {[row.project_name_snapshot, row.note].filter(Boolean).join(" · ")}
                    </p>
                  </td>
                  <td className="p-1">{members[row.member_id] ?? ""}</td>
                  <td className="p-1 text-end">
                    <WorkDuration seconds={row.duration_seconds} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>{t("emptyRecords")}</p>
        )}
      </section>
    </article>
  );
}
