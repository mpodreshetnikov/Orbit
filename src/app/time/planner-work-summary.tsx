"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { TimePlan } from "@/hooks/use-time-plans";
import { useTimeWorkEntries } from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDayStartUtc } from "@/lib/mcp/local-day";
import { trackingHoursMinutes, trackingUnionSeconds } from "./tracking-model";
import { useTrackingTimer } from "./tracking-timer";
import { usePlanDuration } from "./week-plan-day";
import { planTotals, shiftPlanDate } from "./week-plan-model";

type Period = { from: string; to: string };

function WorkSpent({
  data,
  period,
  plans,
}: {
  data: TimeWorkspace;
  period: Period;
  plans: TimePlan[];
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const timer = useTrackingTimer();
  const [clock, setClock] = useState(Date.now);
  const end = shiftPlanDate(period.to, 1);
  const query = useTimeWorkEntries(data.workspace.id, {
    memberId: data.me.id,
    from: `${shiftPlanDate(period.from, -1)}T00:00:00Z`,
    to: `${shiftPlanDate(end, 1)}T00:00:00Z`,
  });
  const ids = new Set(
    plans.filter((plan) => !plan.canceled_at && !plan.deleted_at).map(({ id }) => id),
  );
  const relevant =
    query.data?.filter((entry) => entry.session.plan_id && ids.has(entry.session.plan_id)) ?? [];
  const running = relevant.some((entry) => !entry.end_at);
  useEffect(() => {
    if (!running) return;
    const timerId = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timerId);
  }, [running]);
  const now = (running ? clock : Date.now()) + (timer?.query.data?.clockOffset ?? 0);
  const bounds = new Map<string, { from: number; to: number }>();
  const ranges = relevant.flatMap((entry) => {
    const range = bounds.get(entry.tz) ?? {
      from: Date.parse(localDayStartUtc(period.from, entry.tz)),
      to: Date.parse(localDayStartUtc(end, entry.tz)),
    };
    bounds.set(entry.tz, range);
    const from = Math.max(Date.parse(entry.start_at), range.from);
    const to = Math.min(entry.end_at ? Date.parse(entry.end_at) : now, range.to);
    return to > from
      ? [{ start_at: new Date(from).toISOString(), end_at: new Date(to).toISOString() }]
      : [];
  });
  const seconds = trackingUnionSeconds(ranges, now);
  return (
    <span>
      {t("timeSpent")} ·{" "}
      {query.isError
        ? t("timeSpentUnavailable")
        : query.isPending
          ? common("loading")
          : trackingHoursMinutes(seconds)}
    </span>
  );
}

function SourceTotal({ label, plans }: { label: string; plans: TimePlan[] }) {
  const totals = planTotals(plans);
  const duration = usePlanDuration(totals.minutes);
  return (
    <span>
      {label} · {totals.done}/{totals.total} · {duration}
    </span>
  );
}

export function PlannerWorkSummary({
  data,
  period,
  plans,
  totals,
  own,
}: {
  data: TimeWorkspace;
  period: Period;
  plans: TimePlan[];
  totals: ReturnType<typeof planTotals>;
  own: boolean;
}) {
  const t = useTranslations("time.planner");
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border bg-muted/25 px-3 py-2 text-sm text-muted-foreground">
      <span>{t("unestimated", { count: totals.unestimated })}</span>
      <SourceTotal label={t("internal")} plans={plans.filter((plan) => plan.source === "native")} />
      <SourceTotal
        label={t("calendar")}
        plans={plans.filter((plan) => plan.source === "calendar")}
      />
      {own && data.settings.show_time_tracking && (
        <WorkSpent data={data} period={period} plans={plans} />
      )}
    </div>
  );
}
