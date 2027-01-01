"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { taskBatchLimit, useTimeTaskBatch } from "@/hooks/use-time-task-batch";
import { TaskBatchDialog, type TaskBatchIntent, type TaskBatchOptions } from "./task-batch-dialog";
import {
  TaskBatchFeedback,
  TaskBatchFailure,
  type TaskBatchTarget,
  useTaskBatchFeedback,
} from "./task-batch-feedback";

const restoreOptions: TaskBatchOptions = {
  states: [],
  teams: [],
  projects: [],
  directions: [],
  people: [],
  labels: [],
};

export function TaskBatchRestore({
  workspaceId,
  items,
  disabled = false,
  onRestored,
}: {
  workspaceId: string;
  items: TaskBatchTarget[];
  disabled?: boolean;
  onRestored?: () => void;
}) {
  const t = useTranslations("time.batch");
  const batch = useTimeTaskBatch(workspaceId);
  const feedback = useTaskBatchFeedback(batch);
  const [intent, setIntent] = useState<TaskBatchIntent>();
  const busy = feedback.applying;
  return (
    <>
      {items.length > 0 && (
        <Button
          variant="outline"
          disabled={disabled || busy || items.length > taskBatchLimit}
          onClick={() => {
            feedback.setError(undefined);
            setIntent({ targets: items, initial: "restore" });
          }}
        >
          {t("restoreSelected", { count: items.length })}
        </Button>
      )}
      {items.length > taskBatchLimit && <TaskBatchFailure error="limit" />}
      <TaskBatchFeedback feedback={feedback} busy={disabled || busy} />
      {intent && (
        <TaskBatchDialog
          intent={intent}
          options={restoreOptions}
          busy={busy}
          offline={disabled}
          error={feedback.error}
          close={() => setIntent(undefined)}
          apply={async (action) => {
            if (await feedback.apply(intent.targets, action)) {
              setIntent(undefined);
              onRestored?.();
            }
          }}
        />
      )}
    </>
  );
}
