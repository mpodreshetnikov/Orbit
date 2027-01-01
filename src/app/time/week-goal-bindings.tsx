"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { Folder, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CatalogDirection } from "@/hooks/use-time-catalog";
import type { TimeTask } from "@/hooks/use-time-tasks";
import type { GoalAction, TimeGoalPeriod } from "@/hooks/use-time-goals";

export function GoalBindings({
  goal,
  tasks,
  directions,
  pending,
  apply,
}: {
  goal: TimeGoalPeriod;
  tasks: TimeTask[];
  directions: CatalogDirection[];
  pending: boolean;
  apply: (action: Pick<GoalAction, "action" | "taskIds" | "directionIds">) => Promise<boolean>;
}) {
  const t = useTranslations("time.goals");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set<string>());
  const taskModes = new Map(goal.taskBindings.map((binding) => [binding.task_id, binding.mode]));
  const directionModes = new Map(
    goal.directionBindings.map((binding) => [binding.direction_id, binding.mode]),
  );
  const projectTasks = tasks.filter(
    (task) =>
      (task.project_id === goal.project_id &&
        !task.archived_at &&
        !task.canceled_at &&
        !task.completed_at) ||
      goal.taskIds.includes(task.id) ||
      taskModes.has(task.id),
  );
  const projectDirections = directions.filter(
    (direction) =>
      (direction.project_id === goal.project_id && !direction.deleted_at) ||
      directionModes.has(direction.id),
  );
  const search = query.trim().toLocaleLowerCase();
  const matches = (label: string) => label.toLocaleLowerCase().includes(search);
  const choiceTasks = projectTasks.filter((task) => matches(task.title));
  const choiceDirections = projectDirections.filter((direction) => matches(direction.name));
  const directionIndex = new Map(projectDirections.map((direction) => [direction.id, direction]));

  function depth(direction: CatalogDirection) {
    let count = 0;
    for (
      let parent = direction.parent_id;
      parent && count < 5;
      parent = directionIndex.get(parent)?.parent_id ?? null
    ) {
      count++;
    }
    return count;
  }

  function directionTree(
    parentId: string | null,
    children: CatalogDirection[],
  ): CatalogDirection[] {
    return children
      .filter(
        (direction) =>
          (directionIndex.has(direction.parent_id ?? "") ? direction.parent_id : null) === parentId,
      )
      .flatMap((direction) => [direction, ...directionTree(direction.id, children)]);
  }

  async function send(
    action: "include" | "exclude" | "clear",
    single?: { taskIds?: string[]; directionIds?: string[] },
  ) {
    const target = single ?? {
      taskIds: projectTasks
        .filter(
          (task) =>
            selected.has(task.id) &&
            (action === "clear"
              ? taskModes.has(task.id)
              : task.project_id === goal.project_id &&
                (action === "exclude" || (!task.completed_at && !task.canceled_at))),
        )
        .map((task) => task.id),
      directionIds: projectDirections
        .filter(
          (direction) =>
            selected.has(direction.id) &&
            (action === "clear"
              ? directionModes.has(direction.id)
              : direction.project_id === goal.project_id && !direction.deleted_at),
        )
        .map((direction) => direction.id),
    };
    const targetCount = (target.taskIds?.length ?? 0) + (target.directionIds?.length ?? 0);
    if (targetCount > 0 && (await apply({ action, ...target }))) {
      setSelected(new Set<string>());
    }
  }

  function bindingOption({
    id,
    title,
    mode,
    task,
    level = 0,
  }: {
    id: string;
    title: string;
    mode?: "include" | "exclude";
    task?: boolean;
    level?: number;
  }) {
    return (
      <li
        key={id}
        className="flex items-center gap-1 border-b last:border-b-0"
        style={{ paddingInlineStart: level * 10 }}
      >
        <label className="flex min-h-9 min-w-0 flex-1 items-center gap-2 px-2 py-1 text-sm">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-teal-700"
            checked={selected.has(id)}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelected((previous) => {
                const next = new Set(previous);
                if (checked) next.add(id);
                else next.delete(id);
                return next;
              });
            }}
          />
          {!task && <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 flex-1 break-words">{title}</span>
          {mode && (
            <span className="text-xs text-muted-foreground">
              {t(mode === "exclude" ? "exclusion" : "include")}
            </span>
          )}
        </label>
        {mode && (
          <Button
            size="icon"
            variant="ghost"
            className="mr-1 size-7"
            title={t(mode === "exclude" ? "removeExclusion" : "clear")}
            aria-label={`${t(mode === "exclude" ? "removeExclusion" : "clear")} · ${title}`}
            disabled={pending}
            onClick={() => void send("clear", task ? { taskIds: [id] } : { directionIds: [id] })}
          >
            <Minus aria-hidden />
          </Button>
        )}
      </li>
    );
  }

  const selectable = {
    include: projectTasks.some(
      (task) =>
        selected.has(task.id) &&
        task.project_id === goal.project_id &&
        !task.completed_at &&
        !task.canceled_at,
    ),
    exclude: projectTasks.some(
      (task) => selected.has(task.id) && task.project_id === goal.project_id,
    ),
    direction: projectDirections.some(
      (direction) =>
        selected.has(direction.id) &&
        direction.project_id === goal.project_id &&
        !direction.deleted_at,
    ),
    clear: Array.from(selected).some((id) => taskModes.has(id) || directionModes.has(id)),
  };

  return (
    <details className="rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{t("bindings")}</summary>
      <div className="space-y-3 border-t p-3">
        <Input
          type="search"
          aria-label={t("search")}
          placeholder={t("search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <section className="min-w-0">
            <h4 className="mb-1 text-sm font-medium">{t("tasks")}</h4>
            {choiceTasks.length ? (
              <ul className="max-h-44 overflow-y-auto rounded-md border">
                {choiceTasks.map((task) =>
                  bindingOption({
                    id: task.id,
                    title: task.title,
                    mode: taskModes.get(task.id),
                    task: true,
                  }),
                )}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("noChoices")}</p>
            )}
          </section>
          <section className="min-w-0">
            <h4 className="mb-1 text-sm font-medium">{t("directions")}</h4>
            {choiceDirections.length ? (
              <ul className="max-h-44 overflow-y-auto rounded-md border">
                {directionTree(null, projectDirections)
                  .filter((direction) => matches(direction.name))
                  .map((direction) =>
                    bindingOption({
                      id: direction.id,
                      title: direction.name,
                      mode: directionModes.get(direction.id),
                      level: depth(direction),
                    }),
                  )}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t("noChoices")}</p>
            )}
          </section>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={pending || (!selectable.include && !selectable.direction)}
            onClick={() => void send("include")}
          >
            {t("include")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={pending || (!selectable.exclude && !selectable.direction)}
            onClick={() => void send("exclude")}
          >
            {t("exclude")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={pending || !selectable.clear}
            onClick={() => void send("clear")}
          >
            {t("clear")}
          </Button>
        </div>
      </div>
    </details>
  );
}
