"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TimeTaskAction, TimeTaskDetail } from "@/hooks/use-time-tasks";
import type { TaskDescriptionDraft } from "./task-description";
import { editableFields, editedFields, taskFieldPatch, type EditableFields } from "./task-views";

export type TaskPlacementFields = {
  team_id: string;
  project_id: string;
  direction_id: string;
  delegate_member_id: string;
};

type UpdateAction = Extract<TimeTaskAction, { type: "update" }>;
type SaveAction = (action: TimeTaskAction) => Promise<boolean>;

type Editor = {
  baseline: TimeTaskDetail;
  fields: EditableFields;
  baselinePlacement: TaskPlacementFields;
  placement: TaskPlacementFields;
  paused: boolean;
};

const descriptionDelay = 700;

export function useTaskCardEditor({
  detail,
  placement,
  latestRevision,
  canSave,
  canFlush,
  save,
  resetError,
  descriptionDrafts,
}: {
  detail: TimeTaskDetail;
  placement: TaskPlacementFields;
  latestRevision: number;
  canSave: boolean;
  canFlush: boolean;
  save: SaveAction;
  resetError: () => void;
  descriptionDrafts?: Map<string, TaskDescriptionDraft>;
}) {
  const [editor, setEditor] = useState<Editor>();
  const [saving, setSaving] = useState<"description" | "fields">();
  const [owner] = useState(() => Symbol());
  const [localDrafts] = useState(() => new Map<string, TaskDescriptionDraft>());
  const drafts = descriptionDrafts ?? localDrafts;
  const active = useRef<Promise<boolean> | null>(null);
  const stale = Boolean(editor && editor.baseline.revision < latestRevision);
  const dirtyDescription = Boolean(
    editor && editor.fields.description !== (editor.baseline.description ?? ""),
  );

  function remember(value: string, baseline: TimeTaskDetail, paused: boolean) {
    if (value === (baseline.description ?? "") && !active.current) {
      drafts.delete(detail.id);
      return;
    }
    drafts.set(detail.id, {
      revision: baseline.revision,
      description: baseline.description ?? "",
      value,
      owner,
      paused,
    });
  }

  function start() {
    const retained = drafts.get(detail.id);
    const baseline = retained
      ? { ...detail, revision: retained.revision, description: retained.description }
      : detail;
    if (retained) remember(retained.value, baseline, retained.paused);
    resetError();
    setEditor({
      baseline,
      fields: {
        ...editableFields(detail),
        description: retained?.value ?? detail.description ?? "",
      },
      baselinePlacement: placement,
      placement,
      paused: retained?.paused ?? false,
    });
  }

  function cancel() {
    if (active.current) return;
    drafts.delete(detail.id);
    setEditor(undefined);
    resetError();
  }

  function changeField(key: keyof EditableFields, value: string) {
    if (editor && key === "description") remember(value, editor.baseline, false);
    setEditor(
      (current) =>
        current && {
          ...current,
          fields: { ...current.fields, [key]: value },
          paused: key === "description" ? false : current.paused,
        },
    );
  }

  function changePlacement(
    changes: Partial<TaskPlacementFields>,
    fields?: Partial<EditableFields>,
  ) {
    setEditor(
      (current) =>
        current && {
          ...current,
          fields: { ...current.fields, ...fields },
          placement: { ...current.placement, ...changes },
        },
    );
  }

  function rebase() {
    if (!editor || detail.revision !== latestRevision || active.current) return;
    const fields = {
      ...editableFields(detail),
      ...editedFields(editableFields(editor.baseline), editor.fields),
    };
    remember(fields.description, detail, true);
    setEditor({
      baseline: detail,
      fields,
      baselinePlacement: placement,
      placement: {
        team_id:
          editor.placement.team_id === editor.baselinePlacement.team_id
            ? placement.team_id
            : editor.placement.team_id,
        project_id:
          editor.placement.project_id === editor.baselinePlacement.project_id
            ? placement.project_id
            : editor.placement.project_id,
        direction_id:
          editor.placement.direction_id === editor.baselinePlacement.direction_id
            ? placement.direction_id
            : editor.placement.direction_id,
        delegate_member_id:
          editor.placement.delegate_member_id === editor.baselinePlacement.delegate_member_id
            ? placement.delegate_member_id
            : editor.placement.delegate_member_id,
      },
      paused: true,
    });
    resetError();
  }

  const write = useCallback(
    (revision: number, patch: UpdateAction["patch"], mode: "description" | "fields") => {
      setSaving(mode);
      const request = save({ type: "update", id: detail.id, revision, patch }).then((success) => {
        const current = drafts.get(detail.id);
        if (current?.owner === owner && current.revision === revision) {
          if (!success) {
            drafts.set(detail.id, { ...current, paused: true });
          } else if (
            patch.description !== undefined &&
            current.value === (patch.description ?? "")
          ) {
            drafts.delete(detail.id);
          } else if (patch.description !== undefined) {
            // A successful changed description advances exactly one revision in time_update_task.
            drafts.set(detail.id, {
              ...current,
              revision: revision + 1,
              description: patch.description ?? "",
            });
          }
        }
        active.current = null;
        setSaving(undefined);
        return success;
      });
      active.current = request;
      return request;
    },
    [detail.id, drafts, owner, save],
  );

  const saveDescription = useCallback(
    async (draft: TaskDescriptionDraft) => {
      const success = await write(
        draft.revision,
        { description: draft.value || null },
        "description",
      );
      setEditor((current) => {
        if (!current || current.baseline.revision !== draft.revision) return current;
        if (!success) return { ...current, paused: true };
        return {
          ...current,
          baseline: {
            ...current.baseline,
            revision: draft.revision + 1,
            description: draft.value || null,
          },
        };
      });
    },
    [write],
  );

  useEffect(() => {
    if (!editor || !canSave || saving || stale || editor.paused || !dirtyDescription) return;
    const timer = setTimeout(() => {
      const draft = drafts.get(detail.id);
      if (draft?.owner === owner && !draft.paused && !active.current) {
        void saveDescription(draft);
      }
    }, descriptionDelay);
    return () => clearTimeout(timer);
  }, [editor, canSave, saving, stale, dirtyDescription, drafts, detail.id, owner, saveDescription]);

  function flush() {
    if (stale || !canFlush) return;
    function flushDraft() {
      const draft = drafts.get(detail.id);
      if (draft?.owner === owner && !draft.paused && draft.description !== draft.value) {
        void saveDescription(draft);
      }
    }
    if (active.current) {
      void active.current.then((success) => {
        if (success) flushDraft();
      });
    } else if (canSave) {
      flushDraft();
    }
  }

  async function submit() {
    if (!editor || !canSave || stale || active.current || !editor.fields.title.trim()) return false;
    const from = editor.baselinePlacement;
    const to = editor.placement;
    const patch: UpdateAction["patch"] = {
      ...taskFieldPatch(editor.baseline, editor.fields),
      ...(from.team_id !== to.team_id && { team_id: to.team_id }),
      ...(from.project_id !== to.project_id && { project_id: to.project_id || null }),
      ...(from.direction_id !== to.direction_id && { direction_id: to.direction_id || null }),
      ...(from.delegate_member_id !== to.delegate_member_id && {
        delegate_member_id: to.delegate_member_id || null,
      }),
    };
    if (Object.keys(patch).length && !(await write(editor.baseline.revision, patch, "fields"))) {
      setEditor((current) => current && { ...current, paused: true });
      return false;
    }
    if (drafts.get(detail.id)?.owner === owner) drafts.delete(detail.id);
    setEditor(undefined);
    return true;
  }

  return {
    editor,
    stale,
    saving,
    dirtyDescription,
    hasRetainedDraft: drafts.has(detail.id),
    start,
    cancel,
    changeField,
    changePlacement,
    rebase,
    submit,
    flush,
  };
}
