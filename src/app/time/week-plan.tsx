"use client";

import React, { useState, useSyncExternalStore, type DragEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  List,
  Plus,
  Repeat2,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  plannerDefaults,
  TimePlanError,
  useTimePlannerPreferences,
  useTimePlanMutation,
  useTimePlans,
  type PlannerAgenda,
  type PlannerSort,
  type TimePlan,
  type TimePlanAction,
} from "@/hooks/use-time-plans";
import { useTimeRecurrenceBackfill } from "@/hooks/use-time-recurrences";
import { useTimePlannerMemberZone } from "@/hooks/use-time-planner-member-zone";
import { useTimeTasks } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { localDay } from "./task-views";
import { PlanDayList, PlanDayLoad, type PlanCommand } from "./week-plan-day";
import { WeekPlanEditor, plannerSelectClass, type PlanEditorTarget } from "./week-plan-editor";
import { PlanWeekGrid } from "./week-plan-grid";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";
import { WeekRepeatList } from "./week-repeat-list";
import {
  makePlanSlots,
  planTotals,
  planWeekday,
  shiftPlanDate,
  sortPlanSlots,
  weekDates,
  type PlanSlot,
} from "./week-plan-model";

const compactQuery = "(max-width: 639px) and (orientation: portrait)";
const compact = () => window.matchMedia?.(compactQuery).matches ?? false;
const notCompact = () => false;
function watchCompact(update: () => void) {
  const query = window.matchMedia?.(compactQuery);
  query?.addEventListener("change", update);
  return () => query?.removeEventListener("change", update);
}

const sorts = ["manual", "project", "priority", "time"] as const;

export function WeekPlanner({
  data,
  initialDate,
  initialPlanId,
}: {
  data: TimeWorkspace;
  initialDate?: string;
  initialPlanId?: string;
}) {
  const t = useTranslations("time.planner");
  const repeatText = useTranslations("time.repeat");
  const common = useTranslations("common");
  const locale = useLocale();
  const narrow = useSyncExternalStore(watchCompact, compact, notCompact);
  const myZone = data.settings.time_zone ?? data.workspace.time_zone;
  const [selected, setSelected] = useState(() => initialDate ?? localDay(new Date(), myZone));
  const [memberId, setMemberId] = useState(data.me.id);
  const [editor, setEditor] = useState<PlanEditorTarget>();
  const [dismissedLink, setDismissedLink] = useState(false);
  const [settings, setSettings] = useState(false);
  const [repeats, setRepeats] = useState(false);
  const [repeat, setRepeat] = useState<RepeatTarget>();
  const [trash, setTrash] = useState(false);
  const [source, setSource] = useState("all");
  const [projectId, setProjectId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [view, setView] = useState<PlannerAgenda>();
  const [notice, setNotice] = useState<"saveError" | "stale" | "removed">();
  const days = weekDates(selected);
  const week = { memberId, from: days[0], to: days[6] };
  const own = memberId === data.me.id;
  const workspaceId = data.workspace.id;
  const memberZone = useTimePlannerMemberZone(workspaceId, own ? undefined : memberId);
  const today = localDay(new Date(), memberZone.data ?? myZone);
  const lastBackfill = shiftPlanDate(today, 366);
  const through =
    own && week.to > shiftPlanDate(today, 90) && week.from <= lastBackfill
      ? week.to < lastBackfill
        ? week.to
        : lastBackfill
      : undefined;
  const backfill = useTimeRecurrenceBackfill(workspaceId, through);
  const plans = useTimePlans(workspaceId, week);
  const preferenceQuery = useTimePlannerPreferences(workspaceId, data.me.id);
  const preferences = preferenceQuery.data ?? plannerDefaults;
  const tasks = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimePlanMutation(workspaceId);
  const sorted = sortPlanSlots(
    makePlanSlots(plans.data ?? [], data, tasks.data, catalog.data),
    preferences.planner_sort,
    locale,
  );
  const linkedSlot =
    !dismissedLink && initialPlanId
      ? sorted.find((slot) => slot.plan.id === initialPlanId && slot.editable)
      : undefined;
  const editorTarget: PlanEditorTarget | undefined =
    editor ?? (linkedSlot && { date: linkedSlot.plan.plan_date, plan: linkedSlot.plan });
  const slots = sorted.filter(
    ({ plan, task }) =>
      (source === "all" || plan.source === source) &&
      (!teamId || plan.team_id === teamId) &&
      (!projectId || task?.project_id === projectId),
  );
  const hasCalendar = sorted.some(({ plan }) => plan.source === "calendar");
  const activeFilters =
    Number(!own) +
    Number(Boolean(teamId)) +
    Number(Boolean(projectId)) +
    Number(source !== "all") +
    Number(preferences.planner_sort !== "manual");
  const active = slots.filter(({ plan }) => plan.plan_date === selected);
  const totals = planTotals(slots.map(({ plan }) => plan));
  const agenda = view ?? (narrow ? "by_day" : preferences.planner_agenda);
  const formatter = new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const range = formatter.formatRange(
    new Date(`${days[0]}T00:00:00Z`),
    new Date(`${days[6]}T00:00:00Z`),
  );
  const canAdd = own && ["member", "admin", "owner"].includes(data.me.role);
  const loading =
    plans.isPending || tasks.isPending || catalog.isPending || preferenceQuery.isPending;
  const failed = plans.isError || tasks.isError || catalog.isError || preferenceQuery.isError;

  async function save(action: TimePlanAction) {
    setNotice(undefined);
    try {
      await mutation.mutateAsync(action);
      if (action.type === "apply" && action.change.type === "trash") setNotice("removed");
      return true;
    } catch (error) {
      setNotice(error instanceof TimePlanError && error.code === "PT409" ? "stale" : "saveError");
      return false;
    }
  }

  function act(plan: TimePlan, command: PlanCommand) {
    void save({ type: "apply", plan, change: { type: command } });
  }

  function reorder(plan: TimePlan, by: -1 | 1) {
    const list = active.filter((slot) => slot.editable).map((slot) => slot.plan);
    const index = list.findIndex(({ id }) => id === plan.id);
    const neighbor = list[index + by];
    if (!neighbor) return;
    [list[index], list[index + by]] = [neighbor, plan];
    void save({ type: "reorder", memberId: plan.member_id, date: plan.plan_date, plans: list });
  }

  function drag(event: DragEvent, slot: PlanSlot) {
    if (!slot.editable || mutation.isPending) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-orbit-plan", slot.plan.id);
  }

  function drop(event: DragEvent, date: string) {
    const slot = sorted.find(
      ({ plan }) => plan.id === event.dataTransfer.getData("application/x-orbit-plan"),
    );
    if (!slot?.editable || mutation.isPending || slot.plan.plan_date === date) return;
    event.preventDefault();
    if (
      date < today ||
      (slot.task?.due_date && date > slot.task.due_date) ||
      !preferences.work_weekdays.includes(planWeekday(date))
    ) {
      setEditor({ date, plan: slot.plan, intent: "move" });
    } else {
      void save({ type: "apply", plan: slot.plan, change: { type: "move", plan_date: date } });
    }
  }

  return (
    <section className="min-w-0 space-y-3" aria-label={t("heading")}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">{t("heading")}</h2>
          <p aria-live="polite" className="text-sm capitalize text-muted-foreground">
            {range}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAdd && (
            <Button
              variant="outline"
              size="icon"
              aria-label={repeatText("heading")}
              onClick={() => setRepeats(true)}
            >
              <Repeat2 aria-hidden />
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            aria-label={t("settings")}
            onClick={() => setSettings(true)}
          >
            <Settings2 aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label={t("trash")}
            onClick={() => setTrash(true)}
          >
            <Trash2 aria-hidden />
          </Button>
          {canAdd && (
            <Button onClick={() => setEditor({ date: selected })}>
              <Plus aria-hidden />
              {t("add")}
            </Button>
          )}
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border bg-card p-2">
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label={t("weekNavigation")}
        >
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("previousWeek")}
            onClick={() => setSelected(shiftPlanDate(selected, -7))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSelected(today)}>
            {t("currentWeek")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setSelected(shiftPlanDate(today, 7))}>
            {t("nextWeek")}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("followingWeek")}
            onClick={() => setSelected(shiftPlanDate(selected, 7))}
          >
            <ChevronRight aria-hidden />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-muted p-0.5" role="group" aria-label={t("agenda")}>
            {(
              [
                ["week_grid", "week", CalendarDays],
                ["by_day", "byDays", List],
              ] as const
            ).map(([value, name, Icon]) => (
              <Button
                key={value}
                variant={agenda === value ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={agenda === value}
                disabled={mutation.isPending}
                onClick={() => {
                  setView(value);
                  if (value !== preferences.planner_agenda)
                    void save({ type: "preferences", patch: { planner_agenda: value } });
                }}
              >
                <Icon aria-hidden />
                {t(name)}
              </Button>
            ))}
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant={activeFilters ? "secondary" : "outline"} size="sm">
                <SlidersHorizontal aria-hidden />
                {t("filters")}
                {activeFilters > 0 && ` · ${activeFilters}`}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid max-w-[calc(100vw-1.5rem)] gap-2">
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={memberId}
                aria-label={t("person")}
                onChange={(event) => setMemberId(event.target.value)}
              >
                {data.members
                  .filter((member) => member.status === "active" && member.kind === "human")
                  .map((member) => (
                    <option value={member.id} key={member.id}>
                      {member.id === data.me.id ? t("myPlanner") : member.display_name}
                    </option>
                  ))}
              </select>
              {(hasCalendar || source !== "all") && (
                <select
                  className={cn(plannerSelectClass, "text-sm")}
                  value={source}
                  aria-label={t("source")}
                  onChange={(event) => setSource(event.target.value)}
                >
                  <option value="all">{t("allSources")}</option>
                  <option value="native">{t("internal")}</option>
                  <option value="calendar">{t("calendar")}</option>
                </select>
              )}
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={teamId}
                aria-label={t("team")}
                onChange={(event) => setTeamId(event.target.value)}
              >
                <option value="">{t("allTeams")}</option>
                {data.teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={projectId}
                aria-label={t("project")}
                onChange={(event) => setProjectId(event.target.value)}
              >
                <option value="">{t("allProjects")}</option>
                {catalog.data?.projects
                  .filter((project) => !project.deleted_at)
                  .map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
              </select>
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={preferences.planner_sort}
                aria-label={t("sort")}
                disabled={mutation.isPending}
                onChange={(event) =>
                  void save({
                    type: "preferences",
                    patch: { planner_sort: event.target.value as PlannerSort },
                  })
                }
              >
                {sorts.map((sort) => (
                  <option key={sort} value={sort}>
                    {t(`sorts.${sort}`)}
                  </option>
                ))}
              </select>
            </PopoverContent>
          </Popover>
        </div>
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm tabular-nums"
          role="status"
        >
          <span className="font-medium">{t("weekProgress", totals)}</span>
          <span className="text-muted-foreground">{t("minutes", { count: totals.minutes })}</span>
          {totals.unestimated > 0 && (
            <span className="text-muted-foreground">
              {t("unestimated", { count: totals.unestimated })}
            </span>
          )}
        </div>
      </div>
      {backfill.isError && (
        <p role="alert" className="text-sm text-destructive">
          {repeatText("backfillError")}
        </p>
      )}
      {notice && (
        <p
          role={notice === "removed" ? "status" : "alert"}
          className={cn("text-sm", notice !== "removed" && "text-destructive")}
        >
          {t(notice)}
        </p>
      )}
      {loading && (
        <p role="status" className="py-8 text-center text-muted-foreground">
          {common("loading")}
        </p>
      )}
      {failed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button
            variant="outline"
            onClick={() =>
              void Promise.all([
                plans.refetch(),
                tasks.refetch(),
                catalog.refetch(),
                preferenceQuery.refetch(),
              ])
            }
          >
            {common("retry")}
          </Button>
        </div>
      )}
      {!loading &&
        !failed &&
        (agenda === "week_grid" ? (
          <PlanWeekGrid
            days={days}
            today={today}
            slots={slots}
            goal={own ? preferences.goal_minutes : undefined}
            onOpen={setEditor}
            onAction={act}
            onRepeat={own ? setRepeat : undefined}
            canAdd={canAdd}
            onDrop={drop}
            onDragStart={drag}
            pending={mutation.isPending}
          />
        ) : (
          <div className="rounded-xl border bg-card">
            <div
              className="grid grid-cols-7 border-b p-1.5 sm:p-2"
              role="group"
              aria-label={t("days")}
            >
              {days.map((date) => (
                <button
                  key={date}
                  type="button"
                  aria-pressed={selected === date}
                  aria-current={date === today ? "date" : undefined}
                  aria-label={formatter.format(new Date(`${date}T00:00:00Z`))}
                  onClick={() => setSelected(date)}
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes("application/x-orbit-plan"))
                      event.preventDefault();
                  }}
                  onDrop={(event) => drop(event, date)}
                  className={cn(
                    "grid min-h-12 place-items-center rounded-lg px-0.5 py-1 text-xs capitalize hover:bg-muted",
                    selected === date &&
                      "bg-teal-100 text-teal-950 hover:bg-teal-100 dark:bg-teal-950 dark:text-teal-100",
                  )}
                >
                  {dayFormat.format(new Date(`${date}T00:00:00Z`))}
                  <span className="text-base font-semibold tabular-nums">
                    {Number(date.slice(8))}
                  </span>
                </button>
              ))}
            </div>
            <div className="grid gap-3 p-3 sm:p-4">
              <PlanDayLoad
                plans={active.map(({ plan }) => plan)}
                goal={own ? preferences.goal_minutes : undefined}
              />
              <PlanDayList
                slots={active}
                onOpen={setEditor}
                onAction={act}
                onRepeat={own ? setRepeat : undefined}
                onDragStart={drag}
                onReorder={preferences.planner_sort === "manual" ? reorder : undefined}
                pending={mutation.isPending}
              />
            </div>
          </div>
        ))}
      {editorTarget && (
        <WeekPlanEditor
          key={`${editorTarget.plan?.id ?? editorTarget.taskId ?? "new"}:${editorTarget.date}:${editorTarget.intent ?? "edit"}`}
          data={data}
          target={editorTarget}
          onClose={() => {
            setEditor(undefined);
            setDismissedLink(true);
          }}
          onSaved={setSelected}
        />
      )}
      {repeat && (
        <WeekRepeatEditor data={data} target={repeat} onClose={() => setRepeat(undefined)} />
      )}
      {repeats && <WeekRepeatList data={data} today={today} onClose={() => setRepeats(false)} />}
      {settings && (
        <PlannerSettings
          goal={preferences.goal_minutes}
          busy={mutation.isPending}
          error={notice === "saveError" || notice === "stale"}
          onClose={() => setSettings(false)}
          onSave={async (goal) => {
            if (await save({ type: "preferences", patch: { goal_minutes: goal } }))
              setSettings(false);
          }}
        />
      )}
      {trash && <PlannerTrash data={data} week={week} onClose={() => setTrash(false)} />}
    </section>
  );
}

function PlannerSettings({
  goal,
  busy,
  error,
  onClose,
  onSave,
}: {
  goal: number;
  busy: boolean;
  error: boolean;
  onClose: () => void;
  onSave: (goal: number) => void;
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const [minutes, setMinutes] = useState(String(goal));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-1.5rem)] rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("settings")}</DialogTitle>
          <DialogDescription>{t("settingsHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSave(Number(minutes));
          }}
        >
          <label className="grid gap-2 text-sm font-medium">
            {t("dayGoalMinutes")}
            <Input
              type="number"
              min="60"
              max="960"
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              required
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t("saveError")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={onClose}>
              {common("cancel")}
            </Button>
            <Button disabled={busy}>{t("save")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PlannerTrash({
  data,
  week,
  onClose,
}: {
  data: TimeWorkspace;
  week: { memberId: string; from: string; to: string };
  onClose: () => void;
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const workspaceId = data.workspace.id;
  const plans = useTimePlans(workspaceId, { ...week, trash: true });
  const tasks = useTimeTasks(workspaceId);
  const mutation = useTimePlanMutation(workspaceId);
  const [error, setError] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("trash")}</DialogTitle>
          <DialogDescription>{t("trashHint")}</DialogDescription>
        </DialogHeader>
        {(plans.isPending || tasks.isPending) && <p role="status">{common("loading")}</p>}
        {(error || plans.isError || tasks.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {t(error ? "saveError" : "loadError")}
          </p>
        )}
        {plans.data &&
          tasks.data &&
          (!plans.data.length ? (
            <p className="text-sm text-muted-foreground">{t("emptyTrash")}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {makePlanSlots(plans.data, data, tasks.data).map(({ plan, title, editable }) => (
                <li className="flex items-center justify-between gap-2 p-2 text-sm" key={plan.id}>
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{title ?? t("taskSlot")}</p>
                    <time dateTime={plan.plan_date} className="text-xs text-muted-foreground">
                      {plan.plan_date}
                    </time>
                  </div>
                  {editable && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={mutation.isPending}
                      onClick={() => {
                        setError(false);
                        mutation.mutate(
                          { type: "apply", plan, change: { type: "restore" } },
                          { onError: () => setError(true) },
                        );
                      }}
                    >
                      {t("restore")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ))}
      </DialogContent>
    </Dialog>
  );
}
