"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Target, Trash2 } from "lucide-react";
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
import { useTimeCatalog, type CatalogProject } from "@/hooks/use-time-catalog";
import {
  useTimeGoalActions,
  useTimeGoalPeriods,
  type TimeGoalPeriod,
} from "@/hooks/use-time-goals";
import { useTimePlanMutation, useTimePlannerPreferences } from "@/hooks/use-time-plans";
import { useTimeTasks } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { mondayFor } from "./catalog-dialog";
import { GoalProgress, GoalStatusLabel, WeekGoalDetail } from "./week-goal-detail";
import { goalReviewWeek, goalWeekRange, goalWeekStart } from "./week-goal-model";

const selectClass = "h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-sm";
const dialogClass =
  "max-h-[90dvh] w-[calc(100%-1.25rem)] max-w-xl overflow-y-auto rounded-xl p-4 sm:p-6";

export function WeekGoals({
  data,
  initialWeek,
  initialGoalId,
  initialProjectId,
  onOpenTrash,
}: {
  data: TimeWorkspace;
  initialWeek?: string;
  initialGoalId?: string;
  initialProjectId?: string;
  onOpenTrash?: (week: string) => void;
}) {
  const t = useTranslations("time.goals");
  const calendar = useTranslations("time.catalog");
  const trash = useTranslations("time.trash");
  const common = useTranslations("common");
  const locale = useLocale();
  const { workspace, me } = data;
  const [week, setWeek] = useState(() => initialWeek ?? goalWeekStart(workspace.time_zone));
  const [projectId, setProjectId] = useState(initialProjectId ?? "");
  const [detailId, setDetailId] = useState(initialGoalId);
  const [creating, setCreating] = useState(false);
  const [review, setReview] = useState<{ ids: string[]; index: number }>();
  const currentWeek = goalWeekStart(workspace.time_zone);
  const nextWeek = mondayFor(currentWeek, 7);
  const suggestedWeek = goalReviewWeek(workspace.time_zone);
  const goalsQuery = useTimeGoalPeriods(workspace.id, { weekStart: week });
  const suggestionQuery = useTimeGoalPeriods(
    suggestedWeek && suggestedWeek !== week ? workspace.id : undefined,
    { weekStart: suggestedWeek },
  );
  const catalog = useTimeCatalog(workspace.id);
  const taskData = useTimeTasks(workspace.id);
  const preferences = useTimePlannerPreferences(workspace.id, me.id);
  const groupingMutation = useTimePlanMutation(workspace.id);
  const grouping = preferences.data?.goals_grouping ?? "project";
  const goals = goalsQuery.data ?? [];
  const projects = (catalog.data?.projects ?? []).filter((project) => !project.deleted_at);
  // Stryker disable next-line ArrayDeclaration: a fallback string cannot match a saved task ID or qualify as a project task.
  const tasks = taskData.data?.tasks ?? [];
  // Stryker disable next-line ArrayDeclaration: without catalog data, the goal is read-only and its direction picker is hidden.
  const directions = catalog.data?.directions ?? [];
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const joined = new Set(
    data.links.filter((link) => link.member_id === me.id).map((link) => link.team_id),
  );
  const activeTeams = new Set(
    data.teams.filter((team) => joined.has(team.id) && !team.archived_at).map((team) => team.id),
  );
  const writableProjects = new Set(
    me.kind === "human" && ["owner", "admin", "member"].includes(me.role)
      ? catalog.data?.teams
          .filter((team) => activeTeams.has(team.team_id))
          .map((team) => team.project_id)
      : [],
  );
  const newProjects = projects.filter(
    (project) =>
      writableProjects.has(project.id) && !["completed", "canceled"].includes(project.status),
  );
  const visible = goals.filter((goal) => !projectId || goal.project_id === projectId);
  const counts = {
    total: visible.length,
    achieved: visible.filter((goal) => goal.status === "achieved").length,
  };
  const sections =
    grouping === "manual"
      ? [{ id: "manual", name: undefined, goals: visible }]
      : projects
          .map((project) => ({
            id: project.id,
            name: project.name,
            goals: visible.filter((goal) => goal.project_id === project.id),
          }))
          .filter((project) => project.goals.length > 0);
  const reviewingGoal = review
    ? goals.find((goal) => goal.id === review.ids[review.index])
    : undefined;
  const detail = reviewingGoal ?? goals.find((goal) => goal.id === detailId);
  const pending = goalsQuery.isPending || catalog.isPending;
  const error = goalsQuery.isError || catalog.isError;
  const getReviewIds = (periods: TimeGoalPeriod[]) =>
    periods
      .filter((goal) => !goal.period_closed_at && writableProjects.has(goal.project_id))
      .map((goal) => goal.id);
  const suggested = suggestedWeek
    ? getReviewIds(suggestedWeek === week ? goals : (suggestionQuery.data ?? []))
    : [];

  function openPeriod(goalId: string, weekStart: string, selectedProject: string) {
    setWeek(weekStart);
    setProjectId(selectedProject);
    setDetailId(goalId);
  }

  function showReview(ids: string[] = getReviewIds(goals), period = week) {
    setWeek(period);
    setDetailId(undefined);
    setReview({ ids, index: 0 });
  }

  function reviewNext() {
    setReview((previous) => previous && { ...previous, index: previous.index + 1 });
  }

  function closeDetails() {
    setDetailId(undefined);
    setReview(undefined);
  }

  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Target className="size-5 text-teal-700 dark:text-teal-400" aria-hidden />
          {t("heading")}
        </h2>
        <div className="flex items-center gap-1">
          {writableProjects.size > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || error}
              onClick={() => showReview()}
            >
              {t("review")}
            </Button>
          )}
          {newProjects.length > 0 && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus aria-hidden />
              {t("new")}
            </Button>
          )}
          {onOpenTrash && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground"
              aria-label={trash("deletedGoals")}
              title={trash("deletedGoals")}
              onClick={() => onOpenTrash(week)}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-y px-1 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={calendar("previousWeek")}
            onClick={() => setWeek(mondayFor(week, -7))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <div
            className="flex items-center gap-1.5 font-medium tabular-nums"
            aria-current={week === currentWeek ? "date" : undefined}
          >
            <CalendarDays className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
            <span className="text-sm" title={goalWeekRange(week, locale)}>
              <span className="sm:hidden" aria-hidden>
                {goalWeekRange(week, locale, false)}
              </span>
              <span className="sr-only sm:not-sr-only">{goalWeekRange(week, locale)}</span>
            </span>
          </div>
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={calendar("nextWeek")}
            onClick={() => setWeek(mondayFor(week, 7))}
          >
            <ChevronRight aria-hidden />
          </Button>
          <Button
            size="sm"
            variant={week === currentWeek ? "secondary" : "ghost"}
            onClick={() => setWeek(currentWeek)}
            aria-pressed={week === currentWeek}
          >
            {t("currentWeek")}
          </Button>
          <Button
            size="sm"
            variant={week === nextWeek ? "secondary" : "ghost"}
            onClick={() => setWeek(nextWeek)}
            aria-pressed={week === nextWeek}
          >
            {t("nextWeek")}
          </Button>
        </div>
        <p className="px-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
          {t("goalCountProgress", { done: counts.achieved, total: counts.total })}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <select
          className={selectClass}
          value={projectId}
          aria-label={t("projectFilter")}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">{t("allProjects")}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
        <select
          className={selectClass}
          aria-label={t("grouping")}
          value={grouping}
          disabled={!preferences.data || groupingMutation.isPending || me.kind !== "human"}
          onChange={(event) =>
            groupingMutation.mutate({
              type: "preferences",
              patch: { goals_grouping: event.target.value === "manual" ? "manual" : "project" },
            })
          }
        >
          <option value="project">{t("byProject")}</option>
          <option value="manual">{t("manual")}</option>
        </select>
      </div>
      {groupingMutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("saveError")}
        </p>
      )}
      {suggested.length > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className="text-teal-700 dark:text-teal-400"
          onClick={() => showReview(suggested, suggestedWeek)}
        >
          {t("reviewSuggestion")}
        </Button>
      )}

      {pending ? (
        <p role="status" className="py-8 text-center text-sm text-muted-foreground">
          {common("loading")}
        </p>
      ) : error ? (
        <div className="space-y-2">
          <p role="alert">{t("loadError")}</p>
          <Button
            variant="outline"
            onClick={() => {
              void goalsQuery.refetch();
              void catalog.refetch();
            }}
          >
            {common("retry")}
          </Button>
        </div>
      ) : !sections.some((section) => section.goals.length) ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        sections.map((section) => (
          <section className="space-y-1.5" key={section.id}>
            {section.name && <h3 className="px-1 text-sm font-semibold">{section.name}</h3>}
            <ul className="divide-y rounded-lg border bg-card">
              {section.goals.map((goal) => (
                <li key={goal.id}>
                  <button
                    type="button"
                    className="flex w-full min-w-0 cursor-pointer flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded px-3 py-2.5 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => setDetailId(goal.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-sm font-semibold">{goal.title}</span>
                      {!section.name && (
                        <span className="block text-xs text-muted-foreground">
                          {projectNames.get(goal.project_id)}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <GoalStatusLabel goal={goal} />
                      {goal.period_closed_at && (
                        <span className="hidden text-xs text-muted-foreground sm:inline">
                          {t("closed")}
                        </span>
                      )}
                    </span>
                    <GoalProgress goal={goal} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {creating && (
        <NewGoal
          workspaceId={workspace.id}
          week={week}
          projectId={projectId}
          projects={newProjects}
          close={() => setCreating(false)}
          open={(goalId, selectedProject) => {
            setCreating(false);
            openPeriod(goalId, week, selectedProject);
          }}
        />
      )}

      <Dialog open={Boolean(detailId || review)} onOpenChange={closeDetails}>
        <DialogContent className={dialogClass}>
          <DialogHeader>
            <DialogTitle className="break-words">
              {detail?.title ?? (review ? t("review") : t("heading"))}
            </DialogTitle>
            <DialogDescription>
              {review && detail
                ? t("reviewStep", {
                    current: review.index + 1,
                    total: review.ids.length,
                    project: projectNames.get(detail.project_id) ?? "",
                  })
                : [detail && projectNames.get(detail.project_id), goalWeekRange(week, locale)]
                    .filter(Boolean)
                    .join(" · ")}
            </DialogDescription>
          </DialogHeader>
          {pending ? (
            <p role="status">{common("loading")}</p>
          ) : detail ? (
            <WeekGoalDetail
              key={detail.id}
              workspaceId={workspace.id}
              goal={detail}
              tasks={tasks}
              directions={directions}
              writable={writableProjects.has(detail.project_id)}
              reviewing={Boolean(review)}
              onReviewed={reviewNext}
              onOpenPeriod={openPeriod}
            />
          ) : (
            <div className="space-y-2">
              <p>
                {review && review.index >= review.ids.length ? t("reviewEmpty") : t("unavailable")}
              </p>
              {review && review.index < review.ids.length && (
                <Button size="sm" variant="outline" onClick={reviewNext}>
                  {t("skip")}
                </Button>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function NewGoal({
  workspaceId,
  week,
  projectId,
  projects,
  close,
  open,
}: {
  workspaceId: string;
  week: string;
  projectId: string;
  projects: CatalogProject[];
  close: () => void;
  open: (id: string, projectId: string) => void;
}) {
  const t = useTranslations("time.goals");
  const common = useTranslations("common");
  const locale = useLocale();
  const { createGoal } = useTimeGoalActions(workspaceId);
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent className={dialogClass}>
        <DialogHeader>
          <DialogTitle>{t("new")}</DialogTitle>
          <DialogDescription>{goalWeekRange(week, locale)}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const title = String(fields.get("title")).trim();
            const selectedProject = String(fields.get("project") ?? "");
            if (title && selectedProject)
              createGoal.mutate(
                { projectId: selectedProject, title, weekStart: week },
                { onSuccess: (id) => open(id, selectedProject) },
              );
          }}
        >
          <Label className="grid gap-2">
            {t("project")}
            <select className={selectClass} name="project" defaultValue={projectId} required>
              {projects.map((project) => (
                <option value={project.id} key={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </Label>
          <Label className="grid gap-2">
            {t("title")}
            <Input name="title" autoFocus required pattern=".*\S.*" />
          </Label>
          {createGoal.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("saveError")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>
              {common("cancel")}
            </Button>
            <Button type="submit" disabled={createGoal.isPending}>
              {common("save")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
