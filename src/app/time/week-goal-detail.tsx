"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDownRight, Check, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CatalogDirection } from "@/hooks/use-time-catalog";
import type { TimeTask } from "@/hooks/use-time-tasks";
import {
  TimeGoalError,
  useTimeGoalActions,
  type GoalAction,
  type GoalCarryPreview,
  type TimeGoalPeriod,
} from "@/hooks/use-time-goals";
import { cn } from "@/lib/utils";
import { mondayFor } from "./catalog-dialog";
import { GoalBindings } from "./week-goal-bindings";
import { goalWeekRange } from "./week-goal-model";

const statusStyles = {
  in_progress: "bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  missed: "bg-muted text-muted-foreground",
  achieved: "bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  achieved_late: "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
};

export function GoalStatusLabel({ goal }: { goal: TimeGoalPeriod }) {
  const t = useTranslations("time.goals");
  return (
    <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", statusStyles[goal.status])}>
      {t(`status.${goal.status}`)}
    </span>
  );
}

export function GoalProgress({ goal }: { goal: TimeGoalPeriod }) {
  const t = useTranslations("time.goals");
  const total = goal.taskIds.length;
  const done = goal.completedTaskIds.length;
  if (!total) return <span className="text-xs text-muted-foreground">{t("noTaskCount")}</span>;
  return (
    <div className="flex shrink-0 items-center gap-2">
      <progress
        aria-label={t("taskProgress", { done, total })}
        value={done}
        max={total}
        className="h-1 w-12 overflow-hidden rounded-full bg-muted sm:w-20 [&::-moz-progress-bar]:bg-teal-600 [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-teal-600"
      />
      <span aria-hidden className="text-xs tabular-nums text-muted-foreground">
        {done}/{total}
      </span>
    </div>
  );
}

export function WeekGoalDetail({
  workspaceId,
  goal,
  tasks,
  directions,
  writable,
  reviewing,
  onReviewed,
  onOpenPeriod,
}: {
  workspaceId: string;
  goal: TimeGoalPeriod;
  tasks: TimeTask[];
  directions: CatalogDirection[];
  writable: boolean;
  reviewing: boolean;
  onReviewed: () => void;
  onOpenPeriod: (goalId: string, week: string, projectId: string) => void;
}) {
  const t = useTranslations("time.goals");
  const common = useTranslations("common");
  const locale = useLocale();
  const { updateGoal, applyGoalAction, previewCarry } = useTimeGoalActions(workspaceId);
  const [preview, setPreview] = useState<GoalCarryPreview>();
  const [continuedTo, setContinuedTo] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(goal.outcome_note ?? "");
  const [error, setError] = useState("");
  const closed = Boolean(goal.period_closed_at);
  const pending = updateGoal.isPending || applyGoalAction.isPending || previewCarry.isPending;
  const members = new Map(tasks.map((task) => [task.id, task.title]));
  const exclusions = new Set(
    goal.taskBindings
      .filter((binding) => binding.mode === "exclude")
      .map((binding) => binding.task_id),
  );
  const completed = new Set(goal.completedTaskIds);
  const previous = goal.continued_from_goal_id;
  const nextWeek = mondayFor(goal.week_start, 7);

  function report(error: unknown) {
    setError(t(error instanceof TimeGoalError && error.code === "PT409" ? "stale" : "saveError"));
  }

  async function run(action: Omit<GoalAction, "goalId" | "revision">, revision = goal.revision) {
    setError("");
    try {
      const result = await applyGoalAction.mutateAsync({ goalId: goal.id, revision, ...action });
      if (result.continuation_goal_id) setContinuedTo(result.continuation_goal_id);
      setPreview(undefined);
      if (reviewing && ["close", "carry", "achieve_and_close"].includes(action.action))
        onReviewed();
      return true;
    } catch (error) {
      setPreview(undefined);
      report(error);
      return false;
    }
  }

  async function carryPreview() {
    setError("");
    try {
      setPreview(await previewCarry.mutateAsync(goal.id));
    } catch (error) {
      report(error);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <GoalStatusLabel goal={goal} />
          <span className="text-xs text-muted-foreground">
            {t(closed ? "snapshot" : "liveProgress")}
          </span>
        </div>
        <GoalProgress goal={goal} />
      </div>

      {editing ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const title = String(fields.get("title") ?? goal.title).trim();
            if (!title) return;
            setError("");
            void updateGoal
              .mutateAsync({
                goalId: goal.id,
                revision: goal.revision,
                patch: {
                  ...(closed ? {} : { title }),
                  success_criterion: String(fields.get("criterion")).trim() || null,
                  outcome_note: note.trim() || null,
                },
              })
              .then(() => setEditing(false))
              .catch(report);
          }}
        >
          {!closed && (
            <Label className="grid gap-2">
              {t("title")}
              <Input name="title" defaultValue={goal.title} required />
            </Label>
          )}
          <Label className="grid gap-2">
            {t("criterion")}
            <Textarea name="criterion" defaultValue={goal.success_criterion ?? ""} rows={2} />
          </Label>
          <Label className="grid gap-2">
            {t("note")}
            <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
          </Label>
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={pending}>
              {common("save")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              type="button"
              onClick={() => {
                setNote(goal.outcome_note ?? "");
                setEditing(false);
              }}
            >
              {common("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <>
          {goal.success_criterion && (
            <div className="space-y-1">
              <h4 className="text-xs font-medium text-muted-foreground">{t("criterion")}</h4>
              <p className="whitespace-pre-wrap break-words text-sm">{goal.success_criterion}</p>
            </div>
          )}
          {reviewing && !closed ? (
            <Label className="grid gap-2">
              {t("note")}
              <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
            </Label>
          ) : goal.outcome_note ? (
            <div className="space-y-1">
              <h4 className="text-xs font-medium text-muted-foreground">{t("note")}</h4>
              <p className="whitespace-pre-wrap break-words text-sm">{goal.outcome_note}</p>
            </div>
          ) : null}
          {writable && !reviewing && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setNote(goal.outcome_note ?? "");
                setEditing(true);
              }}
            >
              {t("edit")}
            </Button>
          )}
        </>
      )}

      <section>
        <h4 className="mb-1.5 text-sm font-medium">{t("linked")}</h4>
        {!goal.taskIds.length ? (
          <p className="text-sm text-muted-foreground">{t("noTasks")}</p>
        ) : (
          <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border">
            {goal.taskIds.map((id) => (
              <li key={id} className="flex min-h-8 items-center gap-2 px-2 py-1 text-sm">
                {completed.has(id) ? (
                  <Check
                    className="size-4 shrink-0 text-teal-700 dark:text-teal-400"
                    aria-label={t("completed")}
                  />
                ) : (
                  <Circle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="min-w-0 flex-1 break-words">
                  {members.get(id) ?? t("historicalTask")}
                </span>
                {closed && writable && !reviewing && !exclusions.has(id) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-auto whitespace-normal py-1 text-xs"
                    disabled={pending}
                    aria-label={`${t("unbind")} · ${members.get(id) ?? t("historicalTask")}`}
                    onClick={() => void run({ action: "exclude", taskIds: [id] })}
                  >
                    {t("unbind")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {writable && !closed && !reviewing && (
        <GoalBindings
          goal={goal}
          tasks={tasks}
          directions={directions}
          pending={pending}
          apply={run}
        />
      )}

      {previous && !reviewing && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onOpenPeriod(previous, mondayFor(goal.week_start, -7), goal.project_id)}
        >
          {t("predecessor")}
        </Button>
      )}
      {continuedTo && !reviewing && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => onOpenPeriod(continuedTo, nextWeek, goal.project_id)}
        >
          <ArrowDownRight aria-hidden />
          {t("continuation")}
        </Button>
      )}

      {preview && (
        <div
          role="status"
          className="space-y-2 rounded-lg border border-teal-600/25 bg-teal-50 p-3 text-sm dark:bg-teal-950/40"
        >
          <p>
            {t(
              preview.kind === "link"
                ? "carryLink"
                : preview.kind === "existing"
                  ? "carryExisting"
                  : "carryNew",
              {
                week: goalWeekRange(preview.next_week_start, locale),
                goal: goal.title,
              },
            )}
          </p>
          <p className="text-muted-foreground">{t("carryHint")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                void run(
                  {
                    action: "carry",
                    note: reviewing ? note : undefined,
                    continuationId: preview.continuation_goal_id,
                    continuationRevision: preview.continuation_revision,
                  },
                  preview.revision,
                )
              }
            >
              {t("carryConfirm")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPreview(undefined)}>
              {common("cancel")}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {writable && !editing && !preview && (
        <div className="space-y-2 border-t pt-3">
          {!goal.completed_at &&
            goal.taskIds.length > 0 &&
            goal.taskIds.length === completed.size &&
            !closed && <p className="text-sm text-muted-foreground">{t("markSuggested")}</p>}
          <div className="flex flex-wrap gap-2">
            {!reviewing && !goal.completed_at && (
              <Button size="sm" disabled={pending} onClick={() => void run({ action: "achieve" })}>
                {t(goal.status === "missed" ? "achieveLate" : "achieve")}
              </Button>
            )}
            {reviewing && !closed && (
              <Button
                size="sm"
                disabled={pending}
                onClick={() => void run({ action: "achieve_and_close", note })}
              >
                {t("achieveClose")}
              </Button>
            )}
            {!closed && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => void carryPreview()}
                >
                  {t("carry")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => void run({ action: "close", note: reviewing ? note : undefined })}
                >
                  {t("close")}
                </Button>
              </>
            )}
            {reviewing && (
              <Button size="sm" variant="ghost" disabled={pending} onClick={onReviewed}>
                {t("skip")}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
