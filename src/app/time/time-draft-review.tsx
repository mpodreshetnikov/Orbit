"use client";

import React, { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  TimeDraftError,
  useTimeDraftMutation,
  useTimeDraftPreview,
  type DraftPreviewOperation,
  type TimeDraft,
} from "@/hooks/use-time-drafts";
import { useTimeTasks } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import type { Json } from "@/types/database";
import { taskIdentifier } from "./task-views";
import {
  attentionDraftOperation,
  changeDraftSelection,
  draftFieldChanges,
  draftOperationSubject,
  knownDraftOperation,
} from "./time-draft-model";

type ReviewProps = { data: TimeWorkspace; draft: TimeDraft; onBack: () => void };
const emptyOperations: DraftPreviewOperation[] = [];

export function DraftReview({ data, draft, onBack }: ReviewProps) {
  const t = useTranslations("time.drafts");
  const common = useTranslations("common");
  const taskText = useTranslations("time.task");
  const planText = useTranslations("time.planner");
  const locale = useLocale();
  const [manualSelection, setManualSelection] = useState<Set<string>>();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<{ code?: string; operation?: string }>();
  const request = useRef<{ hash: string; id: string }>(null);
  const workspaceId = data.workspace.id;
  const before = useTimeDraftPreview(workspaceId, draft.id, draft.revision);
  const tasks = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimeDraftMutation(workspaceId);
  const operations = before.data?.operations ?? emptyOperations;
  const open = draft.status === "proposed" || draft.status === "stale";
  const expired = Date.parse(draft.expires_at) <= Date.now();
  const canDecide = data.me.role !== "guest";
  const available = canDecide && draft.status === "proposed" && !expired;
  const canReject = canDecide && open && !expired;
  const candidates = manualSelection
    ? operations
    : operations.filter((operation) => !attentionDraftOperation(operation.op_type));
  const selected = operations.reduce(
    (picked, operation) =>
      knownDraftOperation(operation.op_type) &&
      (!manualSelection || manualSelection.has(operation.op_key))
        ? changeDraftSelection(candidates, picked, operation.op_key, true)
        : picked,
    new Set<string>(),
  );
  const keys = operations.filter(({ op_key }) => selected.has(op_key)).map(({ op_key }) => op_key);
  const originalKeys = before.data?.op_keys;
  const partial =
    !originalKeys ||
    keys.length !== originalKeys.length ||
    keys.some((key) => !originalKeys.includes(key));
  const exact = useTimeDraftPreview(
    workspaceId,
    draft.id,
    draft.revision,
    keys,
    available && partial && keys.length > 0,
  );
  const preview = partial ? exact.data : before.data;
  const byKey = new Map(preview?.operations.map((operation) => [operation.op_key, operation]));
  const previewError =
    before.isError || tasks.isError || catalog.isError || (partial && exact.isError);
  const ready =
    available &&
    !mutation.isPending &&
    preview &&
    !tasks.isPending &&
    !catalog.isPending &&
    !previewError &&
    !before.isFetching &&
    !(partial && exact.isFetching) &&
    keys.length > 0 &&
    keys.length === selected.size &&
    preview.op_keys.length === keys.length &&
    preview.operations.length === keys.length &&
    keys.every((key) => preview.op_keys.includes(key) && byKey.has(key)) &&
    preview.operations.every(
      (operation) => operation.status === "pending" && !operation.error_code,
    );
  const approval = ready ? preview : undefined;
  const rejection = canReject && !mutation.isPending ? reject : undefined;
  const zone = data.settings.time_zone ?? data.workspace.time_zone;
  const stamp = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  });
  const agent =
    data.members.find((member) => member.id === draft.agent_member_id)?.display_name ??
    t("assistant");
  const role = data.members.find((member) => member.id === draft.sponsor_member_id)?.display_name;

  function fail(error: unknown) {
    setFailure(error instanceof TimeDraftError ? { code: error.code, operation: error.opKey } : {});
  }
  function approve(preview: NonNullable<typeof before.data>) {
    if (request.current?.hash !== preview.preview_hash)
      request.current = { hash: preview.preview_hash, id: crypto.randomUUID() };
    setFailure(undefined);
    void mutation
      .mutateAsync({ type: "confirm", preview, requestId: request.current.id })
      .catch(fail);
  }
  function reject() {
    setFailure(undefined);
    void mutation
      .mutateAsync({ type: "reject", draft, note: note.trim() || undefined })
      .then(() => setRejecting(false))
      .catch(fail);
  }

  const titleOf = (operation: DraftPreviewOperation) =>
    knownDraftOperation(operation.op_type)
      ? t(`operations.${operation.op_type.replace(".", "_")}`)
      : t("unknownOperation");
  function operationName(key: string) {
    const index = operations.findIndex((op) => op.op_key === key);
    return index < 0 ? t("unavailableValue") : `${index + 1}. ${titleOf(operations[index])}`;
  }
  function show(field: string, value: Json | undefined): string {
    if (value === undefined || value === null || value === "") return t("emptyValue");
    if (typeof value === "boolean") return t(value ? "yes" : "no");
    if (Array.isArray(value)) return value.map((item) => show(field, item)).join(", ");
    if (typeof value === "object") return JSON.stringify(value, null, 2);
    if (
      typeof value === "number" &&
      (field === "priority" || field === "priority_override") &&
      value >= 0 &&
      value <= 4
    )
      return taskText(`priorities.p${value}`);
    if (typeof value !== "string") return String(value);
    if (
      field === "time_mode" &&
      (value === "timed" || value === "date_only" || value === "all_day")
    )
      return planText(value === "timed" ? "timed" : value === "date_only" ? "noTime" : "allDay");
    if (field === "kind" && (value === "task" || value === "meeting"))
      return t(value === "task" ? "taskKind" : "meetingKind");
    if (field === "due_date" || field === "plan_date") {
      const day = new Date(`${value}T00:00:00Z`);
      if (Number.isFinite(day.getTime()))
        return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          day,
        );
    }
    if (field === "start_at" || field === "end_at" || field === "starts_at")
      return Number.isFinite(Date.parse(value)) ? stamp.format(new Date(value)) : value;
    if (field === "team_id")
      return data.teams.find((team) => team.id === value)?.name ?? t("unavailableValue");
    if (field === "project_id")
      return (
        catalog.data?.projects.find((project) => project.id === value)?.name ??
        t("unavailableValue")
      );
    if (field === "direction_id")
      return (
        catalog.data?.directions.find((direction) => direction.id === value)?.name ??
        t("unavailableValue")
      );
    if (field === "state_id")
      return tasks.data?.states.find((state) => state.id === value)?.name ?? t("unavailableValue");
    if (field === "task_id" || field === "parent_task_id") {
      if (value.startsWith("$")) return operationName(value.slice(1));
      const task = tasks.data?.tasks.find((task) => task.id === value);
      return task
        ? `${taskIdentifier(task, data.teams.find((team) => team.id === task.team_id)?.key)} · ${task.title}`
        : t("unavailableValue");
    }
    if (field.endsWith("_member_id"))
      return (
        data.members.find((member) => member.id === value)?.display_name ?? t("unavailableValue")
      );
    return value;
  }

  return (
    <div className="grid min-w-0 gap-3">
      <Button variant="ghost" size="sm" className="w-fit" onClick={onBack}>
        <ArrowLeft aria-hidden />
        {t("back")}
      </Button>
      <header className="grid min-w-0 gap-1">
        <h3 className="break-words text-lg font-semibold">{draft.title}</h3>
        <p className="break-words text-sm text-muted-foreground">
          {agent}
          {role && ` · ${t("sponsor", { name: role })}`}
        </p>
        <p className="text-sm text-muted-foreground">
          {t(`statuses.${expired && open ? "expired" : draft.status}`)} ·{" "}
          {t("deadline", { at: stamp.format(new Date(draft.expires_at)) })}
        </p>
        {draft.rationale && (
          <div className="mt-1 min-w-0 rounded-lg bg-muted p-3 text-sm">
            <p className="text-xs font-medium text-muted-foreground">{t("assistantText")}</p>
            <p className="whitespace-pre-wrap break-words">{draft.rationale}</p>
          </div>
        )}
      </header>
      {(before.isPending || tasks.isPending || catalog.isPending) && (
        <p role="status">{common("loading")}</p>
      )}
      {previewError && (
        <div className="flex flex-wrap justify-between gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("previewError")}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void before.refetch();
              if (tasks.isError) void tasks.refetch();
              if (catalog.isError) void catalog.refetch();
              if (partial && keys.length) void exact.refetch();
            }}
          >
            {common("retry")}
          </Button>
        </div>
      )}
      {!!operations.length && (
        <ol className="grid min-w-0 gap-2">
          {operations.map((original, index) => {
            const operation = byKey.get(original.op_key) ?? original;
            const label = titleOf(operation);
            const changes = draftFieldChanges(operation);
            const creating = operation.op_type.endsWith(".create");
            const subject = draftOperationSubject(operation);
            const rowFailure = failure?.operation === operation.op_key ? failure : undefined;
            const operationError = operation.error_code ?? rowFailure?.code;
            const editable =
              operation.status === "pending" &&
              !operation.error_code &&
              knownDraftOperation(operation.op_type);
            return (
              <li className="grid min-w-0 gap-2 rounded-lg border p-3" key={operation.op_key}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {available ? (
                    <label className="flex min-h-8 min-w-0 items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-teal-700"
                        checked={selected.has(operation.op_key)}
                        disabled={
                          (!editable && !selected.has(operation.op_key)) || mutation.isPending
                        }
                        onChange={(event) =>
                          setManualSelection(
                            changeDraftSelection(
                              operations,
                              selected,
                              operation.op_key,
                              event.target.checked,
                            ),
                          )
                        }
                      />
                      <span className="text-xs tabular-nums text-muted-foreground" aria-hidden>
                        {index + 1}.
                      </span>
                      {label}
                    </label>
                  ) : (
                    <h4 className="min-w-0 break-words font-medium">{label}</h4>
                  )}
                  {attentionDraftOperation(operation.op_type) && (
                    <span className="flex items-center gap-1 text-xs font-medium text-amber-900 dark:text-amber-200">
                      <CircleAlert aria-hidden className="size-3" />
                      {t("attention")}
                    </span>
                  )}
                  {(operation.status !== "pending" || operation.error_code) && (
                    <span className="text-xs text-muted-foreground">
                      {t(`opStatuses.${operation.status}`)}
                    </span>
                  )}
                </div>
                {subject && <p className="break-words text-sm text-muted-foreground">{subject}</p>}
                {operation.depends_on.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {t("depends", { keys: operation.depends_on.map(operationName).join(", ") })}
                  </p>
                )}
                {changes.length ? (
                  <dl className="grid min-w-0 gap-2 text-sm">
                    {changes.map(({ name, before, earlier, after }) => (
                      <div key={name} className="grid min-w-0 gap-1 border-t pt-2">
                        <dt className="font-medium">
                          {t.has(`fields.${name}`)
                            ? t(`fields.${name}`)
                            : name.replaceAll("_", " ")}
                        </dt>
                        <dd className={creating ? "min-w-0" : "grid min-w-0 gap-2 sm:grid-cols-2"}>
                          {!creating && (
                            <div className="min-w-0 rounded bg-muted p-2">
                              <p className="text-xs text-muted-foreground">{t("before")}</p>
                              <p className="whitespace-pre-wrap break-words">
                                {show(name, before)}
                              </p>
                              {earlier !== undefined && (
                                <p className="mt-1 whitespace-pre-wrap break-words text-xs text-muted-foreground">
                                  {t("earlier", { value: show(name, earlier) })}
                                </p>
                              )}
                            </div>
                          )}
                          <div className="min-w-0 rounded bg-teal-50 p-2 dark:bg-teal-950/50">
                            {!creating && (
                              <p className="text-xs text-muted-foreground">{t("after")}</p>
                            )}
                            <p className="whitespace-pre-wrap break-words">{show(name, after)}</p>
                          </div>
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <div className="grid grid-cols-2 gap-2 text-sm">
                    <div className="min-w-0 rounded bg-muted p-2">
                      <p className="text-xs text-muted-foreground">{t("before")}</p>
                      <p className="break-words">{subject || t("existing")}</p>
                    </div>
                    <div className="min-w-0 rounded bg-teal-50 p-2 dark:bg-teal-950/50">
                      <p className="text-xs text-muted-foreground">{t("after")}</p>
                      <p className="break-words">{label}</p>
                    </div>
                  </div>
                )}
                {(operation.error_code || rowFailure) && (
                  <p role={rowFailure ? "alert" : undefined} className="text-sm text-destructive">
                    {t.has(`errors.${operationError}`)
                      ? t(`errors.${operationError}`)
                      : t("operationFailed")}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {draft.status === "confirmed" && (
        <p role="status" className="rounded-lg border p-3 text-sm">
          {t("outcome", { applied: draft.ops_applied, skipped: draft.ops_skipped })}
        </p>
      )}
      {draft.decision_note && (
        <p className="whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-sm">
          {draft.decision_note}
        </p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {t(failure.code === "PT409" || failure.code === "stale_revision" ? "stale" : "saveError")}
        </p>
      )}
      {canReject && (
        <div className="sticky -bottom-4 z-10 -mb-4 grid min-w-0 gap-2 border-t bg-background pt-2 pb-4 sm:-bottom-6 sm:-mb-6 sm:pb-6">
          {rejecting && (
            <label className="grid gap-1.5 text-sm font-medium">
              {t("decisionNote")}
              <Textarea
                maxLength={1000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          )}
          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            {rejecting ? (
              <>
                <Button
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => setRejecting(false)}
                >
                  {common("cancel")}
                </Button>
                <Button variant="destructive" disabled={!rejection} onClick={rejection}>
                  {t("reject")}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => setRejecting(true)}
                >
                  {t("rejectOpen")}
                </Button>
                <Button disabled={!approval} onClick={approval && (() => approve(approval))}>
                  {t("confirm", { count: keys.length })}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
