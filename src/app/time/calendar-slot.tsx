"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarDays, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  useTimeCalendarMutation,
  useTimeCalendarSettings,
  type CalendarAction,
} from "@/hooks/use-time-calendar";
import type { TimePlan } from "@/hooks/use-time-plans";

export function useCalendarSlotLabel(plan: TimePlan) {
  const t = useTranslations("time.googleCalendar");
  if (!plan.calendar && plan.source !== "calendar") return undefined;
  const state = plan.calendar?.state;
  return [t("title"), state ? t(`linkState.${state}`) : undefined].filter(Boolean).join(" · ");
}

export function CalendarSlotBadge({ plan, hideIcon }: { plan: TimePlan; hideIcon?: boolean }) {
  const label = useCalendarSlotLabel(plan);
  if (!label) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1 text-xs text-teal-800 dark:text-teal-300">
      {!hideIcon && <CalendarDays className="size-3 shrink-0" aria-hidden />}
      {label}
    </span>
  );
}

export function CalendarSlotWarning({ plan }: { plan: TimePlan }) {
  const state = plan.calendar?.state;
  if (state !== "conflict" && state !== "error" && state !== "remote_deleted") return null;
  return (
    <TriangleAlert className="size-3 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
  );
}

export function CalendarSlotControls({
  plan,
  providerEnabled,
  onReview,
}: {
  plan: TimePlan;
  providerEnabled: boolean;
  onReview?: () => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const common = useTranslations("common");
  const settings = useTimeCalendarSettings(plan.workspace_id, providerEnabled);
  const mutation = useTimeCalendarMutation(plan.workspace_id);
  const [selected, setSelected] = useState("");
  const [confirm, setConfirm] = useState<{ action: "detach" | "delete"; linkId: string }>();
  const link = plan.calendar;
  const roster = settings.data;
  const linkedCalendar = roster?.calendars.find(({ id }) => id === link?.calendar_id);
  const allowed = roster
    ? roster.calendars.filter(
        (calendar) =>
          calendar.state === "active" &&
          calendar.read_enabled &&
          ["owner", "writer"].includes(calendar.access_role) &&
          roster.accounts.some(
            (account) =>
              account.id === calendar.account_id &&
              account.access_mode === "read_write" &&
              ["active", "delayed", "error", "paused"].includes(account.status),
          ),
      )
    : [];
  const choice =
    allowed.find(({ id }) => id === selected) ??
    allowed.find((calendar) => calendar.is_destination) ??
    allowed[0];
  const canExport =
    providerEnabled &&
    !link &&
    plan.source === "native" &&
    plan.time_mode !== "date_only" &&
    !plan.deleted_at &&
    !plan.canceled_at &&
    choice;
  const canDeleteGoogle =
    link?.can_write && link.state !== "remote_deleted" && plan.source === "native";
  const activeConfirm =
    confirm &&
    confirm.linkId === link?.link_id &&
    providerEnabled &&
    (confirm.action === "detach" || canDeleteGoogle)
      ? confirm.action
      : undefined;
  if (confirm && !activeConfirm) setConfirm(undefined);
  if (!link && !canExport && plan.source !== "calendar") return null;

  function run(action: CalendarAction) {
    mutation.mutate(action, { onSuccess: () => setConfirm(undefined) });
  }
  return (
    <fieldset
      disabled={mutation.isPending}
      className="grid min-w-0 gap-2 rounded-lg border bg-muted/30 p-3"
    >
      <legend className="px-1 text-sm font-medium">{t("title")}</legend>
      {link ? (
        <>
          <CalendarSlotBadge plan={plan} />
          {linkedCalendar && <p className="break-words text-sm">{linkedCalendar.summary}</p>}
          {providerEnabled && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {link.state === "conflict" && onReview && (
                <Button type="button" variant="outline" className="min-h-11" onClick={onReview}>
                  {t("reviewConflict")}
                </Button>
              )}
              {link.state === "remote_deleted" && link.can_write && plan.source === "native" && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => run({ type: "recreate", id: link.link_id })}
                >
                  {t("recreate")}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={() => setConfirm({ action: "detach", linkId: link.link_id })}
              >
                {t("detach")}
              </Button>
              {canDeleteGoogle && (
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => setConfirm({ action: "delete", linkId: link.link_id })}
                >
                  {t("deleteGoogle")}
                </Button>
              )}
            </div>
          )}
          {activeConfirm && (
            <div className="grid gap-2 rounded-lg border border-amber-500/60 p-2.5">
              <p role="status" className="text-sm">
                {t(activeConfirm === "detach" ? "confirmDetach" : "confirmDeleteGoogle")}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11"
                  onClick={() => setConfirm(undefined)}
                >
                  {common("cancel")}
                </Button>
                <Button
                  type="button"
                  variant={activeConfirm === "delete" ? "destructive" : "secondary"}
                  className="min-h-11"
                  onClick={() => run({ type: activeConfirm, id: link.link_id })}
                >
                  {t(activeConfirm === "detach" ? "detach" : "deleteGoogle")}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : canExport ? (
        <>
          <p className="text-sm text-muted-foreground">{t("onlyOrbit")}</p>
          <label className="grid min-w-0 gap-1 text-sm font-medium">
            {t("exportCalendar")}
            <select
              className="min-h-11 w-full rounded-md border bg-background px-2"
              value={choice.id}
              onChange={(event) => setSelected(event.target.value)}
            >
              {allowed.map((calendar) => (
                <option value={calendar.id} key={calendar.id}>
                  {calendar.summary}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 justify-self-start"
            onClick={() => run({ type: "export", id: plan.id, calendarId: choice.id })}
          >
            {t("exportSlot")}
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t("onlyOrbit")}</p>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("saveError")}
        </p>
      )}
    </fieldset>
  );
}
