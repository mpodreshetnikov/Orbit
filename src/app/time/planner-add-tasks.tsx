"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useTimeGoalPeriods } from "@/hooks/use-time-goals";
import type { TimePlan } from "@/hooks/use-time-plans";
import type { TimeTasksData } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { aliasesByTask, taskIdentifier } from "./task-views";
import { weekDates } from "./week-plan-model";

const modes = ["weeklyGoals", "dueDate", "allTasks"] as const;

export function PlannerAddTasks({
  data,
  tasks,
  plans,
  selected,
  projectId,
  narrow,
  onAdd,
  close,
}: {
  data: TimeWorkspace;
  tasks: TimeTasksData;
  plans: TimePlan[];
  selected: string;
  projectId: string;
  narrow: boolean;
  onAdd: (taskId: string) => void;
  close: () => void;
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const locale = useLocale();
  const [mode, setMode] = useState<(typeof modes)[number]>("allTasks");
  const [search, setSearch] = useState("");
  const goals = useTimeGoalPeriods(data.workspace.id, { weekStart: weekDates(selected)[0] });
  const goalTasks = new Set(goals.data?.flatMap((goal) => goal.taskIds));
  const planned = new Set(
    plans
      .filter((plan) => !plan.completed_at && !plan.canceled_at && !plan.deleted_at)
      .map((plan) => plan.task_id),
  );
  const joined = new Set(
    data.links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const teams = new Map(
    data.teams
      .filter((team) => joined.has(team.id) && !team.archived_at)
      .map((team) => [team.id, team]),
  );
  const openStates = new Set(
    tasks.states
      .filter((state) => ["backlog", "unstarted", "started"].includes(state.type))
      .map((state) => state.id),
  );
  const aliases = aliasesByTask(tasks.identifiers);
  const terms = search.trim().toLocaleLowerCase(locale);
  const candidates = tasks.tasks.flatMap((task) => {
    const team = teams.get(task.team_id);
    if (!team || task.archived_at || !openStates.has(task.state_id) || planned.has(task.id))
      return [];
    if (projectId && task.project_id !== projectId) return [];
    if (mode === "weeklyGoals" && !goalTasks.has(task.id)) return [];
    if (mode === "dueDate" && (!task.due_date || task.due_date > selected)) return [];
    const code = taskIdentifier(task, team.key);
    if (
      terms &&
      !task.title.toLocaleLowerCase(locale).includes(terms) &&
      !code.toLocaleLowerCase(locale).includes(terms) &&
      !aliases
        .get(task.id)
        ?.some(({ identifier }) => identifier.toLocaleLowerCase(locale).includes(terms))
    )
      return [];
    return [{ task, code }];
  });

  return (
    <Sheet
      open
      modal={narrow}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        side={narrow ? "bottom" : "right"}
        className="max-h-[80dvh] space-y-3 overflow-auto p-4 sm:max-h-none"
        onInteractOutside={(event) => {
          if (!narrow) event.preventDefault();
        }}
      >
        <SheetHeader className="pe-6">
          <SheetTitle>{t("addToPlan")}</SheetTitle>
          <SheetDescription>{t("addToPlanHint", { date: selected })}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("taskScopes")}>
          {modes.map((value) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={mode === value ? "secondary" : "ghost"}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {t(`taskScope.${value}`)}
            </Button>
          ))}
        </div>
        <Input
          type="search"
          value={search}
          aria-label={t("searchTask")}
          placeholder={t("searchTask")}
          onChange={(event) => setSearch(event.target.value)}
        />
        {mode === "weeklyGoals" && goals.isError ? (
          <Button variant="ghost" onClick={() => void goals.refetch()}>
            {common("retry")}
          </Button>
        ) : mode === "weeklyGoals" && goals.isPending ? (
          <p role="status">{common("loading")}</p>
        ) : candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noTasks")}</p>
        ) : (
          <ul className="divide-y">
            {candidates.map(({ task, code }) => (
              <li
                key={task.id}
                className="flex min-h-11 items-center gap-2"
                draggable={!narrow}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "copy";
                  event.dataTransfer.setData("application/x-orbit-task", task.id);
                }}
              >
                <span className="min-w-0 flex-1 break-words text-sm">
                  <span className="me-1 text-xs text-muted-foreground">{code}</span>
                  {task.title}
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  type="button"
                  aria-label={t("addTaskLabel", { title: task.title })}
                  onClick={() => onAdd(task.id)}
                >
                  <Plus aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  );
}
