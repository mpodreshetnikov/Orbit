"use client";

import React, { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  CalendarAccount,
  CalendarAction,
  CalendarAttention,
  CalendarGroup,
  GoogleCalendar,
} from "@/hooks/use-time-calendar";

function ConflictFields({
  entry,
  canWrite,
  run,
}: {
  entry: CalendarAttention;
  canWrite: boolean;
  run: (action: CalendarAction) => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const format = useFormatter();
  const conflict = entry.conflict;
  if (!conflict) return null;
  const remote = conflict.remote;

  function googleValue(group: CalendarGroup) {
    if (group !== "time")
      return typeof remote?.[group] === "string" ? remote[group] : t("emptyValue");
    const range = [remote?.start, remote?.end].flatMap((value) => {
      if (typeof value !== "string") return [];
      const allDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
      const date = new Date(allDay ? `${value}T00:00:00Z` : value);
      if (Number.isNaN(date.getTime())) return [];
      if (allDay) {
        if (date.toISOString().slice(0, 10) !== value) return [];
        return [format.dateTime(date, { dateStyle: "medium", timeZone: "UTC" })];
      }
      return [format.dateTime(date, { dateStyle: "medium", timeStyle: "short" })];
    });
    return range.join(" – ") || t("emptyValue");
  }
  return (
    <div className="grid min-w-0 gap-2">
      {conflict.groups.map((group) => (
        <section key={group} className="grid min-w-0 gap-2 rounded-md border p-2.5">
          <h5 className="text-sm font-medium">{t(`groups.${group}`)}</h5>
          {group === "title" && entry.title && (
            <p className="break-words text-sm">{t("orbitValue", { value: entry.title })}</p>
          )}
          <p className="max-h-24 overflow-y-auto whitespace-pre-wrap break-words text-sm text-muted-foreground">
            {t("googleValue", { value: googleValue(group) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {canWrite && (
              <Button
                type="button"
                className="min-h-11"
                variant="outline"
                onClick={() => run({ type: "conflict", id: entry.id, group, choice: "orbit" })}
              >
                {t("keepOrbit")}
              </Button>
            )}
            <Button
              type="button"
              className="min-h-11"
              variant="outline"
              onClick={() => run({ type: "conflict", id: entry.id, group, choice: "google" })}
            >
              {t("useGoogle")}
            </Button>
          </div>
        </section>
      ))}
    </div>
  );
}

function AttentionItem({
  entry,
  canWrite,
  run,
}: {
  entry: CalendarAttention;
  canWrite: boolean;
  run: (action: CalendarAction) => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const common = useTranslations("common");
  const [confirm, setConfirm] = useState(false);
  const errorHint =
    entry.error_code === "precondition_failed"
      ? "changedInGoogleHint"
      : entry.state === "error" || entry.error_code
        ? entry.plan_id
          ? "slotSyncErrorHint"
          : "syncErrorHint"
        : undefined;
  return (
    <article className="grid min-w-0 gap-2 rounded-lg border p-3">
      <h4 className="break-words text-sm font-medium">{entry.title ?? t("untitledEvent")}</h4>
      <p className="text-sm text-muted-foreground">
        {entry.state === "held"
          ? t("deletionsHeld", { count: entry.held_count ?? 0 })
          : t(`linkState.${entry.state}`)}
      </p>
      {errorHint && <p className="text-sm text-muted-foreground">{t(errorHint)}</p>}
      {entry.state === "conflict" && <ConflictFields entry={entry} canWrite={canWrite} run={run} />}
      {entry.state === "held" && (
        <div className="grid gap-2">
          {confirm && (
            <p className="text-sm" role="status">
              {t("confirmApplyDeletions")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11"
              variant="outline"
              onClick={() =>
                confirm
                  ? setConfirm(false)
                  : run({ type: "deletions", id: entry.calendar_id, apply: false })
              }
            >
              {confirm ? common("cancel") : t("dismissDeletions")}
            </Button>
            <Button
              type="button"
              className="min-h-11"
              variant={confirm ? "destructive" : "outline"}
              onClick={() =>
                confirm
                  ? run({ type: "deletions", id: entry.calendar_id, apply: true })
                  : setConfirm(true)
              }
            >
              {t("applyDeletions")}
            </Button>
          </div>
        </div>
      )}
      {entry.state === "remote_deleted" && entry.plan_id && (
        <Button
          type="button"
          className="min-h-11 justify-self-start"
          variant="outline"
          onClick={() => run({ type: "detach", id: entry.id })}
        >
          {t("detach")}
        </Button>
      )}
    </article>
  );
}

export function CalendarAttentionList({
  entries,
  accounts,
  calendars,
  run,
}: {
  entries: CalendarAttention[];
  calendars: GoogleCalendar[];
  accounts: CalendarAccount[];
  run: (action: CalendarAction) => void;
}) {
  const t = useTranslations("time.googleCalendar");
  if (!entries.length) return null;
  return (
    <section className="grid min-w-0 gap-2 rounded-xl border border-amber-500/60 bg-amber-50/60 p-3 dark:bg-amber-950/20">
      <h3 className="flex items-center gap-2 font-semibold">
        <AlertCircle className="size-4 shrink-0" aria-hidden />
        {t("attention")}
      </h3>
      {entries.map((entry) => {
        const calendar = calendars.find(({ id }) => id === entry.calendar_id);
        const canWrite = Boolean(
          calendar &&
          ["owner", "writer"].includes(calendar.access_role) &&
          accounts.some(
            (account) => account.id === calendar.account_id && account.access_mode === "read_write",
          ),
        );
        return (
          <AttentionItem
            key={`${entry.state}:${entry.id}`}
            entry={entry}
            canWrite={canWrite}
            run={run}
          />
        );
      })}
    </section>
  );
}
