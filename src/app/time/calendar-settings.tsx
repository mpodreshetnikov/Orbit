"use client";

import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarDays, ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  useTimeCalendarConnect,
  useTimeCalendarMutation,
  useTimeCalendarSettings,
  type CalendarAccess,
  type CalendarAccount,
  type CalendarAction,
  type GoogleCalendar,
} from "@/hooks/use-time-calendar";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { CalendarAttentionList } from "./calendar-attention";

const callbackStates = [
  "connected",
  "needs_reauth",
  "insufficient_scope",
  "error",
  "denied",
] as const;
export type CalendarFeedback = (typeof callbackStates)[number];

export function calendarFeedback(search: string): CalendarFeedback | undefined {
  const value = new URLSearchParams(search).get("calendar");
  return callbackStates.find((state) => state === value);
}

const selectClass = "min-h-11 w-full min-w-0 rounded-md border bg-background px-2 text-sm";

type Confirm = { type: "disconnect" | "stopReading"; id: string; label: string };
type Run = (action: CalendarAction) => void;
type Connect = (accessMode: CalendarAccess, accountId?: string) => void;

function Select<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-sm font-medium">
      {label}
      <select
        className={selectClass}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map(([key, text]) => (
          <option value={key} key={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {children}
    </label>
  );
}

export function CalendarSettingsDialog({
  data,
  enabled,
  checking,
  feedback,
  onClose,
}: {
  data: TimeWorkspace;
  enabled: boolean;
  checking?: boolean;
  feedback?: CalendarFeedback;
  onClose: () => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const common = useTranslations("common");
  const workspaceId = data.workspace.id;
  const {
    data: calendarSettings,
    isPending,
    isError,
    refetch,
  } = useTimeCalendarSettings(workspaceId, enabled);
  const mutation = useTimeCalendarMutation(workspaceId);
  const connect = useTimeCalendarConnect(workspaceId);
  const [accessMode, setAccessMode] = useState<CalendarAccess>("read_only");
  const [confirm, setConfirm] = useState<{ action: Confirm; keep: boolean }>();
  const [queued, setQueued] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const confirmation = useRef<HTMLElement>(null);
  const busy = mutation.isPending || connect.isPending;
  const teams = data.teams.filter(
    (team) =>
      !team.archived_at &&
      data.links.some((link) => link.team_id === team.id && link.member_id === data.me.id),
  );
  useEffect(() => {
    confirmation.current?.focus();
  }, [confirm?.action]);

  function run(action: CalendarAction) {
    setQueued(false);
    connect.reset();
    mutation.mutate(action, {
      onSuccess: () => {
        setConfirm(undefined);
        setQueued(action.type === "sync" || action.type === "resume");
      },
    });
  }
  function authorize(accessMode: CalendarAccess, accountId?: string) {
    mutation.reset();
    connect.mutate({ accessMode, accountId });
  }
  function ask(action: Confirm) {
    mutation.reset();
    setConfirm({ action, keep: false });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] w-[calc(100%-1rem)] max-w-2xl overflow-y-auto rounded-xl p-4 motion-reduce:animate-none sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="size-5 text-teal-700 dark:text-teal-400" aria-hidden />
            {t("title")}
          </DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        {feedback && (
          <p
            role={feedback === "connected" ? "status" : "alert"}
            className="rounded-lg border bg-muted/40 p-3 text-sm"
          >
            {t(`feedback.${feedback}`)}
          </p>
        )}
        {checking ? (
          <p role="status" className="text-sm text-muted-foreground">
            {common("loading")}
          </p>
        ) : !enabled ? (
          <p className="rounded-lg border p-3 text-sm text-muted-foreground">{t("unavailable")}</p>
        ) : isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {common("loading")}
          </p>
        ) : isError ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <p role="alert" className="text-sm text-destructive">
              {t("loadError")}
            </p>
            <Button className="min-h-11" variant="outline" onClick={() => void refetch()}>
              {common("retry")}
            </Button>
          </div>
        ) : (
          calendarSettings && (
            <fieldset disabled={busy} className="grid min-w-0 gap-3">
              {calendarSettings.accounts.map((account) => (
                <CalendarAccountPanel
                  key={account.id}
                  account={account}
                  calendars={calendarSettings.calendars.filter(
                    (calendar) => calendar.account_id === account.id,
                  )}
                  teams={teams}
                  run={run}
                  connect={authorize}
                  ask={ask}
                />
              ))}
              {calendarSettings.accounts.length > 0 && (
                <CalendarAttentionList
                  entries={calendarSettings.attention}
                  calendars={calendarSettings.calendars}
                  accounts={calendarSettings.accounts}
                  run={run}
                />
              )}
              {calendarSettings.accounts.length < 3 &&
                (calendarSettings.accounts.length === 0 || connecting ? (
                  <div className="grid gap-3 rounded-xl border p-3 sm:p-4">
                    <Select
                      label={t("access")}
                      value={accessMode}
                      options={[
                        ["read_only", t("accessMode.read_only")],
                        ["read_write", t("accessMode.read_write")],
                      ]}
                      onChange={setAccessMode}
                    />
                    <p className="text-sm text-muted-foreground">{t("connectHint")}</p>
                    <Button
                      type="button"
                      className="min-h-11 justify-self-start"
                      onClick={() => authorize(accessMode)}
                    >
                      {t("connect")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 justify-self-start"
                    onClick={() => setConnecting(true)}
                  >
                    <Plus aria-hidden />
                    {t("addAccount")}
                  </Button>
                ))}
              {confirm && (
                <section
                  tabIndex={-1}
                  ref={confirmation}
                  aria-label={t("confirmation")}
                  className="grid gap-2 rounded-xl border border-amber-500/60 bg-amber-50 p-3 dark:bg-amber-950/30"
                >
                  <h3 className="break-words font-medium">
                    {t(
                      confirm.action.type === "disconnect"
                        ? "confirmDisconnect"
                        : "confirmStopReading",
                      { name: confirm.action.label },
                    )}
                  </h3>
                  <p className="text-sm">{t("disconnectHint")}</p>
                  <Check
                    checked={confirm.keep}
                    onChange={(keep) => setConfirm({ ...confirm, keep })}
                  >
                    {t("keepImported")}
                  </Check>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      className="min-h-11"
                      variant="outline"
                      onClick={() => setConfirm(undefined)}
                    >
                      {common("cancel")}
                    </Button>
                    <Button
                      type="button"
                      className="min-h-11"
                      variant="destructive"
                      onClick={() =>
                        run(
                          confirm.action.type === "disconnect"
                            ? { type: "disconnect", id: confirm.action.id, keep: confirm.keep }
                            : {
                                type: "calendar",
                                id: confirm.action.id,
                                patch: { read_enabled: false, keep_imported: confirm.keep },
                              },
                        )
                      }
                    >
                      {t(confirm.action.type === "disconnect" ? "disconnect" : "stopReading")}
                    </Button>
                  </div>
                </section>
              )}
            </fieldset>
          )
        )}
        {queued && (
          <p role="status" className="text-sm">
            {t("syncQueued")}
          </p>
        )}
        {(mutation.isError || connect.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {t(connect.isError ? "connectError" : "saveError")}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function CalendarAccountPanel({
  account,
  calendars,
  teams,
  run,
  connect,
  ask,
}: {
  account: CalendarAccount;
  calendars: GoogleCalendar[];
  teams: TimeWorkspace["teams"];
  run: Run;
  connect: Connect;
  ask: (action: Confirm) => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const format = useFormatter();
  const { id, settings, access_mode } = account;
  const canWrite = access_mode === "read_write";
  const needsReconnect = ["needs_reauth", "insufficient_scope", "blocked_by_admin"].includes(
    account.status,
  );
  const canSync = ["active", "delayed", "error"].includes(account.status);
  const destination = calendars.find((calendar) => calendar.is_destination);
  const writable = calendars.filter(
    (calendar) =>
      calendar.read_enabled &&
      calendar.state === "active" &&
      ["owner", "writer"].includes(calendar.access_role),
  );
  return (
    <section
      className="grid min-w-0 gap-3 rounded-xl border bg-card p-3 sm:p-4"
      aria-label={account.label}
    >
      <div className="grid min-w-0 gap-1">
        <h3 className="break-all text-base font-semibold">{account.label}</h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
            {t(`accountStatus.${account.status}`)}
          </span>
          <span>{t(`accessMode.${access_mode}`)}</span>
          {account.last_success_at && (
            <span>
              {t("lastSynced", {
                date: format.dateTime(new Date(account.last_success_at), {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              })}
            </span>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap gap-2">
        {canSync && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => run({ type: "sync", id })}
          >
            {t("syncNow")}
          </Button>
        )}
        {canSync && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => run({ type: "pause", id })}
          >
            {t("pause")}
          </Button>
        )}
        {account.status === "paused" && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => run({ type: "resume", id })}
          >
            {t("resume")}
          </Button>
        )}
        {needsReconnect ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => connect(access_mode, id)}
          >
            {t("reconnect")}
          </Button>
        ) : (
          !canWrite &&
          (canSync || account.status === "paused") && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => connect("read_write", id)}
            >
              {t("upgrade")}
            </Button>
          )
        )}
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 text-destructive"
          onClick={() => ask({ type: "disconnect", id, label: account.label })}
        >
          {t("disconnect")}
        </Button>
      </div>
      <div className="grid min-w-0 gap-2 border-t pt-3">
        <h4 className="text-sm font-semibold">{t("calendars")}</h4>
        {calendars.length ? (
          calendars.map((calendar) => (
            <CalendarRosterRow
              key={calendar.id}
              calendar={calendar}
              teams={teams}
              run={run}
              ask={ask}
            />
          ))
        ) : (
          <p className="text-sm text-muted-foreground">{t("emptyRoster")}</p>
        )}
      </div>
      <details className="group min-w-0 rounded-lg border p-2.5">
        <summary className="flex min-h-8 cursor-pointer items-center justify-between gap-2 text-sm font-medium">
          {t("accountOptions")}
          <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
        </summary>
        <div className="grid min-w-0 gap-3 pt-2 sm:grid-cols-2">
          <Select
            label={t("agentAccess")}
            value={settings.agent_read}
            options={[
              ["off", t("agentMode.off")],
              ["busy", t("agentMode.busy")],
              ["details", t("agentMode.details")],
            ]}
            onChange={(agent_read) => run({ type: "account", id, patch: { agent_read } })}
          />
          <Select
            label={t("importHistory")}
            value={String(settings.backfill_days)}
            options={dayOptions([0, 30, 90, 365, settings.backfill_days], (days) =>
              t("days", { count: days }),
            )}
            onChange={(days) =>
              run({ type: "account", id, patch: { backfill_days: Number(days) } })
            }
          />
          <Check
            checked={settings.import_declined}
            onChange={(import_declined) => run({ type: "account", id, patch: { import_declined } })}
          >
            {t("importDeclined")}
          </Check>
          {canWrite && (
            <>
              <Select
                label={t("destination")}
                value={destination?.id ?? ""}
                options={[
                  ["", t("noDestination")],
                  ...writable.map((calendar) => [calendar.id, calendar.summary] as const),
                ]}
                onChange={(calendarId) => {
                  if (calendarId)
                    run({
                      type: "calendar",
                      id: calendarId,
                      patch: { is_destination: true },
                    });
                  else if (destination)
                    run({ type: "calendar", id: destination.id, patch: { is_destination: false } });
                }}
              />
              <Select
                label={t("automaticExport")}
                value={settings.export_default}
                options={[
                  ["none", t("exportMode.none")],
                  ["meetings", t("exportMode.meetings")],
                  ["all_timed", t("exportMode.all_timed")],
                ]}
                onChange={(export_default) =>
                  run({ type: "account", id, patch: { export_default } })
                }
              />
              <Select
                label={t("exportTitles")}
                value={settings.export_title_mode}
                options={[
                  ["generic", t("titleMode.generic")],
                  ["full", t("titleMode.full")],
                ]}
                onChange={(export_title_mode) =>
                  run({ type: "account", id, patch: { export_title_mode } })
                }
              />
              <Select
                label={t("exportHorizon")}
                value={String(settings.export_horizon_days)}
                options={dayOptions([7, 14, 30, 60, 90, settings.export_horizon_days], (days) =>
                  t("days", { count: days }),
                )}
                onChange={(days) =>
                  run({ type: "account", id, patch: { export_horizon_days: Number(days) } })
                }
              />
            </>
          )}
        </div>
      </details>
    </section>
  );
}

function dayOptions(days: number[], format: (day: number) => string) {
  return [...new Set(days)].sort((a, b) => a - b).map((day) => [String(day), format(day)] as const);
}

function CalendarRosterRow({
  calendar,
  teams,
  run,
  ask,
}: {
  calendar: GoogleCalendar;
  teams: TimeWorkspace["teams"];
  run: Run;
  ask: (action: Confirm) => void;
}) {
  const t = useTranslations("time.googleCalendar");
  const { id, summary } = calendar;
  const patch = (patch: Extract<CalendarAction, { type: "calendar" }>["patch"]) =>
    run({ type: "calendar", id, patch });
  const available = calendar.state === "active" && calendar.access_role !== "free_busy_reader";
  return (
    <details className="group min-w-0 rounded-lg border p-2.5">
      <summary className="flex min-h-8 cursor-pointer items-center justify-between gap-2">
        <span className="min-w-0 break-words text-sm font-medium">
          {summary}
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {[
              calendar.is_primary && t("primary"),
              calendar.is_reference && t("reference"),
              calendar.is_destination && t("destination"),
              t(calendar.read_enabled && available ? "readingOn" : "readingOff"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <p className="pt-1 text-xs text-muted-foreground">
        {t(calendar.state === "active" ? `roles.${calendar.access_role}` : "calendarUnavailable")}
      </p>
      <fieldset disabled={!available} className="grid min-w-0 gap-2">
        <Check
          checked={calendar.read_enabled}
          onChange={(next) =>
            next ? patch({ read_enabled: true }) : ask({ type: "stopReading", id, label: summary })
          }
        >
          {t("readEvents")}
        </Check>
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <Select
            label={t("importTeam")}
            value={calendar.team_id}
            options={[
              ...(!teams.some((team) => team.id === calendar.team_id)
                ? [[calendar.team_id, t("unavailableTeam")] as const]
                : []),
              ...teams.map((team) => [team.id, team.name] as const),
            ]}
            onChange={(team_id) => patch({ team_id })}
          />
          <Select
            label={t("privacy")}
            value={calendar.share_mode}
            options={[
              ["private", t("sharing.private")],
              ["busy", t("sharing.busy")],
              ["details", t("sharing.details")],
            ]}
            onChange={(share_mode) => patch({ share_mode })}
          />
        </div>
        <Check
          checked={calendar.visible_in_view}
          onChange={(visible_in_view) => patch({ visible_in_view })}
        >
          {t("visibleInPlanner")}
        </Check>
        <Check
          checked={calendar.remind_for_imported}
          onChange={(remind_for_imported) => patch({ remind_for_imported })}
        >
          {t("remindImported")}
        </Check>
      </fieldset>
    </details>
  );
}
