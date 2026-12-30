"use client";

import React, { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { TaskLabel, TaskFeatureAction } from "@/hooks/use-time-task-features";
import { TaskSelect, type TaskChoice } from "./task-dialog";

export type SaveTaskFeature = (action: TaskFeatureAction) => Promise<boolean>;

export function TaskLabelChip({
  label,
  remove,
  scope,
}: {
  label: TaskLabel;
  remove?: () => void;
  scope?: string;
}) {
  const t = useTranslations("time.task");
  return (
    <span
      title={scope ? `${label.name} · ${scope}` : label.name}
      className="inline-flex max-w-full items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-xs"
    >
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full bg-muted-foreground"
        style={{ backgroundColor: label.color }}
      />
      <span className="min-w-0 truncate">{label.name}</span>
      {scope && <span className="min-w-0 max-w-24 truncate text-muted-foreground">· {scope}</span>}
      {remove && (
        <button
          type="button"
          className="grid size-7 shrink-0 place-items-center rounded hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={t("removeLabel", { name: label.name })}
          onClick={remove}
        >
          <X aria-hidden className="size-3" />
        </button>
      )}
    </span>
  );
}

export function TaskLabels({
  labels,
  assigned,
  teamId,
  editable,
  onChange,
  scope,
}: {
  labels: TaskLabel[];
  assigned: TaskLabel[];
  teamId: string;
  editable: boolean;
  onChange: (id: string, assigned: boolean) => void;
  scope: (label: TaskLabel) => string;
}) {
  const t = useTranslations("time.task");
  const applied = new Set(assigned.map((label) => label.id));
  const usedGroups = new Set(assigned.map((label) => label.parent_label_id).filter(Boolean));
  const options = labels.filter(
    (label) =>
      !label.archived_at &&
      !label.is_group &&
      (!label.team_id || label.team_id === teamId) &&
      !applied.has(label.id),
  );
  const names = new Map(labels.map((label) => [label.id, label.name]));
  return (
    <section className="min-w-0 space-y-2">
      <h3 className="flex items-center gap-2 font-semibold">
        <Tag aria-hidden className="size-4" />
        {t("labels")}
      </h3>
      {assigned.length ? (
        <div className="flex flex-wrap gap-1.5">
          {assigned.map((label) => (
            <TaskLabelChip
              label={label}
              key={label.id}
              scope={scope(label)}
              remove={editable ? () => onChange(label.id, false) : undefined}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("noLabels")}</p>
      )}
      {editable && options.length > 0 && (
        <TaskSelect
          label={t("assignLabel")}
          value=""
          onChange={(event) => onChange(event.target.value, true)}
        >
          <option value="">{t("chooseLabel")}</option>
          {options.map((label) => (
            <option
              key={label.id}
              value={label.id}
              disabled={Boolean(label.parent_label_id && usedGroups.has(label.parent_label_id))}
            >
              {label.parent_label_id
                ? `${names.get(label.parent_label_id) ?? t("labelGroup")} · `
                : ""}
              {label.name} · {scope(label)}
            </option>
          ))}
        </TaskSelect>
      )}
    </section>
  );
}

export function TaskLabelManager({
  labels,
  scopes,
  busy,
  offline,
  error,
  close,
  save,
}: {
  labels: TaskLabel[];
  scopes: TaskChoice[];
  busy: boolean;
  offline: boolean;
  error: string | null;
  close: () => void;
  save: SaveTaskFeature;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [scope, setScope] = useState(scopes[0]?.id ?? "");
  const [adding, setAdding] = useState(false);
  const [group, setGroup] = useState(false);
  const [parent, setParent] = useState("");
  const scoped = labels.filter((label) => (label.team_id ?? "") === scope);
  const groups = scoped.filter((label) => label.is_group && !label.archived_at);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || offline || !scopes.some((option) => option.id === scope)) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    if (!name) return;
    const color = String(data.get("color") ?? "");
    void save({
      type: "createLabel",
      name,
      color,
      teamId: scope || undefined,
      parentId: !group && parent ? parent : undefined,
      group,
    }).then((saved) => {
      if (saved) {
        setAdding(false);
        setGroup(false);
        setParent("");
      }
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5"
      >
        <DialogHeader>
          <DialogTitle>{t("labels")}</DialogTitle>
        </DialogHeader>
        <TaskSelect
          label={t("labelScope")}
          value={scope}
          disabled={busy}
          onChange={(event) => {
            setScope(event.target.value);
            setParent("");
          }}
        >
          {scopes.map((option) => (
            <option value={option.id} key={option.id}>
              {option.name}
            </option>
          ))}
        </TaskSelect>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {adding ? (
          <form onSubmit={submit} className="space-y-3 rounded-lg border p-3">
            <Label className="grid gap-1.5">
              {t("labelName")}
              <Input name="name" required maxLength={200} pattern={String.raw`.*\S.*`} autoFocus />
            </Label>
            <Label className="grid gap-1.5">
              {t("labelColor")}
              <Input name="color" type="color" defaultValue="#0d9488" />
            </Label>
            <Label className="flex min-h-9 items-center gap-2">
              <input
                type="checkbox"
                checked={group}
                onChange={(event) => setGroup(event.target.checked)}
              />
              {t("labelGroup")}
            </Label>
            {!group && groups.length > 0 && (
              <TaskSelect
                label={t("parentLabelGroup")}
                value={parent}
                onChange={(event) => setParent(event.target.value)}
              >
                <option value="">{t("none")}</option>
                {groups.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
              </TaskSelect>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setAdding(false)}
              >
                {common("cancel")}
              </Button>
              <Button type="submit" disabled={busy || offline}>
                {t(busy ? "saving" : "create")}
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <Button disabled={busy || offline} onClick={() => setAdding(true)}>
              {t("newLabel")}
            </Button>
          </div>
        )}
        {scoped.length > 0 ? (
          <ul className="divide-y rounded-lg border">
            {scoped.map((label) => (
              <li className="flex flex-wrap items-center justify-between gap-2 p-2" key={label.id}>
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <TaskLabelChip label={label} />
                  {label.is_group && t("labelGroup")}
                  {label.archived_at && t("views.archive")}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy || offline}
                  aria-label={t(label.archived_at ? "restoreLabelNamed" : "archiveLabelNamed", {
                    name: label.name,
                  })}
                  onClick={() =>
                    void save({
                      type: "archiveLabel",
                      labelId: label.id,
                      revision: label.revision,
                      archived: !label.archived_at,
                    })
                  }
                >
                  {t(label.archived_at ? "restoreLabel" : "archiveLabel")}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t("noLabels")}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
