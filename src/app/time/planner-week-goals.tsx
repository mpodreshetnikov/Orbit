"use client";

import React, { useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, Flag, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTimeCatalogMutation, type TimeCatalogData } from "@/hooks/use-time-catalog";
import { useTimeGoalPeriods } from "@/hooks/use-time-goals";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { GoalStatusLabel, WeekGoalDetail } from "./week-goal-detail";
import { goalWeekRange } from "./week-goal-model";
import { NewGoal } from "./week-goals";

export function PlannerWeekGoals({
  data,
  week,
  projectId,
  catalog,
  tasks,
  onChooseWeek,
}: {
  data: TimeWorkspace;
  week: string;
  projectId: string;
  catalog?: TimeCatalogData;
  tasks: TimeTask[];
  onChooseWeek: (week: string) => void;
}) {
  const t = useTranslations("time.catalog");
  const goals = useTranslations("time.goals");
  const common = useTranslations("common");
  const locale = useLocale();
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const query = useTimeGoalPeriods(data.workspace.id, { weekStart: week });
  const mutation = useTimeCatalogMutation(data.workspace.id);
  const projects = (catalog?.projects ?? []).filter((project) => !project.deleted_at);
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const activeTeamIds = new Set(
    data.teams
      .filter(
        (team) =>
          !team.archived_at &&
          data.links.some((link) => link.team_id === team.id && link.member_id === data.me.id),
      )
      .map((team) => team.id),
  );
  const writable = new Set(
    data.me.kind === "human" && ["member", "admin", "owner"].includes(data.me.role)
      ? catalog?.teams
          .filter((link) => activeTeamIds.has(link.team_id))
          .map((link) => link.project_id)
      : [],
  );
  const availableProjects = projects.filter(
    (project) =>
      writable.has(project.id) &&
      !["completed", "canceled"].includes(project.status) &&
      (!projectId || project.id === projectId),
  );
  const visible = (query.data ?? []).filter(
    (goal) => projectsById.has(goal.project_id) && (!projectId || goal.project_id === projectId),
  );
  const selected = query.data?.find((goal) => goal.id === selectedId);
  const range = goalWeekRange(week, locale);
  const canCreate = availableProjects.length > 0;

  function create() {
    setExpanded(true);
    setCreating(true);
  }

  return (
    <section
      className="min-w-0 rounded-xl border bg-card px-3 py-1.5"
      aria-label={t("weeklyGoals")}
    >
      <header className="flex items-center gap-1">
        <button
          type="button"
          className="flex min-h-9 min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded px-1 text-start"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Flag className="size-4 text-teal-700 dark:text-teal-400" aria-hidden />
            {t("weeklyGoals")}
            {!query.isPending && !query.isError && catalog && (
              <span className="text-xs tabular-nums text-muted-foreground">
                {visible.filter((goal) => goal.status === "achieved").length}/{visible.length}
              </span>
            )}
          </span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            {range}
            <ChevronDown className={cn("size-3.5", expanded && "rotate-180")} aria-hidden />
          </span>
        </button>
        {canCreate && (
          <Button
            size="icon"
            variant="ghost"
            className="size-9 shrink-0"
            aria-label={t("newGoal")}
            onClick={create}
          >
            <Plus aria-hidden />
          </Button>
        )}
      </header>
      <div id={id} hidden={!expanded} className="pb-1">
        {query.isError ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="alert">{goals("loadError")}</p>
            <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>
              {common("retry")}
            </Button>
          </div>
        ) : query.isPending || !catalog ? (
          <p className="px-1 py-2 text-sm text-muted-foreground" role="status">
            {common("loading")}
          </p>
        ) : visible.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-1 py-1 text-sm text-muted-foreground">
            {t(canCreate ? "goalPrompt" : "emptyGoals")}
            {canCreate && (
              <Button size="sm" variant="ghost" onClick={create}>
                {t("addGoal")}
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y">
            {visible.map((goal) => (
              <li key={goal.id} className="flex min-h-10 items-center gap-2 px-1 py-1 text-sm">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-teal-700"
                  aria-label={goal.title}
                  checked={Boolean(goal.completed_at)}
                  disabled={
                    !writable.has(goal.project_id) || !!goal.period_closed_at || mutation.isPending
                  }
                  onChange={(event) =>
                    mutation.mutate({
                      type: "edit",
                      kind: "goal",
                      id: goal.id,
                      revision: goal.revision,
                      patch: { completed: event.target.checked },
                    })
                  }
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-start hover:underline"
                  onClick={() => setSelectedId(goal.id)}
                >
                  <span className="block break-words font-medium">{goal.title}</span>
                  <span className="block break-words text-xs text-muted-foreground">
                    {projectsById.get(goal.project_id)?.name}
                  </span>
                </button>
                <GoalStatusLabel goal={goal} />
              </li>
            ))}
          </ul>
        )}
        {mutation.isError && (
          <p className="text-sm text-destructive" role="alert">
            {goals("saveError")}
          </p>
        )}
      </div>
      {creating && (
        <NewGoal
          workspaceId={data.workspace.id}
          week={week}
          projectId={projectId}
          projects={availableProjects}
          close={() => setCreating(false)}
          open={(goalId) => {
            setCreating(false);
            setSelectedId(goalId);
          }}
        />
      )}
      {selected && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setSelectedId(undefined);
          }}
        >
          <DialogContent className="max-h-[90dvh] w-[calc(100%-1rem)] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{selected.title}</DialogTitle>
              <DialogDescription>
                {projectsById.get(selected.project_id)?.name} · {range}
              </DialogDescription>
            </DialogHeader>
            <WeekGoalDetail
              key={selected.id}
              workspaceId={data.workspace.id}
              goal={selected}
              tasks={tasks}
              directions={catalog?.directions ?? []}
              writable={writable.has(selected.project_id)}
              onOpenPeriod={(goalId, nextWeek) => {
                onChooseWeek(nextWeek);
                setSelectedId(goalId);
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
