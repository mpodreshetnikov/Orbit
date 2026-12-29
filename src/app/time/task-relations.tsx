"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useTimeTaskReference, type TimeTask } from "@/hooks/use-time-tasks";
import type { TaskRelation } from "@/hooks/use-time-task-features";
import type { SaveTaskFeature } from "./task-labels";
import { TaskSelect } from "./task-dialog";

export type TaskLinkChoice = {
  task: TimeTask;
  identifier: string;
  aliases: string[];
  editable: boolean;
  context?: string;
};
const relationModes = ["blocks", "blockedBy", "related", "duplicate"] as const;
type RelationMode = (typeof relationModes)[number];

export function TaskLinkPicker({
  workspaceId,
  choices,
  selected,
  select,
}: {
  workspaceId: string;
  choices: TaskLinkChoice[];
  selected?: string;
  select: (id: string | undefined) => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const locale = useLocale();
  const [search, setSearch] = useState("");
  const reference = useTimeTaskReference(workspaceId, search);
  const needle = search.trim().toLocaleLowerCase(locale);
  const exact = (choice: TaskLinkChoice) =>
    Boolean(
      needle &&
      (reference.data === choice.task.id ||
        choice.task.id === needle ||
        [choice.identifier, ...choice.aliases].some(
          (value) => value.toLocaleLowerCase(locale) === needle,
        )),
    );
  const matches = choices
    .filter(
      ({ task, identifier, aliases }) =>
        !needle ||
        reference.data === task.id ||
        task.id === needle ||
        [task.title, identifier, ...aliases].some((value) =>
          value.toLocaleLowerCase(locale).includes(needle),
        ),
    )
    .sort((a, b) => Number(exact(b)) - Number(exact(a)));
  const visible = matches.slice(0, 12);
  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label={t("findTask")}
        placeholder={t("findTask")}
        maxLength={500}
        value={search}
        onChange={(event) => {
          select(undefined);
          setSearch(event.target.value);
        }}
      />
      {visible.length ? (
        <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border">
          {visible.map(({ task, identifier, context }) => (
            <li key={task.id}>
              <button
                type="button"
                className="w-full break-words px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                aria-pressed={selected === task.id}
                onClick={() => select(task.id)}
              >
                <span className="mr-2 font-mono text-xs text-muted-foreground">{identifier}</span>
                {task.title}
                {context && <span className="block text-xs text-muted-foreground">{context}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {reference.isFetching ? common("loading") : t("noMatchingTasks")}
        </p>
      )}
      {matches.length > visible.length && (
        <p className="text-xs text-muted-foreground">{t("refineTaskSearch")}</p>
      )}
    </div>
  );
}

export function TaskRelations({
  workspaceId,
  task,
  choices,
  relations,
  editable,
  busy,
  offline,
  error,
  save,
  openTask,
}: {
  workspaceId: string;
  task: TimeTask;
  choices: TaskLinkChoice[];
  relations: TaskRelation[];
  editable: boolean;
  busy: boolean;
  offline: boolean;
  error: string | null;
  save: SaveTaskFeature;
  openTask: (id: string) => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [adding, setAdding] = useState(false);
  const [mode, setMode] = useState<RelationMode>("related");
  const [selected, setSelected] = useState<string>();
  const byId = new Map(choices.map((choice) => [choice.task.id, choice]));
  const options = choices.filter((choice) => choice.task.id !== task.id && choice.editable);
  const target = selected ? byId.get(selected) : undefined;
  const linked = relations.flatMap((relation) => {
    const outgoing = relation.task_id === task.id;
    if (!outgoing && relation.related_task_id !== task.id) return [];
    const other = byId.get(outgoing ? relation.related_task_id : relation.task_id);
    if (!other) return [];
    const mode =
      relation.type === "blocks"
        ? outgoing
          ? "blocks"
          : "blockedBy"
        : relation.type === "duplicate"
          ? outgoing
            ? "duplicate"
            : "duplicatesThis"
          : "related";
    return [{ relation, other, mode }];
  });

  function addRelation() {
    if (!target?.editable || !editable || busy || offline) return;
    const reverse = mode === "blockedBy";
    const anchor = reverse ? target.task : task;
    void save({
      type: "addRelation",
      taskId: anchor.id,
      revision: anchor.revision,
      relatedId: reverse ? task.id : target.task.id,
      relation: reverse ? "blocks" : mode,
    }).then((success) => {
      if (success) setAdding(false);
    });
  }

  return (
    <section className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Link2 aria-hidden className="size-4" />
          {t("relations")}
        </h3>
        {editable && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || offline}
            onClick={() => {
              setSelected(undefined);
              setMode("related");
              setAdding(true);
            }}
          >
            {t("addRelation")}
          </Button>
        )}
      </div>
      {!linked.length && <p className="text-sm text-muted-foreground">{t("noRelations")}</p>}
      {!!linked.length && (
        <ul className="divide-y rounded-lg border">
          {linked.map(({ relation, other, mode }) => (
            <li key={relation.id} className="flex min-w-0 items-center gap-2 p-2">
              <button
                type="button"
                className="min-w-0 flex-1 break-words rounded text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                onClick={() => openTask(other.task.id)}
              >
                <span className="block text-xs text-muted-foreground">{t(`relation.${mode}`)}</span>
                <span className="mr-2 font-mono text-xs text-muted-foreground">
                  {other.identifier}
                </span>
                {other.task.title}
              </button>
              {editable && other.editable && (
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-9 shrink-0"
                  disabled={busy || offline}
                  aria-label={t("removeRelation", { id: other.identifier })}
                  onClick={() =>
                    void save({
                      type: "removeRelation",
                      taskId: task.id,
                      revision: task.revision,
                      relationId: relation.id,
                    })
                  }
                >
                  <X aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setAdding(false);
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5"
          >
            <DialogHeader>
              <DialogTitle>{t("addRelation")}</DialogTitle>
            </DialogHeader>
            <TaskSelect
              label={t("relationType")}
              value={mode}
              onChange={(event) => setMode(event.target.value as RelationMode)}
            >
              {relationModes.map((item) => (
                <option key={item} value={item}>
                  {t(`relation.${item}`)}
                </option>
              ))}
            </TaskSelect>
            <TaskLinkPicker
              workspaceId={workspaceId}
              choices={options}
              selected={selected}
              select={setSelected}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setAdding(false)}>
                {common("cancel")}
              </Button>
              <Button disabled={!target?.editable || busy || offline} onClick={addRelation}>
                {t("linkTask")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

export function TaskParentPicker({
  workspaceId,
  choices,
  busy,
  error,
  close,
  save,
}: {
  workspaceId: string;
  choices: TaskLinkChoice[];
  busy: boolean;
  error: string | null;
  close: () => void;
  save: (parentId: string) => Promise<boolean>;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  const [selected, setSelected] = useState<string>();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5">
        <DialogHeader>
          <DialogTitle>{t("makeSubtask")}</DialogTitle>
          <DialogDescription>{t("parentPlacementHint")}</DialogDescription>
        </DialogHeader>
        <TaskLinkPicker
          workspaceId={workspaceId}
          choices={choices}
          selected={selected}
          select={setSelected}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={close}>
            {common("cancel")}
          </Button>
          <Button
            disabled={busy || !selected || !choices.some((choice) => choice.task.id === selected)}
            onClick={() => {
              if (selected)
                void save(selected).then((success) => {
                  if (success) close();
                });
            }}
          >
            {t("confirmParent")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
