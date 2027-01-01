"use client";

import React, { useRef, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import { useTimeTasks } from "@/hooks/use-time-tasks";
import { TimeTrackingError } from "@/hooks/use-time-tracking";
import {
  useTimeWorkEntries,
  useTimeWorkMutation,
  type NewWorkEntry,
  type TrackingEntry,
} from "@/hooks/use-time-tracking-entries";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { shiftPlanDate } from "./week-plan-model";
import { localDay, taskIdentifier } from "./task-views";
import { trackingAlternatives, trackingEntryRange, type EntryRange } from "./tracking-entry-model";
import { trackingClock, trackingLocalInput } from "./tracking-model";
import { useTrackingTimer } from "./tracking-timer";

type NewTarget = {
  kind: "create";
  date?: string;
  taskId?: string;
  planId?: string;
  title?: string;
  startAt?: string;
  durationMinutes?: number;
};
export type TrackingEntryTarget = NewTarget | { kind: "edit"; intervalId: string };

const selectClass = "h-9 min-w-0 w-full rounded-md border bg-background px-2 text-sm";
const formClass = "space-y-3";
const dialogClass =
  "max-h-[90dvh] w-[calc(100%-1rem)] max-w-lg overflow-y-auto rounded-xl p-4 sm:p-6";

export function TrackingAddTimeButton({
  data,
  label,
  ...fields
}: { data: TimeWorkspace; label?: string } & Omit<NewTarget, "kind">) {
  const t = useTranslations("time.tracking");
  const [opened, setOpened] = useState(false);
  if (!data.settings.show_time_tracking || data.me.kind !== "human" || data.me.role === "guest")
    return null;
  return (
    <>
      <Button size="sm" variant="outline" aria-label={t("addTime")} onClick={() => setOpened(true)}>
        <Plus aria-hidden />
        {label ?? t("addTime")}
      </Button>
      {opened && (
        <TrackingEntryDialog
          data={data}
          target={{ ...fields, kind: "create" }}
          onClose={() => setOpened(false)}
        />
      )}
    </>
  );
}

export function TrackingEntryDialog({
  data,
  target,
  onClose,
}: {
  data: TimeWorkspace;
  target: TrackingEntryTarget;
  onClose: () => void;
}) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const editing = target.kind === "edit";
  const record = useTimeWorkEntries(editing ? data.workspace.id : undefined, {
    intervalId: editing ? target.intervalId : undefined,
    memberId: data.me.id,
  });
  const entry = record.data?.[0];
  const zone = entry?.tz ?? data.settings.time_zone ?? data.workspace.time_zone;
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className={dialogClass}>
        <DialogHeader>
          <DialogTitle>{t(editing ? "editRecord" : "addTime")}</DialogTitle>
          <DialogDescription>{zone}</DialogDescription>
        </DialogHeader>
        {editing && !entry ? (
          <p role={record.isPending ? "status" : "alert"}>
            {record.isPending ? common("loading") : t("recordUnavailable")}
          </p>
        ) : (
          <TrackingEntryForm
            key={entry?.id}
            data={data}
            zone={zone}
            defaults={editing ? undefined : target}
            entry={entry}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TrackingEntryForm({
  data,
  zone,
  entry,
  defaults = {},
  onClose,
}: {
  data: TimeWorkspace;
  zone: string;
  entry?: TrackingEntry;
  defaults?: Omit<NewTarget, "kind">;
  onClose: () => void;
}) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const catalogLabels = useTranslations("time.catalog");
  const workspaceId = data.workspace.id;
  const taskQuery = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimeWorkMutation(workspaceId);
  const timer = useTrackingTimer();
  const clockOffset = timer?.query.data?.clockOffset ?? 0;
  const now = Date.now() + clockOffset;
  const today = localDay(new Date(now), zone);
  const initialStart = trackingLocalInput(
    entry?.start_at ?? defaults.startAt ?? now - 60 * 60_000,
    zone,
  );
  const initialEnd = trackingLocalInput(entry?.end_at ?? now, zone);
  const [date, setDate] = useState(defaults.date ?? initialStart.slice(0, 10));
  const [mode, setMode] = useState<"duration" | "end">(entry ? "end" : "duration");
  const [taskId, setTaskId] = useState(entry?.session.task_id ?? defaults.taskId ?? "");
  const [tab, setTab] = useState<"interval" | "details">("interval");
  const [feedback, setFeedback] = useState<"invalidRange" | "saveError" | "staleRecord">();
  const [conflict, setConflict] = useState<{
    range: EntryRange;
    details?: Omit<NewWorkEntry, keyof EntryRange>;
  }>();
  const request = useRef<{ id: string; signature: string } | null>(null);
  const teams = data.teams.filter(
    (team) =>
      !team.archived_at &&
      data.links.some((link) => link.member_id === data.me.id && link.team_id === team.id),
  );
  const [teamId, setTeamId] = useState(data.settings.default_team_id ?? teams[0]?.id ?? "");
  const ownTeams = new Map(teams.map((team) => [team.id, team.key]));
  const tasks = taskQuery.data?.tasks?.filter(
    (task) => ownTeams.has(task.team_id) && !task.archived_at,
  );
  const selectedProjectIds = new Set(
    catalog.data?.teams?.filter((team) => team.team_id === teamId).map((team) => team.project_id),
  );
  const start =
    defaults.date && defaults.date !== initialStart.slice(0, 10) ? "09:00" : initialStart.slice(-5);

  function report(error: unknown) {
    setFeedback(
      error instanceof TimeTrackingError && error.code === "PT409" ? "staleRecord" : "saveError",
    );
  }

  async function save(range: EntryRange, details?: Omit<NewWorkEntry, keyof EntryRange>) {
    setFeedback(undefined);
    try {
      if (entry) {
        await mutation.mutateAsync({
          id: entry.id,
          revision: entry.revision,
          action: { type: "edit_interval", ...range },
        });
      } else {
        const fields = { ...details, ...range };
        const signature = JSON.stringify(fields);
        const id =
          request.current?.signature === signature ? request.current.id : crypto.randomUUID();
        request.current = { id, signature };
        await mutation.mutateAsync({ requestId: id, fields });
      }
      onClose();
    } catch (error) {
      if (error instanceof TimeTrackingError && error.code === "23P01")
        setConflict({ range, details });
      else report(error);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? "").trim();
    const enteredStart = text("start");
    const enteredEnd = text("end");
    // Duration mode omits the end field. Matching both clocks preserves the stored seconds.
    const range =
      entry?.end_at &&
      date === initialStart.slice(0, 10) &&
      enteredStart === initialStart.slice(-5) &&
      enteredEnd === initialEnd.slice(-5)
        ? { start_at: entry.start_at, end_at: entry.end_at }
        : trackingEntryRange({
            date,
            start: enteredStart,
            end: enteredEnd,
            duration: text("duration"),
            mode,
            zone,
            now,
          });
    setConflict(undefined);
    if (!range) {
      setFeedback("invalidRange");
      return;
    }
    const project = text("project");
    const title = text("title");
    if (taskId === "new" && (!text("newTitle") || !teamId)) {
      setFeedback("saveError");
      return;
    }
    const details: Omit<NewWorkEntry, keyof EntryRange> = {
      ...(taskId === "new"
        ? {
            new_task: {
              team_id: teamId,
              title: text("newTitle"),
              fields: project ? { project_id: project } : undefined,
            },
          }
        : taskId
          ? { task_id: taskId }
          : {}),
      ...(defaults.planId && taskId === (defaults.taskId ?? "")
        ? { plan_id: defaults.planId }
        : {}),
      ...(title ? { title } : {}),
      ...(text("note") ? { note: text("note") } : {}),
    };
    void save(range, details);
  }

  function taskOptions(forDetails: boolean) {
    return (
      <Label className="grid gap-1">
        {t("task")}
        <select
          className={selectClass}
          value={taskId}
          onChange={(event) => setTaskId(event.target.value)}
        >
          <option value="">{t("noTask")}</option>
          {!forDetails && teams.length > 0 && <option value="new">{t("newTask")}</option>}
          {taskId && taskId !== "new" && !tasks?.some((task) => task.id === taskId) && (
            <option value={taskId}>
              {entry?.task_title_snapshot ?? defaults.title ?? t("task")}
            </option>
          )}
          {tasks?.map((task) => (
            <option value={task.id} key={task.id}>
              {taskIdentifier(task, ownTeams.get(task.team_id))} · {task.title}
            </option>
          ))}
        </select>
      </Label>
    );
  }

  return (
    <div className="space-y-3">
      {entry && (
        <div className="flex items-center gap-2" role="group" aria-label={t("editRecord")}>
          {(["interval", "details"] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              aria-pressed={tab === value}
              variant={tab === value ? "secondary" : "ghost"}
              onClick={() => {
                setTab(value);
                setConflict(undefined);
                setFeedback(undefined);
              }}
            >
              {t(value)}
            </Button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">
            {t(`source.${entry.source as "manual" | "timer" | "from_plan"}`)}
          </span>
        </div>
      )}
      {entry && tab === "details" ? (
        <form
          key="details"
          className={formClass}
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            setFeedback(undefined);
            void mutation
              .mutateAsync({
                id: entry.session.id,
                revision: entry.session.revision,
                action: {
                  type: "update_session",
                  task_id: taskId || null,
                  title: String(fields.get("title") ?? "").trim() || null,
                  note: String(fields.get("note") ?? "").trim() || null,
                },
              })
              .then(onClose)
              .catch(report);
          }}
        >
          {taskOptions(true)}
          <Label className="grid gap-1">
            {t("optionalTitle")}
            <Input name="title" defaultValue={entry.session.title ?? ""} maxLength={500} />
          </Label>
          <Label className="grid gap-1">
            {t("note")}
            <Textarea
              name="note"
              defaultValue={entry.session.note ?? ""}
              maxLength={1000}
              rows={2}
            />
          </Label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit" disabled={mutation.isPending}>
              {common("save")}
            </Button>
            {entry.session.finished_at && (
              <Button
                size="sm"
                type="button"
                variant="ghost"
                className="text-destructive"
                disabled={mutation.isPending}
                onClick={() => {
                  const { id, revision } = entry.session;
                  void mutation
                    .mutateAsync({ id, revision, action: { type: "trash_session" } })
                    .then(() => {
                      onClose();
                      toast.success(t("recordTrashed"), {
                        action: {
                          label: catalogLabels("undo"),
                          onClick: () =>
                            void mutation
                              .mutateAsync({
                                id,
                                revision: revision + 1,
                                action: { type: "restore_session" },
                              })
                              .catch(() => toast.error(t("saveError"))),
                        },
                      });
                    })
                    .catch(report);
                }}
              >
                {t("trashSession")}
              </Button>
            )}
          </div>
        </form>
      ) : (
        <form key="interval" className={formClass} onSubmit={submit}>
          {!entry && (
            <>
              {taskOptions(false)}
              {taskId === "new" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Label className="grid gap-1 sm:col-span-2">
                    {t("taskTitle")}
                    <Input name="newTitle" required maxLength={500} />
                  </Label>
                  <Label className="grid gap-1">
                    {t("team")}
                    <select
                      className={selectClass}
                      value={teamId}
                      onChange={(event) => setTeamId(event.target.value)}
                      required
                    >
                      {teams.map((team) => (
                        <option value={team.id} key={team.id}>
                          {team.name}
                        </option>
                      ))}
                    </select>
                  </Label>
                  <Label className="grid gap-1">
                    {t("project")}
                    <select className={selectClass} key={teamId} name="project">
                      <option value="">{t("noProject")}</option>
                      {catalog.data?.projects
                        .filter(
                          (project) =>
                            selectedProjectIds.has(project.id) &&
                            !project.deleted_at &&
                            project.status !== "completed" &&
                            project.status !== "canceled",
                        )
                        .map((project) => (
                          <option value={project.id} key={project.id}>
                            {project.name}
                          </option>
                        ))}
                    </select>
                  </Label>
                </div>
              )}
              {!taskId && (
                <Label className="grid gap-1">
                  {t("optionalTitle")}
                  <Input name="title" defaultValue={defaults.title} maxLength={500} />
                </Label>
              )}
            </>
          )}
          <Label className="grid gap-1">
            {t("recordDate")}
            <Input
              required
              type="date"
              value={date}
              max={today}
              onChange={(event) => setDate(event.target.value)}
            />
          </Label>
          {!entry && (
            <div className="-mt-2 flex gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => setDate(today)}>
                {t("today")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setDate(shiftPlanDate(today, -1))}
              >
                {t("yesterday")}
              </Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Label className="grid gap-1">
              {t("recordStart")}
              <Input
                name="start"
                required
                inputMode="numeric"
                placeholder="15:00"
                defaultValue={start}
              />
            </Label>
            {mode === "duration" ? (
              <Label className="grid gap-1">
                {t("duration")}
                <Input
                  key="duration"
                  name="duration"
                  required
                  placeholder="1:30"
                  defaultValue={defaults.durationMinutes ?? "1:00"}
                />
              </Label>
            ) : (
              <Label className="grid gap-1">
                {t("recordEnd")}
                <Input
                  key="end"
                  name="end"
                  required
                  inputMode="numeric"
                  placeholder="16:00"
                  defaultValue={initialEnd.slice(-5)}
                />
              </Label>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setMode(mode === "end" ? "duration" : "end")}
          >
            {t(mode === "end" ? "useDuration" : "useEnd")}
          </Button>
          {!entry && (
            <Label className="grid gap-1">
              {t("note")}
              <Textarea name="note" maxLength={1000} rows={2} />
            </Label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {common("cancel")}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={mutation.isPending || !date || Boolean(entry && !entry.end_at)}
            >
              {common("save")}
            </Button>
          </div>
        </form>
      )}
      {feedback && (
        <p role="alert" className="text-sm text-destructive">
          {t(feedback)}
        </p>
      )}
      {conflict && (
        <OverlapChoices
          data={data}
          zone={zone}
          range={conflict.range}
          exclude={entry?.id}
          pending={mutation.isPending}
          now={now}
          cancel={() => setConflict(undefined)}
          onApply={(range, parallelId) =>
            void save(range, {
              ...conflict.details,
              ...(parallelId ? { parallel_with_interval_id: parallelId } : {}),
            })
          }
        />
      )}
    </div>
  );
}

function OverlapChoices({
  data,
  range,
  zone,
  now,
  exclude,
  cancel,
  pending,
  onApply,
}: {
  data: TimeWorkspace;
  range: EntryRange;
  zone: string;
  now: number;
  exclude?: string;
  pending: boolean;
  cancel: () => void;
  onApply: (range: EntryRange, parallelId?: string) => void;
}) {
  const t = useTranslations("time.tracking");
  const format = useFormatter();
  const start = Date.parse(range.start_at);
  const end = Date.parse(range.end_at);
  const entries = useTimeWorkEntries(data.workspace.id, {
    memberId: data.me.id,
    from: new Date(start - 86_400_000).toISOString(),
    to: new Date(Math.min(now, end + 86_400_000)).toISOString(),
  });
  const other = (entries.data ?? []).filter(
    (entry) => entry.id !== exclude && entry.source !== "from_plan",
  );
  const matching = other.filter(
    (entry) =>
      Date.parse(entry.start_at) < end && (entry.end_at ? Date.parse(entry.end_at) : now) > start,
  );
  const options = matching.length ? trackingAlternatives(range, other, now) : undefined;
  const rangeLabel = (candidate: { start_at: string; end_at: string | null }) => {
    const start = new Date(candidate.start_at);
    const clock = trackingClock(start, zone);
    return `${format.dateTime(start, { timeZone: zone, month: "short", day: "numeric" })} · ${clock}–${trackingClock(new Date(candidate.end_at ?? now), zone)}`;
  };
  return (
    <section className="space-y-2 rounded-lg border border-amber-600/30 bg-amber-50/60 p-3 text-sm dark:bg-amber-950/30">
      <h4 className="font-semibold" role="alert">
        {t("overlapRecord")}
      </h4>
      {matching.length > 0 && (
        <ul className="space-y-1">
          {matching.map((record) => (
            <li key={record.id} className="break-words">
              {record.task_title_snapshot ?? record.session.title ?? t("noTask")} ·{" "}
              {rangeLabel(record)}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1">
        {options?.shift && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onApply(options.shift!)}
          >
            {t("shiftRange", { range: rangeLabel(options.shift) })}
          </Button>
        )}
        {options?.trim && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onApply(options.trim!)}
          >
            {t("trimRange", { range: rangeLabel(options.trim) })}
          </Button>
        )}
        {!exclude && matching.length === 1 && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => onApply(range, matching[0].id)}
          >
            {t("parallel")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={cancel}>
          {t("manualChange")}
        </Button>
      </div>
    </section>
  );
}
