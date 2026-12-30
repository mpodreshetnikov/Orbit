"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { CalendarClock, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import { useTimePlans } from "@/hooks/use-time-plans";
import { useTimeTasks, useTimeTaskMutation, type TimeTask } from "@/hooks/use-time-tasks";
import type { TrackingTarget, TrackingTimerAction } from "@/hooks/use-time-tracking";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDay, taskIdentifier } from "./task-views";

const selectClass = "h-9 min-w-0 w-full rounded-md border bg-background px-2 text-sm";
export type TimerChoiceMode = "start" | "switch" | "add_parallel";
type TimerChoice = Extract<TrackingTimerAction, { type: TimerChoiceMode }>;

export function TrackingPicker({
  data,
  mode,
  target,
  pending,
  submit,
  close,
}: {
  data: TimeWorkspace;
  mode: TimerChoiceMode;
  target?: TrackingTarget;
  pending: boolean;
  submit: (choice: TimerChoice) => Promise<boolean>;
  close: () => void;
}) {
  const t = useTranslations("time.tracking");
  const common = useTranslations("common");
  const { workspace, me, settings } = data;
  const zone = settings.time_zone ?? workspace.time_zone;
  const today = localDay(new Date(), zone);
  const plans = useTimePlans(workspace.id, {
    memberId: me.id,
    from: today,
    to: today,
    openOnly: true,
  });
  const taskQuery = useTimeTasks(workspace.id);
  const catalog = useTimeCatalog(workspace.id);
  const createTask = useTimeTaskMutation(workspace.id);
  const teams = data.teams.filter(
    (team) =>
      !team.archived_at &&
      data.links.some((link) => link.member_id === me.id && link.team_id === team.id),
  );
  const [selected, setSelected] = useState(
    target?.planId
      ? `plan:${target.planId}`
      : target?.taskId
        ? `task:${target.taskId}`
        : mode === "start"
          ? "none"
          : "",
  );
  const [teamFilter, setTeamFilter] = useState("");
  const [showClosed, setShowClosed] = useState(Boolean(target?.taskId));
  const [search, setSearch] = useState("");
  const [newTeamId, setNewTeamId] = useState(settings.default_team_id ?? teams[0]?.id ?? "");
  const [newProjectId, setNewProjectId] = useState("");
  const [created, setCreated] = useState<string>();
  const [requestId, setRequestId] = useState<string>();
  const joined = new Map(teams.map((team) => [team.id, team.key]));
  const tasks = (taskQuery.data?.tasks ?? []).filter(
    (task) => joined.has(task.team_id) && !task.archived_at,
  );
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  const availablePlans = (plans.data ?? []).filter((plan) => joined.has(plan.team_id));
  const query = search.trim().toLocaleLowerCase();
  const closed = (task?: TimeTask) => Boolean(task?.completed_at || task?.canceled_at);
  const taskLabel = (task: TimeTask) =>
    `${taskIdentifier(task, joined.get(task.team_id))} · ${task.title}`;
  const selectedTask = tasksById.get(selected.replace(/^task:/, ""));
  const selectedPlanId = selected.startsWith("plan:") ? selected.slice(5) : undefined;
  const selectedPlan = availablePlans.find((plan) => plan.id === selectedPlanId);
  const linkedPlans = selectedTask
    ? availablePlans.filter((plan) => plan.task_id === selectedTask.id)
    : [];
  const selectedTargetTaskId =
    selectedPlan?.task_id ??
    (selectedPlanId && selectedPlanId === target?.planId ? target?.taskId : undefined);
  const selectedIsClosed = closed(selectedTask ?? tasksById.get(selectedTargetTaskId ?? ""));
  const requestBusy = pending || createTask.isPending;
  const chosenProjectIds = new Set(
    (catalog.data?.teams ?? [])
      .filter((team) => team.team_id === newTeamId)
      .map((team) => team.project_id),
  );
  const planned = availablePlans.filter((plan) => {
    const task = tasksById.get(plan.task_id ?? "");
    const label = plan.title ?? (task ? taskLabel(task) : t("meeting"));
    return (
      (!teamFilter || plan.team_id === teamFilter) &&
      (!closed(task) || showClosed) &&
      label.toLocaleLowerCase().includes(query)
    );
  });
  const shown = tasks
    .filter(
      (task) =>
        (!teamFilter || task.team_id === teamFilter) &&
        (!closed(task) || showClosed) &&
        taskLabel(task).toLocaleLowerCase().includes(query),
    )
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  function option(id: string, label: string, plan = false) {
    return (
      <label
        key={id}
        className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted/60 has-[:checked]:bg-teal-50 dark:has-[:checked]:bg-teal-950"
      >
        <input
          type="radio"
          name="target"
          value={id}
          checked={selected === id}
          onChange={() => setSelected(id)}
          className="size-4 shrink-0 accent-teal-700"
        />
        {plan && <CalendarClock className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 break-words">{label}</span>
      </label>
    );
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const allowClosedTask = selectedIsClosed && fields.get("confirmClosedTask") === "on";
        if (selectedIsClosed && !allowClosedTask) return;
        void (async () => {
          let taskId = selectedTask?.id;
          let planId = selectedPlanId;
          if (selected === "new") {
            taskId = created;
            if (!taskId) {
              const title = String(fields.get("newTitle") ?? "").trim();
              if (!title || !newTeamId) return;
              const id = requestId ?? crypto.randomUUID();
              setRequestId(id);
              try {
                taskId = await createTask.mutateAsync({
                  type: "create",
                  teamId: newTeamId,
                  title,
                  requestId: id,
                  fields: newProjectId ? { project_id: newProjectId } : undefined,
                });
                setCreated(taskId);
              } catch {
                return;
              }
            }
          }
          if (linkedPlans.length === 1) planId = linkedPlans[0].id;
          if (linkedPlans.length > 1) planId = String(fields.get("slot") ?? "") || undefined;
          const name = String(fields.get("unassignedTitle") ?? "").trim();
          const minutes = Number(fields.get("startedAgo") ?? 0);
          await submit({
            type: mode,
            ...(taskId ? { task_id: taskId } : {}),
            ...(planId && planId !== "without" ? { plan_id: planId } : {}),
            ...(name ? { title: name } : {}),
            ...(minutes ? { started_ago: minutes } : {}),
            ...(allowClosedTask ? { allow_closed_task: true } : {}),
          });
        })();
      }}
    >
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem]">
        <div className="relative min-w-0">
          <Search
            className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            className="ps-8"
            aria-label={t("taskSearch")}
            placeholder={t("taskSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <select
          className={selectClass}
          value={teamFilter}
          aria-label={t("team")}
          onChange={(event) => setTeamFilter(event.target.value)}
        >
          <option value="">{t("allTeams")}</option>
          {teams.map((team) => (
            <option value={team.id} key={team.id}>
              {team.name}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input
          type="checkbox"
          className="size-4 accent-teal-700"
          checked={showClosed}
          onChange={(event) => setShowClosed(event.target.checked)}
        />
        {t("showClosed")}
      </label>
      <fieldset
        disabled={requestBusy}
        className="max-h-52 min-w-0 space-y-0.5 overflow-y-auto rounded-lg border p-1.5"
      >
        {mode !== "add_parallel" && option("none", t("noTask"))}
        {teams.length > 0 && option("new", t("newTask"))}
        {target?.planId &&
          selectedPlanId === target.planId &&
          !selectedPlan &&
          option(selected, target.title ?? t("selectedPlan"), true)}
        {planned.length > 0 && (
          <>
            <h4 className="px-2 pt-2 text-xs font-medium text-muted-foreground">
              {t("todayPlans")}
            </h4>
            {planned.map((plan) => {
              const task = tasksById.get(plan.task_id ?? "");
              return option(
                `plan:${plan.id}`,
                plan.title ?? (task ? taskLabel(task) : t("meeting")),
                true,
              );
            })}
          </>
        )}
        {shown.length > 0 && (
          <>
            <h4 className="px-2 pt-2 text-xs font-medium text-muted-foreground">
              {t("taskChoices")}
            </h4>
            {shown.map((task) => option(`task:${task.id}`, taskLabel(task)))}
          </>
        )}
      </fieldset>
      {(plans.isError || taskQuery.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {t("choicesError")}
        </p>
      )}
      {selectedIsClosed && (
        <div className="space-y-2 rounded-md bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          <p role="status">{t("closedWarning")}</p>
          <label className="flex items-center gap-2 font-medium">
            <input
              key={selected}
              type="checkbox"
              name="confirmClosedTask"
              className="size-4 shrink-0 accent-teal-700"
              required
            />
            {t("confirmClosedTask")}
          </label>
        </div>
      )}
      {linkedPlans.length > 1 && (
        <Label className="grid gap-1">
          {t("chooseSlot")}
          <select className={selectClass} name="slot" defaultValue="" required>
            <option value="" disabled>
              {t("chooseSlot")}
            </option>
            {linkedPlans.map((plan, index) => (
              <option value={plan.id} key={plan.id}>
                {plan.title ?? t("slotNumber", { number: index + 1 })}
              </option>
            ))}
            <option value="without">{t("withoutSlot")}</option>
          </select>
        </Label>
      )}
      {selected === "new" && (
        <fieldset
          disabled={requestBusy || Boolean(created)}
          className="grid gap-2 sm:grid-cols-2"
          onChange={() => setRequestId(undefined)}
        >
          <Label className="grid gap-1 sm:col-span-2">
            {t("taskTitle")}
            <Input name="newTitle" required maxLength={500} />
          </Label>
          <Label className="grid gap-1">
            {t("team")}
            <select
              className={selectClass}
              value={newTeamId}
              onChange={(event) => {
                setNewTeamId(event.target.value);
                setNewProjectId("");
              }}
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
            <select
              className={selectClass}
              value={newProjectId}
              onChange={(event) => setNewProjectId(event.target.value)}
            >
              <option value="">{t("noProject")}</option>
              {catalog.data?.projects
                .filter(
                  (project) =>
                    chosenProjectIds.has(project.id) &&
                    !project.deleted_at &&
                    !["canceled", "completed"].includes(project.status),
                )
                .map((project) => (
                  <option value={project.id} key={project.id}>
                    {project.name}
                  </option>
                ))}
            </select>
          </Label>
        </fieldset>
      )}
      {createTask.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("saveError")}
        </p>
      )}
      {selected === "none" && mode === "start" && (
        <Label className="grid gap-1">
          {t("optionalTitle")}
          <Input name="unassignedTitle" maxLength={500} />
        </Label>
      )}
      {mode === "start" && (
        <details className="rounded-md border p-2 text-sm">
          <summary className="cursor-pointer">{t("startEarlier")}</summary>
          <Label className="mt-2 grid gap-1">
            {t("minutesAgo")}
            <Input name="startedAgo" type="number" min={0} max={720} step={1} />
          </Label>
        </details>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          {common("cancel")}
        </Button>
        <Button
          type="submit"
          disabled={!selected || requestBusy || (selected.startsWith("task:") && !selectedTask)}
        >
          {t(mode === "add_parallel" ? "parallel" : mode)}
        </Button>
      </div>
    </form>
  );
}
