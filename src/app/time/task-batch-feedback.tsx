"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  taskBatchLimit,
  type TaskBatchAction,
  type TaskBatchItem,
  type TaskBatchResult,
  type useTimeTaskBatch,
} from "@/hooks/use-time-task-batch";
import { TimeTaskError } from "@/hooks/use-time-tasks";

export type TaskBatchTarget = TaskBatchItem & { title: string; identifier?: string };
type Report = { targets: TaskBatchTarget[]; result: TaskBatchResult };

export function useTaskBatchFeedback(batch?: ReturnType<typeof useTimeTaskBatch>) {
  const [report, setReport] = useState<Report>();
  const [undone, setUndone] = useState(false);
  const [error, setError] = useState<string>();
  const [undoError, setUndoError] = useState<string>();
  const [applying, setApplying] = useState(false);

  async function apply(targets: TaskBatchTarget[], action: TaskBatchAction) {
    if (!batch || applying || batch.isPending) return false;
    setError(undefined);
    if (targets.length > taskBatchLimit) {
      setError("limit");
      return false;
    }
    setApplying(true);
    try {
      const result = await batch.mutateAsync({
        items: targets.map(({ task_id, revision }) => ({ task_id, revision })),
        action,
      });
      if (!result) throw new TimeTaskError();
      setReport({ targets, result });
      setUndoError(undefined);
      setUndone(false);
      return true;
    } catch (cause) {
      setError(cause instanceof TimeTaskError && cause.code === "PT409" ? "stale" : "failed");
      return false;
    } finally {
      setApplying(false);
    }
  }

  async function undo() {
    const id = report?.result.group_id;
    if (!id || !batch || applying || batch.isPending) return;
    setUndoError(undefined);
    setApplying(true);
    try {
      await batch.mutateAsync({ undo: id });
      setReport(undefined);
      setUndone(true);
    } catch (cause) {
      setUndoError(cause instanceof TimeTaskError && cause.code === "PT409" ? "stale" : "failed");
    } finally {
      setApplying(false);
    }
  }

  return { report, undone, error, undoError, applying, setError, apply, undo };
}

export function TaskBatchFailure({ error }: { error: string | undefined }) {
  const t = useTranslations("time.batch");
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {error === "limit"
        ? t("selectionLimit", { limit: taskBatchLimit })
        : t(error === "stale" ? "errors.stale" : "errors.failed")}
    </p>
  );
}

export function TaskBatchFeedback({
  feedback,
  busy,
}: {
  feedback: ReturnType<typeof useTaskBatchFeedback>;
  busy: boolean;
}) {
  const t = useTranslations("time.batch");
  const { report, undone, undoError, undo } = feedback;
  if (!report)
    return undone ? (
      <p className="rounded-lg border p-3 text-sm" role="status">
        {t("undone")}
      </p>
    ) : null;
  const { targets, result } = report;
  const applied = result.results.filter((row) => row.status === "applied").length;
  const failures = result.results.filter((row) => row.status === "failed");
  const warnings = result.results.filter((row) => row.warning === "placement_reset");
  const targetName = (index: number) => {
    const task = targets[index];
    return [task.identifier, task.title].filter(Boolean).join(" · ");
  };
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">
          {t("report", {
            applied,
            skipped: result.results.length - applied - failures.length,
            failed: failures.length,
          })}
        </p>
        {result.group_id && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void undo()}>
            {t("undo")}
          </Button>
        )}
      </div>
      {(failures.length > 0 || warnings.length > 0) && (
        <ul className="list-disc space-y-1 break-words pl-5">
          {failures.map((entry) => (
            <li key={entry.index}>
              <span className="font-medium">{targetName(entry.index)}</span>
              <span className="ml-2">
                {t(
                  entry.code === "stale_revision"
                    ? "errors.stale"
                    : entry.code === "forbidden"
                      ? "errors.forbidden"
                      : entry.code === "subtask_completion_choice_required"
                        ? "errors.family"
                        : "errors.invalid",
                )}
              </span>
            </li>
          ))}
          {warnings.map((entry) => (
            <li key={`warning-${entry.index}`}>
              <span className="font-medium">{targetName(entry.index)}</span>
              <span className="ml-2">{t("placementReset")}</span>
            </li>
          ))}
        </ul>
      )}
      {undoError && (
        <p role="alert" className="text-destructive">
          {t(undoError === "stale" ? "errors.undoStale" : "errors.undoFailed")}
        </p>
      )}
    </div>
  );
}
