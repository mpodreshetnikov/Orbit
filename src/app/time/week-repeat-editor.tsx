"use client";

import React, { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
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
import type { PlanMode, TimePlan } from "@/hooks/use-time-plans";
import {
  TimeRecurrenceError,
  useTimeRecurrenceMutation,
  useTimeRecurrencePreview,
  useTimeRecurrenceSeries,
  type RecurrenceAction,
  type RecurrenceFields,
  type RecurrenceImpact,
  type TimeRecurrenceSeries,
} from "@/hooks/use-time-recurrences";
import { useTimeTasks, type TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDateTimeUtc } from "@/lib/mcp/local-day";
import { TaskSelect } from "./task-dialog";
import { availableTaskDirections, localDay } from "./task-views";
import { planClock, planWeekday } from "./week-plan-model";
import {
  isoWeekdays,
  repeatFrequencies,
  repeatFrequency,
  repeatPresets,
  repeatRuleFields,
  repeatWeekdayLabel,
  type RepeatRuleDraft,
} from "./week-repeat-model";

export type RepeatTarget = {
  date: string;
  plan?: TimePlan;
  task?: TimeTask;
  seriesId?: string;
  action?: "end" | "pause" | "trash";
};

type EditorProps = { data: TimeWorkspace; target: RepeatTarget; onClose: () => void };

export function WeekRepeatEditor({ data, target, onClose }: EditorProps) {
  const t = useTranslations("time.repeat");
  const common = useTranslations("common");
  const seriesId = target.seriesId ?? target.plan?.series_id ?? undefined;
  const seriesQuery = useTimeRecurrenceSeries(
    data.workspace.id,
    seriesId ? data.me.id : "",
    seriesId,
  );
  const series = seriesQuery.data?.[0];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] w-full overflow-y-auto motion-reduce:animate-none max-sm:bottom-0 max-sm:top-auto max-sm:translate-y-0 max-sm:rounded-t-2xl sm:w-[calc(100%-2rem)]">
        <DialogHeader>
          <DialogTitle>{t(target.action ?? (seriesId ? "editFuture" : "create"))}</DialogTitle>
          <DialogDescription>{t(seriesId ? "futureHint" : "editorHint")}</DialogDescription>
        </DialogHeader>
        {seriesId && !series ? (
          seriesQuery.isPending ? (
            <p role="status">{common("loading")}</p>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              {t("loadError")}
            </p>
          )
        ) : series && target.action ? (
          <RecurrenceReview
            workspaceId={data.workspace.id}
            series={series}
            date={target.date}
            action={target.action}
            onClose={onClose}
          />
        ) : (
          <LoadTemplate data={data} target={target} series={series} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

function LoadTemplate({
  data,
  target,
  series,
  onClose,
}: EditorProps & { series?: TimeRecurrenceSeries }) {
  const t = useTranslations("time.repeat");
  const common = useTranslations("common");
  const catalog = useTimeCatalog(data.workspace.id);
  const tasks = useTimeTasks(data.workspace.id);
  if (catalog.isError || tasks.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("loadError")}
      </p>
    );
  if (!catalog.data || !tasks.data) return <p role="status">{common("loading")}</p>;
  return (
    <RepeatTemplate
      data={data}
      target={target}
      series={series}
      onClose={onClose}
      catalog={catalog.data}
      tasks={tasks.data}
    />
  );
}

function RepeatTemplate({
  data,
  target,
  series,
  onClose,
  catalog,
  tasks,
}: EditorProps & {
  series?: TimeRecurrenceSeries;
  catalog: NonNullable<ReturnType<typeof useTimeCatalog>["data"]>;
  tasks: NonNullable<ReturnType<typeof useTimeTasks>["data"]>;
}) {
  const t = useTranslations("time.repeat");
  const common = useTranslations("common");
  const planText = useTranslations("time.planner");
  const taskText = useTranslations("time.task");
  const mutation = useTimeRecurrenceMutation(data.workspace.id);
  const { plan } = target;
  const task = target.task ?? tasks.tasks.find((candidate) => candidate.id === plan?.task_id);
  const activeTeamIds = new Set(
    data.links.filter(({ member_id }) => member_id === data.me.id).map(({ team_id }) => team_id),
  );
  const teams = data.teams.filter((team) => activeTeamIds.has(team.id) && !team.archived_at);
  const projects = catalog.projects.filter(
    (project) => !project.deleted_at && !["completed", "canceled"].includes(project.status),
  );
  const directions = availableTaskDirections(
    catalog.directions,
    new Map(catalog.directions.map((direction) => [direction.id, direction])),
  );
  const currentZone = data.settings.time_zone ?? data.workspace.time_zone;
  const zone = series?.time_zone ?? plan?.time_zone ?? currentZone;
  const estimate =
    task && tasks.teams.some((team) => team.id === task.team_id && team.estimate_unit === "minutes")
      ? task.estimate
      : null;
  const [template, setTemplate] = useState({
    kind: (series?.kind ?? plan?.kind ?? "task") as "task" | "meeting",
    title: series?.title ?? plan?.title ?? task?.title ?? "",
    team:
      series?.team_id ??
      plan?.team_id ??
      task?.team_id ??
      teams.find(({ id }) => id === data.settings.default_team_id)?.id ??
      teams[0]?.id ??
      "",
    project: series?.project_id ?? task?.project_id ?? "",
    direction: series?.direction_id ?? task?.direction_id ?? "",
    date: target.date,
    mode: (series?.time_mode ?? plan?.time_mode ?? "date_only") as PlanMode,
    start:
      series?.start_time?.slice(0, 5) ??
      (plan?.starts_at ? planClock(plan.starts_at, zone) : "09:00"),
    duration: String(
      series?.duration_minutes ??
        plan?.duration_minutes ??
        (estimate && estimate <= 1440 ? estimate : 30),
    ),
    estimate: String(series?.estimate_minutes ?? plan?.estimate_minutes ?? estimate ?? ""),
    priority: String(series?.task_priority ?? task?.priority ?? 0),
    override: String(series?.priority_override ?? plan?.priority_override ?? ""),
    location: series?.location ?? plan?.location ?? "",
    notes: series?.notes ?? plan?.notes ?? "",
  });
  const [rule, setRule] = useState<RepeatRuleDraft>({
    preset: (series?.preset as RepeatRuleDraft["preset"]) ?? "weekly",
    frequency: (series?.frequency as RepeatRuleDraft["frequency"]) ?? "week",
    interval: series?.interval ?? 1,
    weekdays: series?.weekdays ?? [],
    monthlyPattern:
      (series?.monthly_pattern as RepeatRuleDraft["monthlyPattern"]) ?? "day_of_month",
    monthOrdinal: series?.month_ordinal ?? 1,
    monthWeekday: series?.weekdays[0] ?? planWeekday(target.date),
    end: (series?.end_kind as RepeatRuleDraft["end"]) ?? "never",
    endDate: series?.end_date ?? "",
    endCount: series?.end_count ?? 5,
  });
  const [endingEdited, setEndingEdited] = useState(false);
  const [review, setReview] = useState<RecurrenceFields>();
  const [error, setError] = useState<"saveError" | "invalidTime">();
  const request = useRef<{ payload: string; id: string }>(null);
  const projectDirections = directions.filter(
    (direction) => direction.projectId === template.project,
  );
  const unavailableTeam = !teams.some((team) => team.id === template.team);
  const unavailableProject =
    template.kind === "task" &&
    Boolean(template.project) &&
    !projects.some((project) => project.id === template.project);
  const unavailableDirection =
    template.kind === "task" &&
    Boolean(template.direction) &&
    !projectDirections.some((direction) => direction.id === template.direction);
  const unavailablePlacement = unavailableTeam || unavailableProject || unavailableDirection;
  const canChooseTeam = !series && !plan && !task;
  const feedback = unavailablePlacement
    ? t(unavailableTeam && !canChooseTeam ? "unavailableInheritedTeam" : "unavailablePlacement")
    : error && t(error);

  function update(patch: Partial<typeof template>) {
    setTemplate((current) => ({ ...current, ...patch }));
    setReview(undefined);
    setError(undefined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!template.title.trim() || unavailablePlacement || mutation.isPending) return;
    if (
      template.mode === "timed" &&
      !localDateTimeUtc(`${template.date}T${template.start}`, zone)
    ) {
      setError("invalidTime");
      return;
    }
    const { end_kind, end_date, end_count, ...cadence } = repeatRuleFields(rule, template.date);
    const fields = {
      title: template.title.trim(),
      project_id: template.kind === "task" ? template.project || null : null,
      direction_id: template.kind === "task" ? template.direction || null : null,
      time_mode: template.mode,
      start_time: template.mode === "timed" ? template.start : null,
      duration_minutes: template.mode === "timed" ? Number(template.duration) : null,
      estimate_minutes:
        template.mode === "date_only" && template.estimate ? Number(template.estimate) : null,
      task_priority: template.kind === "task" ? Number(template.priority) : 0,
      priority_override: template.override ? Number(template.override) : null,
      location: template.location.trim() || null,
      notes: template.notes.trim() || null,
      ...cadence,
      ...(!series || endingEdited ? { end_kind, end_date, end_count } : {}),
    };
    if (series) {
      setReview(fields);
      return;
    }
    const create = {
      ...fields,
      kind: template.kind,
      team_id: template.team,
      anchor_date: template.date,
      from_plan_id: plan?.id,
      from_task_id: plan ? undefined : task?.id,
    };
    const payload = JSON.stringify(create);
    if (request.current?.payload !== payload)
      request.current = { payload, id: crypto.randomUUID() };
    setError(undefined);
    try {
      await mutation.mutateAsync({ type: "create", requestId: request.current.id, fields: create });
      onClose();
    } catch {
      setError("saveError");
    }
  }

  if (series && review && !unavailablePlacement)
    return (
      <RecurrenceReview
        workspaceId={data.workspace.id}
        series={series}
        date={target.date}
        action="split"
        fields={review}
        onBack={() => setReview(undefined)}
        onClose={onClose}
      />
    );
  return (
    <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
      {zone !== currentZone && (
        <p className="rounded-lg border border-amber-500/60 bg-amber-50 p-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          {t("zoneWarning", { zone })}
        </p>
      )}
      <Field label={planText("slotTitle")}>
        <Input
          value={template.title}
          onChange={(event) => update({ title: event.target.value })}
          maxLength={500}
          required
        />
      </Field>
      {canChooseTeam && (
        <div className="grid grid-cols-2 gap-3">
          <TaskSelect
            label={planText("slotType")}
            value={template.kind}
            onChange={(event) => update({ kind: event.target.value as typeof template.kind })}
          >
            <option value="task">{planText("newTask")}</option>
            <option value="meeting">{planText("meeting")}</option>
          </TaskSelect>
          <TaskSelect
            label={planText("team")}
            value={template.team}
            onChange={(event) => update({ team: event.target.value })}
            required
          >
            <option value="">{planText("chooseTeam")}</option>
            {template.team && unavailableTeam && (
              <option value={template.team} disabled>
                {t("unavailableTeam")}
              </option>
            )}
            {teams.map((team) => (
              <option value={team.id} key={team.id}>
                {team.name}
              </option>
            ))}
          </TaskSelect>
        </div>
      )}
      {template.kind === "task" && (
        <div className="grid grid-cols-2 gap-3">
          <TaskSelect
            label={planText("project")}
            value={template.project}
            onChange={(event) => update({ project: event.target.value, direction: "" })}
          >
            <option value="">{planText("noProject")}</option>
            {unavailableProject && (
              <option value={template.project} disabled>
                {taskText("unavailableProject")}
              </option>
            )}
            {projects.map((project) => (
              <option value={project.id} key={project.id}>
                {project.name}
              </option>
            ))}
          </TaskSelect>
          <TaskSelect
            label={taskText("direction")}
            value={template.direction}
            onChange={(event) => update({ direction: event.target.value })}
            disabled={!template.project || unavailableProject}
          >
            <option value="">{taskText("noDirection")}</option>
            {unavailableDirection && (
              <option value={template.direction} disabled>
                {taskText("unavailableDirection")}
              </option>
            )}
            {projectDirections.map((direction) => (
              <option key={direction.id} value={direction.id}>
                {direction.name}
              </option>
            ))}
          </TaskSelect>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("startsOn")}>
          <Input
            type="date"
            readOnly={Boolean(series || plan)}
            value={template.date}
            onChange={(event) => update({ date: event.target.value })}
            required
          />
        </Field>
        <TaskSelect
          label={planText("timeMode")}
          value={template.mode}
          onChange={(event) => update({ mode: event.target.value as PlanMode })}
        >
          <option value="date_only">{planText("noTime")}</option>
          <option value="timed">{planText("timed")}</option>
          <option value="all_day">{planText("allDay")}</option>
        </TaskSelect>
        {template.mode === "timed" ? (
          <>
            <Field label={planText("startTime")}>
              <Input
                type="time"
                required
                value={template.start}
                onChange={(event) => update({ start: event.target.value })}
              />
            </Field>
            <Field label={planText("duration")}>
              <Input
                type="number"
                min="1"
                max="1440"
                required
                value={template.duration}
                onChange={(event) => update({ duration: event.target.value })}
              />
            </Field>
          </>
        ) : (
          template.mode === "date_only" && (
            <Field label={planText("estimate")}>
              <Input
                type="number"
                min="1"
                max="14400"
                value={template.estimate}
                onChange={(event) => update({ estimate: event.target.value })}
              />
            </Field>
          )
        )}
      </div>
      <RuleFields
        rule={rule}
        date={template.date}
        change={(patch) => {
          if ("end" in patch || "endDate" in patch || "endCount" in patch) setEndingEdited(true);
          setRule((current) => ({ ...current, ...patch }));
        }}
      />
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer text-sm font-medium">{planText("details")}</summary>
        <div className="mt-3 grid gap-3">
          <Field label={planText("location")}>
            <Input
              maxLength={2000}
              value={template.location}
              onChange={(event) => update({ location: event.target.value })}
            />
          </Field>
          <Field label={planText("notes")}>
            <Textarea
              maxLength={10000}
              value={template.notes}
              onChange={(event) => update({ notes: event.target.value })}
            />
          </Field>
          {template.kind === "task" && (
            <TaskSelect
              label={taskText("priority")}
              value={template.priority}
              onChange={(event) => update({ priority: event.target.value })}
            >
              {[0, 1, 2, 3, 4].map((priority) => (
                <option key={priority} value={priority}>
                  {taskText(`priorities.p${priority}`)}
                </option>
              ))}
            </TaskSelect>
          )}
          <TaskSelect
            label={planText("priority")}
            value={template.override}
            onChange={(event) => update({ override: event.target.value })}
          >
            <option value="">{planText("defaultPriority")}</option>
            {[1, 2, 3, 4].map((priority) => (
              <option key={priority} value={priority}>
                {taskText(`priorities.p${priority}`)}
              </option>
            ))}
          </TaskSelect>
        </div>
      </details>
      {feedback && (
        <p role="alert" className="text-sm text-destructive">
          {feedback}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>
          {common("cancel")}
        </Button>
        <Button type="submit" disabled={unavailablePlacement || mutation.isPending}>
          {t(series ? "review" : "create")}
        </Button>
      </div>
    </form>
  );
}

function RuleFields({
  rule,
  date,
  change,
}: {
  rule: RepeatRuleDraft;
  date: string;
  change: (patch: Partial<RepeatRuleDraft>) => void;
}) {
  const t = useTranslations("time.repeat");
  const locale = useLocale();
  const frequency = repeatFrequency(rule);
  const weekdays = rule.weekdays.length ? rule.weekdays : [planWeekday(date)];
  return (
    <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3">
      <legend className="px-1 text-sm font-semibold">{t("rule")}</legend>
      <TaskSelect
        label={t("preset")}
        value={rule.preset}
        onChange={(event) => change({ preset: event.target.value as RepeatRuleDraft["preset"] })}
      >
        {repeatPresets.map((preset) => (
          <option key={preset} value={preset}>
            {t(`presets.${preset}`)}
          </option>
        ))}
      </TaskSelect>
      {rule.preset === "custom" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("interval")}>
            <Input
              type="number"
              min="1"
              max="99"
              value={rule.interval || ""}
              onChange={(event) => change({ interval: Number(event.target.value) })}
              required
            />
          </Field>
          <TaskSelect
            label={t("frequency")}
            value={rule.frequency}
            onChange={(event) =>
              change({ frequency: event.target.value as RepeatRuleDraft["frequency"] })
            }
          >
            {repeatFrequencies.map((value) => (
              <option value={value} key={value}>
                {t(`frequencies.${value}`)}
              </option>
            ))}
          </TaskSelect>
        </div>
      )}
      {frequency === "week" && rule.preset !== "weekdays" && (
        <fieldset className="flex flex-wrap gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("weekdays")}</legend>
          {isoWeekdays.map((day) => (
            <Button
              key={day}
              size="sm"
              type="button"
              variant={weekdays.includes(day) ? "secondary" : "outline"}
              aria-label={repeatWeekdayLabel(day, locale, "long")}
              aria-pressed={weekdays.includes(day)}
              onClick={() => {
                if (weekdays.includes(day) && weekdays.length === 1) return;
                change({
                  weekdays: weekdays.includes(day)
                    ? weekdays.filter((value) => value !== day)
                    : [...weekdays, day],
                });
              }}
            >
              {repeatWeekdayLabel(day, locale)}
            </Button>
          ))}
        </fieldset>
      )}
      {frequency === "month" && (
        <>
          <TaskSelect
            label={t("monthPattern")}
            value={rule.monthlyPattern}
            onChange={(event) =>
              change({ monthlyPattern: event.target.value as RepeatRuleDraft["monthlyPattern"] })
            }
          >
            <option value="day_of_month">{t("monthDate", { day: Number(date.slice(8)) })}</option>
            <option value="weekday_ordinal">{t("monthWeekday")}</option>
          </TaskSelect>
          {rule.monthlyPattern === "weekday_ordinal" && (
            <div className="grid grid-cols-2 gap-3">
              <TaskSelect
                label={t("ordinal")}
                value={rule.monthOrdinal}
                onChange={(event) => change({ monthOrdinal: Number(event.target.value) })}
              >
                {[1, 2, 3, 4, 5].map((index) => (
                  <option key={index} value={index}>
                    {t(`ordinals.n${index}`)}
                  </option>
                ))}
              </TaskSelect>
              <TaskSelect
                label={t("weekday")}
                value={rule.monthWeekday}
                onChange={(event) => change({ monthWeekday: Number(event.target.value) })}
              >
                {isoWeekdays.map((day) => (
                  <option key={day} value={day}>
                    {repeatWeekdayLabel(day, locale, "long")}
                  </option>
                ))}
              </TaskSelect>
            </div>
          )}
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <TaskSelect
          label={t("ending")}
          value={rule.end}
          onChange={(event) => change({ end: event.target.value as RepeatRuleDraft["end"] })}
        >
          <option value="never">{t("never")}</option>
          <option value="on">{t("endOn")}</option>
          <option value="after">{t("endAfter")}</option>
        </TaskSelect>
        {rule.end === "on" && (
          <Field label={t("endOn")}>
            <Input
              type="date"
              min={date}
              value={rule.endDate}
              onChange={(event) => change({ endDate: event.target.value })}
              required
            />
          </Field>
        )}
        {rule.end === "after" && (
          <Field label={t("endCount")}>
            <Input
              type="number"
              min="1"
              max="1000000"
              value={rule.endCount || ""}
              onChange={(event) => change({ endCount: Number(event.target.value) })}
              required
            />
          </Field>
        )}
      </div>
    </fieldset>
  );
}

function RecurrenceReview({
  workspaceId,
  series,
  date,
  action,
  fields,
  onBack,
  onClose,
}: {
  workspaceId: string;
  series: TimeRecurrenceSeries;
  date: string;
  action: "split" | "end" | "pause" | "trash";
  fields?: RecurrenceFields;
  onBack?: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("time.repeat");
  const common = useTranslations("common");
  const [reset, setReset] = useState(false);
  const [error, setError] = useState<"saveError" | "stale">();
  const {
    mutate: preview,
    data: impact,
    variables,
    isPending,
    isError,
    isSuccess,
  } = useTimeRecurrencePreview(workspaceId);
  const mutation = useTimeRecurrenceMutation(workspaceId);
  const previewDate =
    action === "pause" || action === "trash" ? localDay(new Date(), series.time_zone) : date;
  const reviewed =
    isSuccess &&
    variables.seriesId === series.id &&
    variables.occurrenceDate === previewDate &&
    variables.reset === reset
      ? impact
      : undefined;
  useEffect(
    () => preview({ seriesId: series.id, occurrenceDate: previewDate, reset }),
    [series.id, previewDate, reset, preview],
  );

  function apply(impact: RecurrenceImpact) {
    setError(undefined);
    const change: Extract<RecurrenceAction, { type: "apply" }>["change"] =
      action === "split" || action === "end"
        ? { type: action, occurrence_date: date, reset_exceptions: reset, fields }
        : { type: action };
    void mutation
      .mutateAsync({
        type: "apply",
        series: { id: series.id, revision: impact.revision },
        change,
      })
      .then(onClose)
      .catch((failure) => {
        setError(
          failure instanceof TimeRecurrenceError && failure.code === "PT409"
            ? "stale"
            : "saveError",
        );
      });
  }

  return (
    <div className="grid gap-3">
      <p className="break-words font-medium">{series.title}</p>
      {(action === "split" || action === "end") && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={reset}
            onChange={(event) => {
              setReset(event.target.checked);
              setError(undefined);
            }}
          />
          {t("resetExceptions")}
        </label>
      )}
      <div aria-live="polite" className="rounded-lg border p-3 text-sm">
        {isPending && <p>{common("loading")}</p>}
        {isError && (
          <p role="alert" className="text-destructive">
            {t("previewError")}
          </p>
        )}
        {reviewed && (
          <>
            <p>{t("impact", { count: reviewed.affected_count })}</p>
            <p>{t("keepImpact", { count: reviewed.preserved_exceptions })}</p>
          </>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(error)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={mutation.isPending} onClick={onBack ?? onClose}>
          {onBack ? t("back") : common("cancel")}
        </Button>
        {isError && (
          <Button
            variant="outline"
            onClick={() => preview({ seriesId: series.id, occurrenceDate: previewDate, reset })}
          >
            {common("retry")}
          </Button>
        )}
        <Button
          variant={action === "end" || action === "trash" ? "destructive" : "default"}
          disabled={!reviewed || mutation.isPending}
          onClick={reviewed && (() => apply(reviewed))}
        >
          {t(action === "split" ? "saveFuture" : action)}
        </Button>
      </div>
    </div>
  );
}
