"use client";

import React, { useCallback, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { TimeTask, TimeTaskAction } from "@/hooks/use-time-tasks";

type NewTaskKind = "sibling" | "subtask";
type Draft = {
  anchor: TimeTask;
  fallbackRow: string;
  depth: number;
  kind: "rename" | NewTaskKind;
  title: string;
  requestId: string;
};

type InlineTaskActions = {
  lookup: (id: string) => TimeTask | undefined;
  depth: (task: TimeTask) => number;
  canWrite: (task: TimeTask) => boolean;
  canCreate: (task: TimeTask, kind: NewTaskKind, depth: number) => boolean;
  save: (action: TimeTaskAction) => Promise<string | null | undefined>;
  reset: () => void;
  onCreated: (task: TimeTask, continuing: boolean) => void;
  busy: boolean;
  offline: boolean;
  error: string | null;
};

export type LeaveInlineTask = (run: () => void) => void;

export function useTaskInlineEdit() {
  const [draft, setDraft] = useState<Draft>();
  const [exit, setExit] = useState<{ run: () => void }>();
  const currentDraft = useRef<Draft>(undefined);
  const saving = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  const changeDraft = useCallback((next?: Draft) => {
    currentDraft.current = next;
    setDraft(next);
  }, []);

  const beforeLeaving = useCallback<LeaveInlineTask>(
    (run) => {
      const active = currentDraft.current;
      if (active && saving.current) return;
      const original = active?.kind === "rename" ? active.anchor.title.trim() : "";
      if (active && active.title.trim() !== original) {
        setExit({ run });
      } else {
        if (active) changeDraft();
        run();
      }
    },
    [changeDraft],
  );

  function start(task: TimeTask, actions: InlineTaskActions) {
    beforeLeaving(() => {
      if (actions.busy || actions.offline || !actions.canWrite(task)) return;
      actions.reset();
      changeDraft({
        anchor: task,
        fallbackRow: task.id,
        depth: actions.depth(task),
        kind: "rename",
        title: task.title,
        requestId: crypto.randomUUID(),
      });
    });
  }

  function targetForDraft(active: Draft, actions: InlineTaskActions) {
    const live = actions.lookup(active.anchor.id);
    // A follow-up draft can be opened before the new row reaches the list cache.
    const task = live ?? active.anchor;
    const depth = live ? actions.depth(live) : active.depth;
    const allowed =
      actions.canWrite(task) &&
      (active.kind === "rename" || actions.canCreate(task, active.kind, depth));
    return { task, depth, allowed };
  }

  async function submit(actions: InlineTaskActions, next?: NewTaskKind) {
    if (!draft || saving.current || actions.busy || actions.offline) return;
    const { task, depth, allowed } = targetForDraft(draft, actions);
    const title = draft.title.trim();
    if (!title || !allowed) return;
    saving.current = true;
    try {
      let anchor: TimeTask | undefined = task;
      let anchorDepth = depth;
      if (draft.kind === "rename") {
        if (title !== draft.anchor.title.trim()) {
          await actions.save({
            type: "update",
            id: task.id,
            revision: draft.anchor.revision,
            patch: { title },
          });
        }
      } else {
        const parentId = draft.kind === "subtask" ? task.id : task.parent_task_id;
        const id = await actions.save({
          type: "create",
          title,
          teamId: task.team_id,
          requestId: draft.requestId,
          fields: parentId
            ? { parent_task_id: parentId }
            : { project_id: task.project_id, direction_id: task.direction_id },
          ...(task.project_id ? { requireLinkedProjectTeam: true } : {}),
        });
        anchor = id ? { ...task, id, title, parent_task_id: parentId } : undefined;
        if (draft.kind === "subtask") anchorDepth += 1;
      }
      const continuing = Boolean(
        !exit && next && anchor && actions.canCreate(anchor, next, anchorDepth),
      );
      if (draft.kind !== "rename" && anchor) actions.onCreated(anchor, continuing);
      if (exit) {
        setExit(undefined);
        changeDraft();
        exit.run();
      } else if (continuing && next && anchor) {
        changeDraft({
          anchor,
          fallbackRow: draft.fallbackRow,
          depth: anchorDepth,
          kind: next,
          title: "",
          requestId: crypto.randomUUID(),
        });
      } else {
        changeDraft();
      }
    } catch {
      // The write error is rendered beside the preserved draft.
    } finally {
      saving.current = false;
    }
  }

  function rowId(isVisible: (id: string) => boolean) {
    return draft && (isVisible(draft.anchor.id) ? draft.anchor.id : draft.fallbackRow);
  }

  function editor(actions: InlineTaskActions) {
    if (!draft) return null;
    const kind = draft.kind === "sibling" && draft.anchor.parent_task_id ? "subtask" : draft.kind;
    return (
      <TaskInlineEditor
        key={draft.requestId}
        inputRef={input}
        kind={kind}
        value={draft.title}
        busy={actions.busy || actions.offline || !targetForDraft(draft, actions).allowed}
        error={exit ? null : actions.error}
        onChange={(title) => changeDraft({ ...draft, title })}
        onSave={(next) => void submit(actions, next)}
        onCancel={() => {
          if (!saving.current && !actions.busy) {
            const list = input.current?.closest("[data-task-list], [data-project-task-list]");
            const title = (id: string) =>
              Array.from(
                list?.querySelectorAll<HTMLButtonElement>(
                  "[data-task-row-title], [data-project-task-title]",
                ) ?? [],
              ).find(
                (button) => (button.dataset.taskRowTitle ?? button.dataset.projectTaskTitle) === id,
              );
            actions.reset();
            changeDraft();
            requestAnimationFrame(() =>
              (title(draft.anchor.id) ?? title(draft.fallbackRow))?.focus(),
            );
          }
        }}
      />
    );
  }

  function prompt(actions: InlineTaskActions) {
    if (!exit || !draft) return null;
    return (
      <TaskInlinePrompt
        busy={actions.busy}
        canSave={
          !actions.offline && Boolean(draft.title.trim()) && targetForDraft(draft, actions).allowed
        }
        error={actions.error}
        onSave={() => void submit(actions)}
        onCancel={() => {
          setExit(undefined);
          requestAnimationFrame(() => input.current?.focus());
        }}
        onDiscard={() => {
          setExit(undefined);
          changeDraft();
          actions.reset();
          exit.run();
        }}
      />
    );
  }

  return { draft, beforeLeaving, start, rowId, editor, prompt };
}

export function TaskInlineEditor({
  inputRef,
  value,
  kind,
  busy,
  error,
  onChange,
  onSave,
  onCancel,
}: {
  inputRef?: React.Ref<HTMLInputElement>;
  value: string;
  kind: "rename" | "sibling" | "subtask";
  busy: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onSave: (next?: "sibling" | "subtask") => void;
  onCancel: () => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const label = t(kind === "rename" ? "title" : kind === "subtask" ? "newSubtask" : "newTask");
  return (
    <form
      className="space-y-1"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          ref={inputRef}
          autoFocus
          required
          aria-label={label}
          placeholder={label}
          value={value}
          readOnly={busy}
          onChange={(event) => onChange(event.target.value)}
          maxLength={500}
          className="h-9 min-w-0"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
            if (event.key === "Enter") {
              event.preventDefault();
              onSave(event.shiftKey ? "subtask" : "sibling");
            }
          }}
        />
        <Button type="submit" size="sm" disabled={busy || !value.trim()}>
          {common("save")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

export function TaskInlinePrompt({
  busy,
  canSave,
  error,
  onSave,
  onDiscard,
  onCancel,
}: {
  busy: boolean;
  canSave: boolean;
  error: string | null;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent aria-describedby={undefined} className="w-[calc(100%-2rem)] rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("inlineUnsaved")}</DialogTitle>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>
            {common("cancel")}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onDiscard}>
            {t("discardInline")}
          </Button>
          <Button type="button" disabled={busy || !canSave} onClick={onSave}>
            {common("save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
