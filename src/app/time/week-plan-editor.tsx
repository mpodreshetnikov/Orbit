"use client";

import React, { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  plannerDefaults,
  TimePlanError,
  useTimePlannerPreferences,
  useTimePlanMutation,
  type PlanMode,
  type PlannerPreferences,
  type TimePlan,
  type TimePlanAction,
} from "@/hooks/use-time-plans";
import { useTimeRecurringPlanTask } from "@/hooks/use-time-recurrences";
import { useTimeTasks, type TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDateTimeUtc } from "@/lib/mcp/local-day";
import { localDay } from "./task-views";
import { CalendarSlotControls } from "./calendar-slot";
import { planClock, planWeekday, shiftPlanDate } from "./week-plan-model";
import { WeekRepeatEditor } from "./week-repeat-editor";

export const plannerSelectClass =
  "h-10 w-full min-w-0 rounded-md border bg-background px-2 font-normal";

export type PlanEditorTarget = {
  date: string;
  memberId?: string;
  taskId?: string;
  plan?: TimePlan;
  startTime?: string;
  intent?: "edit" | "move";
};

type EditorProps = {
  data: TimeWorkspace;
  target: PlanEditorTarget;
  onClose: () => void;
  onSaved?: (date: string, planId?: string) => void;
  onDraftChange?: () => void;
  navigation?: { stay: () => void; discard: () => void };
  calendarEnabled?: boolean;
  onCalendarReview?: () => void;
};

export function WeekPlanEditor(props: EditorProps) {
  const { data, target, onClose, onDraftChange, navigation, calendarEnabled = false } = props;
  const [recurring, setRecurring] = useState(false);
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const tasks = useTimeTasks(data.workspace.id);
  const catalog = useTimeCatalog(data.workspace.id);
  const preferences = useTimePlannerPreferences(data.workspace.id, data.me.id);
  const plan = target.plan;
  const needsTask =
    plan?.series_id &&
    plan.kind === "task" &&
    !plan.task_id &&
    !plan.completed_at &&
    !plan.canceled_at &&
    !plan.is_read_only &&
    !plan.deleted_at;
  const occurrence = useTimeRecurringPlanTask(data.workspace.id, needsTask ? plan : undefined);
  const effective =
    occurrence.data && plan ? { ...occurrence.data, calendar: plan.calendar } : plan;
  const name = target.intent === "move" ? "move" : target.plan ? "edit" : "add";
  const pendingDetails = preferences.isPending || (needsTask && occurrence.isPending);
  const pending = tasks.isPending || catalog.isPending || pendingDetails;
  const failed = tasks.isError || catalog.isError || preferences.isError || occurrence.isError;
  if (recurring && effective)
    return (
      <WeekRepeatEditor
        data={data}
        target={{ plan: effective, date: effective.occurrence_date ?? effective.plan_date }}
        onClose={onClose}
      />
    );
  return (
    <Dialog open onOpenChange={(open) => !open && (navigation?.stay ?? onClose)()}>
      <DialogContent
        data-planner-slot-editor={onDraftChange ? "" : undefined}
        className="max-h-[90dvh] w-full overflow-y-auto motion-reduce:animate-none max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:rounded-t-2xl sm:w-[calc(100%-2rem)]"
      >
        <DialogHeader>
          <DialogTitle>{t(name)}</DialogTitle>
          <DialogDescription>{t("editorHint")}</DialogDescription>
        </DialogHeader>
        {pending && <p role="status">{common("loading")}</p>}
        {failed && (
          <div className="flex items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {t("loadError")}
            </p>
            <Button
              variant="outline"
              onClick={() => {
                void tasks.refetch();
                void catalog.refetch();
                void preferences.refetch();
                if (needsTask) void occurrence.refetch();
              }}
            >
              {common("retry")}
            </Button>
          </div>
        )}
        {tasks.data && catalog.data && !pendingDetails && !failed && (
          <PlanForm
            {...props}
            target={{ ...target, plan: effective }}
            repeatAction={
              effective?.member_id === data.me.id &&
              effective.source !== "calendar" &&
              (!effective.completed_at || effective.series_id) &&
              !effective.canceled_at
                ? {
                    label: effective.series_id ? "editFuture" : "repeat",
                    open: () => setRecurring(true),
                  }
                : undefined
            }
            tasks={tasks.data}
            catalog={catalog.data}
            preferences={preferences.data ?? plannerDefaults}
          />
        )}
        {effective && effective.member_id === data.me.id && (
          <CalendarSlotControls
            plan={effective}
            providerEnabled={calendarEnabled}
            onReview={props.onCalendarReview}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

type FormProps = EditorProps & {
  repeatAction?: { label: "editFuture" | "repeat"; open: () => void };
  tasks: NonNullable<ReturnType<typeof useTimeTasks>["data"]>;
  catalog: NonNullable<ReturnType<typeof useTimeCatalog>["data"]>;
  preferences: PlannerPreferences;
};

function PlanForm({
  data,
  target,
  onClose,
  onSaved,
  onDraftChange,
  navigation,
  repeatAction,
  tasks,
  catalog,
  preferences,
}: FormProps) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const taskText = useTranslations("time.task");
  const repeatText = useTranslations("time.repeat");
  const google = useTranslations("time.googleCalendar");
  const mutation = useTimePlanMutation(data.workspace.id);
  const { plan } = target;
  const googleReadOnly = Boolean(
    plan?.source === "calendar" && (plan.is_read_only || plan.calendar?.can_write === false),
  );
  const moving = target.intent === "move" && Boolean(plan);
  const memberId = target.memberId ?? plan?.member_id ?? data.me.id;
  const zone = plan?.time_zone ?? data.settings.time_zone ?? data.workspace.time_zone;
  const today = localDay(new Date(), zone);
  const allowedTeams = new Set(
    data.links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const teams = data.teams.filter((team) => allowedTeams.has(team.id) && !team.archived_at);
  const activeTeamIds = new Set(teams.map((team) => team.id));
  const canPlaceTask = (task: TimeTask) =>
    activeTeamIds.has(task.team_id) && !task.archived_at && !task.completed_at && !task.canceled_at;
  const [source, setSource] = useState<"existing" | "new" | "meeting">(
    plan?.kind === "meeting" ? "meeting" : "existing",
  );
  const [taskId, setTaskId] = useState(target.taskId ?? plan?.task_id ?? "");
  const [teamId, setTeamId] = useState(
    teams.find((team) => team.id === data.settings.default_team_id)?.id ?? teams[0]?.id ?? "",
  );
  const [projectId, setProjectId] = useState("");
  const [search, setSearch] = useState("");
  const [date, setDate] = useState(target.date);
  const [mode, setMode] = useState<PlanMode>(
    (plan?.time_mode as PlanMode | undefined) ?? (target.startTime ? "timed" : "date_only"),
  );
  const [startTime, setStartTime] = useState(
    target.startTime ?? (plan?.starts_at ? planClock(plan.starts_at, zone) : "09:00"),
  );
  const [duration, setDuration] = useState(plan?.duration_minutes?.toString());
  const [estimate, setEstimate] = useState(
    plan ? (plan.estimate_minutes?.toString() ?? "") : undefined,
  );
  const [title, setTitle] = useState(plan?.title ?? "");
  const [location, setLocation] = useState(plan?.location ?? "");
  const [notes, setNotes] = useState(plan?.notes ?? "");
  const [priority, setPriority] = useState(plan?.priority_override?.toString() ?? "");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<"saveError" | "stale" | "invalidTime">();
  const request = useRef<{ payload: string; id: string }>(null);

  const selected =
    source === "existing" ? tasks.tasks.find((task) => task.id === taskId) : undefined;
  const canUseSelectedTask = Boolean(selected && canPlaceTask(selected));
  const unavailableTargetTask = !plan && Boolean(target.taskId) && !canUseSelectedTask;
  const taskEstimate =
    selected &&
    tasks.teams.some((team) => team.id === selected.team_id && team.estimate_unit === "minutes")
      ? selected.estimate
      : null;
  const durationValue =
    duration ??
    (taskEstimate ? Math.min(taskEstimate, 1440) : preferences.default_slot_minutes).toString();
  const estimateValue = estimate ?? (taskEstimate ? String(taskEstimate) : "");
  const identifiers = new Map(
    tasks.identifiers
      .filter((identifier) => identifier.is_current)
      .map((identifier) => [identifier.task_id, identifier.identifier]),
  );
  const searchTerm = search.trim().toLocaleLowerCase();
  const choices = tasks.tasks.filter(
    (task) =>
      canPlaceTask(task) &&
      (task.id === taskId ||
        `${identifiers.get(task.id) ?? ""} ${task.title}`.toLocaleLowerCase().includes(searchTerm)),
  );
  const dateChanged = !plan || plan.plan_date !== date;
  const warnings =
    date && dateChanged
      ? [
          date < today && "pastWarning",
          selected?.due_date && date > selected.due_date && "dueWarning",
          !preferences.work_weekdays.includes(planWeekday(date)) && "dayOffWarning",
        ].filter((warning): warning is string => Boolean(warning))
      : [];
  const trimmedTitle = title.trim();
  const canSave =
    Boolean(plan) ||
    (source === "existing"
      ? canUseSelectedTask
      : Boolean(activeTeamIds.has(teamId) && trimmedTitle));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave || mutation.isPending) return;
    if (!googleReadOnly && mode === "timed" && !localDateTimeUtc(`${date}T${startTime}`, zone)) {
      setError("invalidTime");
      return;
    }
    if (warnings.length && !confirm) {
      setConfirm(true);
      setError(undefined);
      return;
    }

    const fields = {
      plan_date: date,
      time_mode: mode,
      start_time: mode === "timed" ? startTime : undefined,
      duration_minutes: mode === "timed" ? Number(durationValue) : null,
      estimate_minutes: mode === "date_only" && estimateValue ? Number(estimateValue) : null,
      priority_override: priority ? Number(priority) : null,
      location: location.trim() || null,
      notes: notes.trim() || null,
      title: trimmedTitle || null,
    };
    let action: TimePlanAction;
    if (plan) {
      action = {
        type: "apply",
        plan,
        change: googleReadOnly
          ? { type: "update", priority_override: fields.priority_override }
          : moving
            ? { type: "move", plan_date: date, start_time: fields.start_time }
            : { type: "update", ...fields },
      };
    } else {
      const placement = { ...fields, member_id: memberId };
      const newFields =
        source === "existing"
          ? { ...placement, kind: "task" as const, task_id: taskId }
          : source === "meeting"
            ? { ...placement, kind: "meeting" as const, team_id: teamId, title: trimmedTitle }
            : {
                ...placement,
                kind: "task" as const,
                team_id: teamId,
                title: null,
                new_task: { title: trimmedTitle, fields: { project_id: projectId || null } },
              };
      const payload = JSON.stringify(newFields);
      if (request.current?.payload !== payload)
        request.current = { payload, id: crypto.randomUUID() };
      action = { type: "create", requestId: request.current.id, fields: newFields };
    }
    setError(undefined);
    try {
      const saved = await mutation.mutateAsync(action);
      onSaved?.(date, saved && "id" in saved && typeof saved.id === "string" ? saved.id : plan?.id);
      onClose();
    } catch (failure) {
      setError(
        failure instanceof TimePlanError && failure.code === "PT409" ? "stale" : "saveError",
      );
    }
  }

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => void submit(event)}
      onChange={(event) => {
        if (!(event.target instanceof HTMLInputElement && event.target.type === "search"))
          onDraftChange?.();
        setConfirm(false);
        setError(undefined);
      }}
    >
      {unavailableTargetTask && (
        <p role="alert" className="text-sm text-destructive">
          {t("unavailableTargetTask")}
        </p>
      )}
      {googleReadOnly && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
          {google("lockedFields")}
        </p>
      )}
      {!plan && !target.taskId && (
        <Field label={t("slotType")}>
          <select
            className={plannerSelectClass}
            value={source}
            onChange={(event) => setSource(event.target.value as typeof source)}
          >
            <option value="existing">{t("existingTask")}</option>
            <option value="new">{t("newTask")}</option>
            <option value="meeting">{t("meeting")}</option>
          </select>
        </Field>
      )}
      {!plan && source === "existing" && !target.taskId && (
        <>
          <Field label={t("searchTask")}>
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </Field>
          <Field label={t("chooseTask")}>
            <select
              className={plannerSelectClass}
              value={taskId}
              onChange={(event) => {
                setTaskId(event.target.value);
                setDuration(undefined);
                setEstimate(undefined);
              }}
              required
            >
              <option value="">{t(choices.length ? "chooseTask" : "noTasks")}</option>
              {choices.map((task) => (
                <option key={task.id} value={task.id}>
                  {identifiers.get(task.id)} · {task.title}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      {(target.taskId || plan?.task_id) && selected && (
        <p className="break-words text-sm text-muted-foreground">
          {identifiers.get(selected.id)} · {selected.title}
        </p>
      )}
      {!plan && source !== "existing" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("team")}>
            <select
              className={plannerSelectClass}
              value={teamId}
              onChange={(event) => setTeamId(event.target.value)}
              required
            >
              <option value="">{t("chooseTeam")}</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </Field>
          {source === "new" && (
            <Field label={t("project")}>
              <select
                className={plannerSelectClass}
                value={projectId}
                onChange={(event) => setProjectId(event.target.value)}
              >
                <option value="">{t("noProject")}</option>
                {catalog.projects
                  .filter(
                    (project) =>
                      !project.deleted_at && !["completed", "canceled"].includes(project.status),
                  )
                  .map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
              </select>
            </Field>
          )}
        </div>
      )}
      {!moving && (
        <Field label={source === "existing" ? t("ownTitle") : t("slotTitle")}>
          <Input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={500}
            required={source !== "existing"}
            disabled={googleReadOnly}
          />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("date")}>
          <Input
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            required
            disabled={googleReadOnly}
          />
        </Field>
        {!moving && (
          <Field label={t("timeMode")}>
            <select
              className={plannerSelectClass}
              value={mode}
              disabled={googleReadOnly}
              onChange={(event) => setMode(event.target.value as PlanMode)}
            >
              <option value="date_only">{t("noTime")}</option>
              <option value="timed">{t("timed")}</option>
              <option value="all_day">{t("allDay")}</option>
            </select>
          </Field>
        )}
        {mode === "timed" && (
          <Field label={t("startTime")}>
            <Input
              type="time"
              value={startTime}
              onChange={(event) => setStartTime(event.target.value)}
              required
              disabled={googleReadOnly}
            />
          </Field>
        )}
        {!moving &&
          (mode === "timed" ? (
            <Field label={t("duration")}>
              <Input
                type="number"
                min="1"
                max={plan?.source === "calendar" ? "527040" : "1440"}
                value={durationValue}
                onChange={(event) => setDuration(event.target.value)}
                required
                disabled={googleReadOnly}
              />
            </Field>
          ) : (
            mode === "date_only" && (
              <Field label={t("estimate")}>
                <Input
                  type="number"
                  min="1"
                  max="14400"
                  value={estimateValue}
                  disabled={googleReadOnly}
                  onChange={(event) => setEstimate(event.target.value)}
                />
              </Field>
            )
          ))}
      </div>
      {moving && !googleReadOnly && (
        <div className="flex flex-wrap gap-2">
          {(
            [
              [today, "today"],
              [shiftPlanDate(today, 1), "tomorrow"],
              [shiftPlanDate(plan!.plan_date, 7), "nextWeek"],
            ] as const
          ).map(([destination, label]) => (
            <Button
              type="button"
              variant="outline"
              size="sm"
              key={label}
              onClick={() => {
                if (date !== destination) onDraftChange?.();
                setDate(destination);
                setConfirm(false);
                setError(undefined);
              }}
            >
              {t(label)}
            </Button>
          ))}
        </div>
      )}
      {!moving && (
        <details open={source === "meeting" || undefined} className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">{t("details")}</summary>
          <div className="mt-3 grid gap-3">
            <Field label={t("location")}>
              <Input
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                maxLength={2000}
                disabled={googleReadOnly}
              />
            </Field>
            <Field label={t("notes")}>
              <Textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={10000}
                disabled={googleReadOnly}
              />
            </Field>
            <Field label={t("priority")}>
              <select
                className={plannerSelectClass}
                value={priority}
                onChange={(event) => setPriority(event.target.value)}
              >
                <option value="">{t("defaultPriority")}</option>
                {[1, 2, 3, 4].map((value) => (
                  <option value={value} key={value}>
                    {taskText(`priorities.p${value}`)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </details>
      )}
      {!!warnings.length && (
        <ul
          aria-live="polite"
          className="grid gap-1 rounded-lg border border-amber-500/60 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"
        >
          {warnings.map((warning) => (
            <li key={warning}>{t(warning)}</li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
      {navigation && <p role="status">{t("navigateDraft")}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {repeatAction && !moving && (
          <Button
            type="button"
            variant="outline"
            className="mr-auto"
            disabled={mutation.isPending}
            onClick={repeatAction.open}
          >
            {repeatText(repeatAction.label)}
          </Button>
        )}
        {navigation && (
          <Button
            type="button"
            variant="outline"
            onClick={navigation.discard}
            disabled={mutation.isPending}
          >
            {t("discardDraft")}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={navigation?.stay ?? onClose}>
          {navigation ? t("stayInEditor") : common("cancel")}
        </Button>
        <Button type="submit" disabled={!canSave || mutation.isPending}>
          {confirm ? t("saveAnyway") : t(moving ? "move" : "save")}
        </Button>
      </div>
    </form>
  );
}
