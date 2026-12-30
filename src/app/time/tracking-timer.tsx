"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Ellipsis, Pause, Play, Square, Timer, X } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  TimeTrackingError,
  useTimeTimer,
  useTimeTimerCommand,
  type TrackingTarget,
  type TrackingTimerAction,
} from "@/hooks/use-time-tracking";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { useTimeWorkMutation } from "@/hooks/use-time-tracking-entries";
import {
  trackingElapsed,
  trackingInstant,
  trackingLocalInput,
  trackingUnionSeconds,
} from "./tracking-model";
import { TrackingPicker, type TimerChoiceMode } from "./tracking-picker";

type TimerDialog =
  | { kind: "picker"; mode: TimerChoiceMode; target?: TrackingTarget }
  | { kind: "moment"; action: "stop" | "pause" | "edit_start"; sessionId?: string }
  | { kind: "away"; at: number };

type TimerControls = {
  workspaceData: TimeWorkspace;
  memberId: string;
  query: ReturnType<typeof useTimeTimer>;
  show: boolean;
  canUse: boolean;
  pending: boolean;
  error: string;
  toggle: () => void;
  openStart: (target?: TrackingTarget) => void;
  open: (dialog: TimerDialog) => void;
  run: (action: TrackingTimerAction) => Promise<boolean>;
};

const TimerContext = createContext<TimerControls | undefined>(undefined);

export function useTrackingTimer() {
  return useContext(TimerContext);
}

export function TrackingTimerProvider({
  data,
  keyboardEnabled = false,
  children,
}: {
  data: TimeWorkspace;
  keyboardEnabled?: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const catalogLabels = useTranslations("time.catalog");
  const { workspace, me, settings } = data;
  const canUse = me.kind === "human" && me.role !== "guest";
  const show = settings.show_time_tracking;
  const query = useTimeTimer(workspace.id, canUse ? me.id : "");
  const mutation = useTimeTimerCommand(workspace.id);
  const { mutateAsync: restoreWork } = useTimeWorkMutation(workspace.id);
  const [dialog, open] = useState<TimerDialog>();
  const [error, setError] = useState("");
  const [invalidMoment, setInvalidMoment] = useState(false);
  const hiddenAt = useRef<number | null>(null);
  const state = query.data?.state;
  const sessionId = state?.primary_session_id ?? query.data?.sessions[0]?.id;
  const clockOffset = query.data?.clockOffset ?? 0;
  const zone = settings.time_zone ?? workspace.time_zone;
  const running = state?.status === "running";
  const pending = mutation.isPending;
  const momentCommand = mutation.mutateAsync;

  const run = useCallback(
    async (action: TrackingTimerAction) => {
      if (!query.data || !canUse || pending) return false;
      setError("");
      try {
        const snapshot = await momentCommand({ revision: query.data.state?.revision ?? 0, action });
        if (snapshot.discarded?.length) {
          const discarded = snapshot.discarded;
          toast.success(t("shortIntervalRemoved"), {
            action: {
              label: catalogLabels("undo"),
              onClick: () =>
                void Promise.all(
                  discarded.map((entry) =>
                    restoreWork({
                      ...entry,
                      action: { type: "restore_interval" },
                    }),
                  ),
                ).catch(() => toast.error(t("saveError"))),
            },
          });
        }
        open(undefined);
        return true;
      } catch (error) {
        const code = error instanceof TimeTrackingError ? error.code : undefined;
        const reason = error instanceof TimeTrackingError ? error.reason : undefined;
        setError(
          t(
            reason?.includes("overlap") ? "timerOverlap" : code === "PT409" ? "stale" : "saveError",
          ),
        );
        return false;
      }
    },
    [canUse, catalogLabels, momentCommand, pending, query.data, restoreWork, t],
  );

  const openStart = useCallback(
    (target?: TrackingTarget) => {
      if (!canUse || !show || pending || !query.data) return;
      setError("");
      open({ kind: "picker", mode: "start", target });
    },
    [canUse, pending, query.data, show],
  );

  const toggle = useCallback(() => {
    if (!state) openStart();
    else void run({ type: running ? "pause" : "resume" });
  }, [openStart, running, run, state]);

  useEffect(() => {
    if (!keyboardEnabled || !show || dialog) return;
    function press(event: KeyboardEvent) {
      if (
        event.code !== "Space" ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        (event.target instanceof Element &&
          event.target.closest("button,a,input,select,textarea,[contenteditable],[role=dialog]")) ||
        document.querySelector("[role=dialog]")
      )
        return;
      if (!query.data || pending) return;
      event.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [dialog, keyboardEnabled, pending, query.data, show, toggle]);

  useEffect(() => {
    if (!running || !show) {
      hiddenAt.current = null;
      return;
    }
    function onVisibility() {
      const now = Date.now() + clockOffset;
      if (document.hidden) {
        hiddenAt.current ??= now;
      } else {
        const at = hiddenAt.current;
        hiddenAt.current = null;
        if (at && now - at >= 15 * 60_000) {
          open((previous) => previous ?? { kind: "away", at });
        }
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [clockOffset, running, show]);

  const primaryInterval = query.data?.intervals.find(
    (interval) => interval.session_id === sessionId && !interval.end_at && !interval.deleted_at,
  );
  const momentHeading =
    dialog?.kind === "moment"
      ? dialog.action === "edit_start"
        ? "editStart"
        : dialog.action === "pause"
          ? "pauseAt"
          : "stopAt"
      : "timer";
  const dialogTitle =
    dialog?.kind === "picker"
      ? t(dialog.mode === "add_parallel" ? "parallel" : dialog.mode)
      : dialog?.kind === "away"
        ? t("away")
        : t(momentHeading);

  return (
    <TimerContext.Provider
      value={{
        workspaceData: data,
        memberId: me.id,
        query,
        show,
        canUse,
        pending,
        error: dialog ? "" : error,
        toggle,
        openStart,
        run,
        open: (next) => {
          setError("");
          setInvalidMoment(false);
          open(next);
        },
      }}
    >
      {children}
      <Dialog
        open={Boolean(dialog)}
        onOpenChange={(value) => {
          if (!value) {
            setError("");
            setInvalidMoment(false);
            open(undefined);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] max-w-lg overflow-y-auto rounded-xl p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {dialog?.kind === "away"
                ? t("awaySince", { at: trackingLocalInput(dialog.at, zone).slice(-5) })
                : zone}
            </DialogDescription>
          </DialogHeader>
          {dialog?.kind === "picker" && (
            <TrackingPicker
              data={data}
              mode={dialog.mode}
              target={dialog.target}
              pending={pending}
              submit={run}
              close={() => open(undefined)}
            />
          )}
          {dialog?.kind === "moment" && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const moment = trackingInstant(
                  String(new FormData(event.currentTarget).get("moment")),
                  zone,
                );
                if (!moment || Date.parse(moment) > Date.now() + clockOffset) {
                  setInvalidMoment(true);
                  return;
                }
                setInvalidMoment(false);
                if (dialog.action === "edit_start" && dialog.sessionId) {
                  void run({ type: "edit_start", at: moment, session_id: dialog.sessionId });
                } else if (dialog.action !== "edit_start") {
                  void run({ type: dialog.action, at: moment });
                }
              }}
            >
              <Label className="grid gap-1">
                {t("moment")}
                <Input
                  name="moment"
                  type="datetime-local"
                  required
                  defaultValue={trackingLocalInput(
                    dialog.action === "edit_start" && primaryInterval
                      ? primaryInterval.start_at
                      : Date.now() + clockOffset,
                    zone,
                  )}
                />
              </Label>
              {invalidMoment && (
                <p role="alert" className="text-sm text-destructive">
                  {t("invalidMoment")}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => open(undefined)}>
                  {common("cancel")}
                </Button>
                <Button type="submit" disabled={pending}>
                  {common("save")}
                </Button>
              </div>
            </form>
          )}
          {dialog?.kind === "away" && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => open(undefined)}>
                {t("keepTime")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => void run({ type: "pause", at: new Date(dialog.at).toISOString() })}
              >
                {t("pauseAt")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => void run({ type: "stop", at: new Date(dialog.at).toISOString() })}
              >
                {t("stopAt")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() => void run({ type: "stop" })}
              >
                {t("stop")}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </TimerContext.Provider>
  );
}

export function TrackingTimerHeader() {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const controls = useTrackingTimer();
  const snapshot = controls?.query.data;
  const state = snapshot?.state;
  const running = state?.status === "running";
  const displayDetails = controls?.show ?? true;
  const [now, setNow] = useState(() => Date.now());
  const baseTitle = useRef<string | null>(null);
  const primary =
    snapshot?.sessions.find((session) => session.id === state?.primary_session_id) ??
    snapshot?.sessions[0];
  const primaryIntervals =
    snapshot?.intervals.filter(
      (interval) => interval.session_id === primary?.id && !interval.deleted_at,
    ) ?? [];
  const participants =
    snapshot?.sessions.filter((session) => !session.finished_at && !session.deleted_at) ?? [];
  const current = primaryIntervals.at(-1);
  const title = current?.task_title_snapshot ?? primary?.title ?? t("noTask");
  const code = current?.task_identifier_snapshot;
  const groupIntervals = snapshot?.intervals.filter((interval) => !interval.deleted_at) ?? [];
  const elapsed = trackingElapsed(
    trackingUnionSeconds(groupIntervals, now + (snapshot?.clockOffset ?? 0)),
  );

  useEffect(() => {
    if (!running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [running]);

  useEffect(() => {
    if (running) {
      baseTitle.current ??= document.title;
      document.title = displayDetails ? `● ${elapsed} ${code ?? title}` : `● ${t("running")}`;
    } else if (baseTitle.current !== null) {
      document.title = baseTitle.current;
      baseTitle.current = null;
    }
  }, [running, elapsed, code, title, displayDetails, t]);
  useEffect(
    () => () => {
      if (baseTitle.current !== null) document.title = baseTitle.current;
    },
    [],
  );

  if (!controls?.canUse || (!controls.show && !state)) return null;
  const status = t(state?.status ?? "stopped");
  const enabled = Boolean(snapshot) && !controls.pending && !controls.query.isError;
  const controlClass = "size-8 shrink-0";
  const grouped = participants.length > 1;
  if (!state && !controls.query.isError) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={!enabled}
        className="size-8 shrink-0 p-0 lg:h-9 lg:w-full lg:justify-start lg:px-2"
        aria-label={t("start")}
        onClick={controls.toggle}
      >
        <Play className="text-teal-700 dark:text-teal-400" aria-hidden />
        <span className="hidden lg:inline">{t("start")}</span>
      </Button>
    );
  }

  return (
    <section
      aria-label={t("timer")}
      data-tracking-active={state ? "" : undefined}
      className={
        state
          ? "fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 min-w-0 rounded-lg border bg-background p-2 shadow-lg lg:static lg:mb-1 lg:shadow-none"
          : "relative shrink-0 lg:mb-1 lg:w-full lg:rounded-lg lg:border lg:px-2 lg:py-1"
      }
    >
      <div className="flex min-w-0 items-center gap-2 lg:flex-wrap">
        <Timer
          className={
            state
              ? "size-4 shrink-0 text-teal-700 dark:text-teal-400"
              : "hidden size-4 shrink-0 text-teal-700 lg:block dark:text-teal-400"
          }
          aria-hidden
        />
        <div className={state ? "min-w-0 flex-[1_1_6rem]" : "hidden min-w-0 flex-1 lg:block"}>
          <p className="truncate text-xs font-medium" aria-live="polite">
            {controls.query.isError ? t("loadError") : state && controls.show ? title : status}
          </p>
          {state && controls.show && (
            <p
              className="truncate text-xs tabular-nums text-muted-foreground"
              aria-label={`${status} · ${elapsed}`}
            >
              {status} · <span>{elapsed}</span>
              {code && ` · ${code}`}
            </p>
          )}
        </div>
        {controls.query.isError ? (
          <Button size="sm" variant="ghost" onClick={() => void controls.query.refetch()}>
            {common("retry")}
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-0.5">
            {controls.show && (
              <Button
                size="icon"
                className={controlClass}
                variant={state ? "default" : "ghost"}
                disabled={!enabled}
                aria-label={t(running ? "pause" : state ? "resume" : "start")}
                onClick={controls.toggle}
              >
                {running ? <Pause aria-hidden /> : <Play aria-hidden />}
              </Button>
            )}
            {state && (
              <Button
                size="icon"
                variant="outline"
                className={controlClass}
                disabled={!enabled}
                aria-label={t("stop")}
                onClick={() => void controls.run({ type: "stop" })}
              >
                <Square aria-hidden />
              </Button>
            )}
            {state && controls.show && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    className={controlClass}
                    disabled={!enabled}
                    aria-label={t("timerActions")}
                  >
                    <Ellipsis aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => controls.open({ kind: "picker", mode: "switch" })}
                  >
                    {t("switch")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => controls.open({ kind: "picker", mode: "add_parallel" })}
                  >
                    {t("parallel")}
                  </DropdownMenuItem>
                  {primary?.task_id && (
                    <DropdownMenuItem
                      onSelect={() => void controls.run({ type: "switch", task_id: null })}
                    >
                      {t("clearTask")}
                    </DropdownMenuItem>
                  )}
                  {running && (
                    <>
                      <DropdownMenuItem
                        onSelect={() => controls.open({ kind: "moment", action: "pause" })}
                      >
                        {t("pauseAt")}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => controls.open({ kind: "moment", action: "stop" })}
                      >
                        {t("stopAt")}
                      </DropdownMenuItem>
                      {primary && (
                        <DropdownMenuItem
                          onSelect={() =>
                            controls.open({
                              kind: "moment",
                              action: "edit_start",
                              sessionId: primary.id,
                            })
                          }
                        >
                          {t("editStart")}
                        </DropdownMenuItem>
                      )}
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
      {grouped && controls.show && (
        <ul className="mt-1 flex flex-wrap gap-1">
          {participants.map((session) => {
            const interval = snapshot?.intervals.findLast(
              (interval) => interval.session_id === session.id && !interval.deleted_at,
            );
            const label = interval?.task_identifier_snapshot ?? session.title ?? t("noTask");
            return (
              <li
                key={session.id}
                className="flex items-center gap-0.5 rounded-full bg-muted ps-1.5 text-xs"
              >
                {label}
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-6"
                  disabled={!enabled}
                  aria-label={t("finish", { task: label })}
                  onClick={() =>
                    void controls.run({ type: "finish_participant", session_id: session.id })
                  }
                >
                  <X className="size-3" aria-hidden />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {controls.error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {controls.error}
        </p>
      )}
    </section>
  );
}
