"use client";

import React, { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { taskBatchLimit } from "@/hooks/use-time-task-batch";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { cn } from "@/lib/utils";
import { changeTaskSelection, taskBatchItems } from "./task-batch-model";

export function useTaskListSelection() {
  const [picked, setPicked] = useState(new Map<string, number>());
  const [phoneMode, setPhoneMode] = useState(false);
  const anchor = useRef<string | undefined>(undefined);

  function clear() {
    anchor.current = undefined;
    setPicked(new Map());
  }

  return {
    picked,
    phoneMode,
    clear,
    togglePhone: () => {
      if (phoneMode) clear();
      setPhoneMode(!phoneMode);
    },
    toggle(id: string, shift: boolean, visible: readonly TimeTask[]) {
      const byId = new Map(visible.map((row) => [row.id, row.revision]));
      const next = changeTaskSelection(
        new Set(picked.keys()),
        [...byId.keys()],
        id,
        shift ? anchor.current : undefined,
      );
      if (next.size > taskBatchLimit) return false;
      anchor.current = id;
      setPicked(new Map([...next].map((item) => [item, picked.get(item) ?? byId.get(item)!])));
      return true;
    },
    items(visible: readonly TimeTask[]) {
      return taskBatchItems(visible, new Set(picked.keys())).map((item) => ({
        ...item,
        revision: picked.get(item.task_id) ?? item.revision,
      }));
    },
  };
}

export function TaskSelectionBox({
  title,
  checked,
  phoneMode,
  disabled,
  toggle,
}: {
  title: string;
  checked: boolean;
  phoneMode: boolean;
  disabled: boolean;
  toggle: (shift: boolean) => void;
}) {
  const t = useTranslations("time.batch");
  return (
    <label
      className={cn(
        "relative size-11 shrink-0 place-items-center sm:grid sm:w-8",
        phoneMode ? "grid" : "hidden",
      )}
    >
      <input
        type="checkbox"
        className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
        aria-label={t("selectTask", { title })}
        checked={checked}
        disabled={disabled}
        readOnly
        onClick={(event) => toggle(event.shiftKey)}
      />
      <span className="pointer-events-none grid size-4 place-items-center rounded border border-muted-foreground peer-checked:border-primary peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-50">
        {checked && <Check aria-hidden className="size-3 text-primary-foreground" />}
      </span>
    </label>
  );
}

export function TaskBatchBar({
  count,
  busy,
  selection,
  sorting,
  canSort,
  toggleSelecting,
  toggleSorting,
  edit,
  attachGoal,
}: {
  count: number;
  busy: boolean;
  selection: ReturnType<typeof useTaskListSelection>;
  sorting: boolean;
  canSort: boolean;
  toggleSelecting: () => void;
  toggleSorting: () => void;
  edit: () => void;
  attachGoal?: () => void;
}) {
  const t = useTranslations("time.batch");
  const weekText = useTranslations("time.taskWeek");
  return (
    <div className={cn("flex flex-wrap items-center gap-2", count === 0 && "sm:hidden")}>
      <Button
        variant="outline"
        className="min-h-11 sm:hidden"
        disabled={busy}
        aria-pressed={selection.phoneMode && !sorting}
        onClick={toggleSelecting}
      >
        {t(selection.phoneMode && !sorting ? "doneSelecting" : "selectTasks")}
      </Button>
      {canSort && (
        <Button
          variant="outline"
          className="min-h-11 sm:hidden"
          disabled={busy}
          aria-pressed={sorting}
          onClick={toggleSorting}
        >
          {t(sorting ? "doneSorting" : "sorting")}
        </Button>
      )}
      {sorting && (
        <p className="w-full text-sm text-muted-foreground sm:hidden">{t("sortingHint")}</p>
      )}
      {count > 0 && (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {t("selected", { count })}
          </p>
          <Button className="min-h-11 sm:min-h-9" disabled={busy} onClick={edit}>
            {t("edit")}
          </Button>
          {attachGoal && (
            <Button
              className="min-h-11 sm:min-h-9"
              variant="outline"
              disabled={busy}
              onClick={attachGoal}
            >
              {weekText("attachGoal")}
            </Button>
          )}
          <Button
            className="min-h-11 sm:min-h-9"
            variant="ghost"
            disabled={busy}
            onClick={selection.clear}
          >
            {t("clear")}
          </Button>
        </>
      )}
    </div>
  );
}
