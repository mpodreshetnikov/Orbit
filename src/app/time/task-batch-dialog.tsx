"use client";

import React, { useState } from "react";
import { useTranslations } from "next-intl";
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
import type { TaskBatchAction } from "@/hooks/use-time-task-batch";
import { TaskSelect } from "./task-dialog";
import { TaskBatchFailure, type TaskBatchTarget } from "./task-batch-feedback";

const actions = [
  "complete",
  "reopen",
  "cancel",
  "state",
  "priority",
  "estimate",
  "addLabel",
  "removeLabel",
  "assignee",
  "project",
  "direction",
  "team",
  "unplanned",
  "planned",
  "archive",
  "unarchive",
  "trash",
  "restore",
] as const;
export type TaskBatchChoice = (typeof actions)[number];
type Choice = { id: string; name: string };
export type TaskBatchOptions = {
  states: (Choice & { type: string })[];
  labels: Choice[];
  people: Choice[];
  teams: Choice[];
  projects: Choice[];
  directions: (Choice & { projectId: string })[];
  allArchived?: boolean;
  canArchive?: boolean;
  hasSubtasks?: boolean;
  needsCloseMode?: boolean;
  blockers?: string[];
};

export type TaskBatchIntent = {
  targets: TaskBatchTarget[];
  initial?: TaskBatchChoice;
  action?: TaskBatchAction;
  destination?: string;
};

function outgoingAction(
  choice: TaskBatchChoice | "",
  value: string,
  direction: string,
  mode: "" | "all" | "parent",
  keepChildren: boolean,
): TaskBatchAction | undefined {
  switch (choice) {
    case "":
      return;
    case "complete":
    case "cancel":
      return { type: choice, ...(mode ? { mode } : {}) };
    case "reopen":
      return { type: "reopen" };
    case "state":
      return value ? { type: "state", state_id: value, ...(mode ? { mode } : {}) } : undefined;
    case "priority":
      return value ? { type: "priority", priority: Number(value) } : undefined;
    case "estimate":
      return { type: "estimate", estimate: value === "" ? null : Number(value) };
    case "addLabel":
    case "removeLabel":
      return value
        ? { type: "label", label_id: value, assigned: choice === "addLabel" }
        : undefined;
    case "assignee":
      return value
        ? { type: "assignee", assignee_member_id: value === "none" ? null : value }
        : undefined;
    case "project":
      return value
        ? {
            type: "move",
            project_id: value === "none" ? null : value,
            direction_id: direction || null,
          }
        : undefined;
    case "direction":
      return value ? { type: "move", direction_id: value === "none" ? null : value } : undefined;
    case "team":
      return value ? { type: "move", team_id: value } : undefined;
    case "unplanned":
    case "planned":
      return { type: "unplanned", is_unplanned: choice === "unplanned" };
    case "archive":
    case "unarchive":
    case "restore":
      return { type: choice };
    case "trash":
      return { type: "trash", keep_children: keepChildren };
  }
}

export function TaskBatchDialog({
  intent,
  options,
  busy,
  offline,
  error,
  close,
  apply,
}: {
  intent: TaskBatchIntent;
  options: TaskBatchOptions;
  busy: boolean;
  offline: boolean;
  error?: string;
  close: () => void;
  apply: (action: TaskBatchAction) => void;
}) {
  const t = useTranslations("time.batch");
  const task = useTranslations("time.task");
  const common = useTranslations("common");
  const [choice, setChoice] = useState<TaskBatchChoice | "">(intent.initial ?? "");
  const [value, setValue] = useState("");
  const [direction, setDirection] = useState("");
  const [mode, setMode] = useState<"" | "parent" | "all">("");
  const [keepChildren, setKeepChildren] = useState(false);
  const { targets } = intent;
  const stateType =
    choice === "state" ? options.states.find((item) => item.id === value)?.type : undefined;
  const closes =
    choice === "complete" ||
    choice === "cancel" ||
    stateType === "completed" ||
    stateType === "canceled";
  const warnBlocked = choice === "complete" || stateType === "completed" || stateType === "started";
  const blockers = options.blockers ?? [];
  const familyChoice = closes && options.needsCloseMode;
  const warning = intent.action?.type === "move" ? "project" : choice;
  const caution =
    warning === "trash" ||
    warning === "archive" ||
    warning === "project" ||
    warning === "direction" ||
    warning === "team" ||
    warning === "cancel" ||
    warning === "restore"
      ? warning
      : undefined;
  const action = intent.action ?? outgoingAction(choice, value, direction, mode, keepChildren);
  const fixed = Boolean(intent.action || intent.initial);
  const disabled = busy || offline;
  const fields: Partial<Record<TaskBatchChoice, { label: string; choices: Choice[] }>> = {
    state: { label: task("status"), choices: options.states },
    priority: {
      label: task("priority"),
      choices: [0, 1, 2, 3, 4].map((id) => ({ id: String(id), name: task(`priorities.p${id}`) })),
    },
    addLabel: { label: t("label"), choices: options.labels },
    removeLabel: { label: t("label"), choices: options.labels },
    assignee: {
      label: task("assignee"),
      choices: [{ id: "none", name: task("unassigned") }, ...options.people],
    },
    project: {
      label: task("project"),
      choices: [{ id: "none", name: task("noProject") }, ...options.projects],
    },
    direction: {
      label: task("direction"),
      choices: [{ id: "none", name: task("noDirection") }, ...options.directions],
    },
    team: { label: task("team"), choices: options.teams },
  };
  const field = choice ? fields[choice] : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5 motion-reduce:animate-none">
        <DialogHeader>
          <DialogTitle>
            {intent.action?.type === "move"
              ? t("moveTo", { destination: intent.destination ?? "" })
              : intent.initial
                ? t(`actions.${intent.initial}`)
                : t("edit")}
          </DialogTitle>
          <DialogDescription className="break-words">
            {targets.length === 1 ? targets[0].title : t("selected", { count: targets.length })}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (action && !disabled && (!familyChoice || mode)) apply(action);
          }}
        >
          {!fixed && (
            <TaskSelect
              label={t("action")}
              value={choice}
              disabled={disabled}
              onChange={(event) => {
                setChoice(event.target.value as TaskBatchChoice);
                setValue("");
                setDirection("");
                setMode("");
              }}
            >
              <option value="">{t("chooseAction")}</option>
              {actions
                .filter((item) => {
                  if (options.allArchived) return item === "unarchive" || item === "trash";
                  if (item === "unarchive" || item === "restore") return false;
                  if (item === "archive") return options.canArchive;
                  if (item === "addLabel" || item === "removeLabel")
                    return options.labels.length > 0;
                  return true;
                })
                .map((item) => (
                  <option key={item} value={item}>
                    {t(`actions.${item}`)}
                  </option>
                ))}
            </TaskSelect>
          )}
          {field && (
            <TaskSelect
              label={field.label}
              value={value}
              disabled={disabled}
              onChange={(event) => {
                setValue(event.target.value);
                setDirection("");
                setMode("");
              }}
            >
              <option value="">{t("chooseValue")}</option>
              {field.choices.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </TaskSelect>
          )}
          {choice === "project" && value && value !== "none" && (
            <TaskSelect
              label={task("direction")}
              value={direction}
              disabled={disabled}
              onChange={(event) => setDirection(event.target.value)}
            >
              <option value="">{task("noDirection")}</option>
              {options.directions
                .filter((item) => item.projectId === value)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </TaskSelect>
          )}
          {choice === "estimate" && (
            <Label className="grid gap-1.5">
              {task("estimate")}
              <Input
                type="number"
                min={0}
                step={1}
                value={value}
                disabled={disabled}
                onChange={(event) => setValue(event.target.value)}
              />
              <span className="text-sm font-normal text-muted-foreground">{t("estimateHint")}</span>
            </Label>
          )}
          {familyChoice && (
            <TaskSelect
              label={task("subtasks")}
              value={mode}
              disabled={disabled}
              onChange={(event) => setMode(event.target.value as typeof mode)}
            >
              <option value="">{t("chooseValue")}</option>
              <option value="parent">{t("selectedOnly")}</option>
              <option value="all">{t("includeSubtasks")}</option>
            </TaskSelect>
          )}
          {choice === "trash" && options.hasSubtasks && (
            <TaskSelect
              label={task("subtasks")}
              value={keepChildren ? "keep" : "trash"}
              disabled={disabled}
              onChange={(event) => setKeepChildren(event.target.value === "keep")}
            >
              <option value="trash">{t("trashSubtasks")}</option>
              <option value="keep">{t("keepSubtasks")}</option>
            </TaskSelect>
          )}
          {warnBlocked && blockers.length > 0 && (
            <div className="space-y-1 rounded-lg border p-3 text-sm">
              <p>{task("blockedWarning")}</p>
              <ul className="list-disc break-words pl-5">
                {blockers.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {caution && (
            <p role="note" className="rounded-lg border p-3 text-sm">
              {t(`caution.${caution}`)}
            </p>
          )}
          <TaskBatchFailure error={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {common("cancel")}
            </Button>
            <Button
              type="submit"
              variant={choice === "trash" ? "destructive" : "default"}
              disabled={disabled || !action || (familyChoice && !mode)}
            >
              {choice === "trash" ? t("actions.trash") : common("apply")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
