"use client";

import React, { useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { ArrowLeft, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  TimeTrashError,
  useTimeTrash,
  useTimeTrashMutation,
  type RestoreMode,
  type TrashAction,
  type TrashKind,
  type TrashRow,
} from "@/hooks/use-time-trash";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { TaskBatchRestore } from "./task-batch-restore";
import { TrackingTrash } from "./tracking-records";

type Tab = TrashKind | "all";
type Intent = { type: "purge" | "bindings" | "kept"; row: TrashRow };
const tabs: Tab[] = ["all", "project", "direction", "task", "goal"];
const actorFilters = ["anyone", "me", "others", "agents", "automation"] as const;
type ActorFilter = (typeof actorFilters)[number];
const selectClass = "h-10 w-full rounded-md border bg-background px-2 font-normal";
const rowKey = (row: TrashRow) => `${row.kind}:${row.id}`;
const bundleKey = (row: TrashRow) => `${row.bundle_kind}:${row.bundle_id}`;

function matchesActor(row: TrashRow, actor: ActorFilter, me: string) {
  switch (actor) {
    case "anyone":
      return true;
    case "me":
      return row.actor_id === me;
    case "others":
      return row.actor_kind === "human" && row.actor_id !== me;
    case "agents":
      return row.actor_kind === "agent";
    case "automation":
      return row.actor_kind === "system";
  }
}

export function TimeTrash({
  data,
  initialKind = "all",
  onBack,
  backLabel,
}: {
  data: TimeWorkspace;
  initialKind?: Tab;
  onBack?: () => void;
  backLabel?: string;
}) {
  const t = useTranslations("time.trash");
  const tracking = useTranslations("time.tracking");
  const catalog = useTranslations("time.catalog");
  const common = useTranslations("common");
  const format = useFormatter();
  const locale = useLocale();
  const zone = data.workspace.time_zone;
  const dayFormat = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const today = Date.parse(dayFormat.format(new Date()));
  const list = useTimeTrash(data.workspace.id);
  const mutation = useTimeTrashMutation(data.workspace.id);
  const [kind, setKind] = useState<Tab | "work">(initialKind);
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState("");
  const [actor, setActor] = useState<ActorFilter>("anyone");
  const [after, setAfter] = useState("");
  const [before, setBefore] = useState("");
  const [intent, setIntent] = useState<Intent>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const busy = mutation.isPending;
  const term = search.trim().toLocaleLowerCase(locale);
  const counts = { all: 0, project: 0, direction: 0, task: 0, goal: 0 };
  const rows: TrashRow[] = [];
  const allRows = list.data ?? [];
  const allByKey = new Map(allRows.map((row) => [rowKey(row), row]));
  const nested = new Map<string, TrashRow[]>();
  const bundleSizes = new Map<string, number>();
  for (const row of allRows) {
    const key = bundleKey(row);
    bundleSizes.set(key, (bundleSizes.get(key) ?? 0) + 1);
  }
  for (const row of allRows) {
    const date = dayFormat.format(new Date(row.deleted_at));
    if (
      (team && team !== row.team_id) ||
      !matchesActor(row, actor, data.me.id) ||
      (after && date < after) ||
      (before && date > before) ||
      (term &&
        ![row.title, row.identifier].some((value) =>
          value.toLocaleLowerCase(locale).includes(term),
        ))
    )
      continue;
    counts.all += 1;
    counts[row.kind] += 1;
    if (kind !== "all" && kind !== row.kind) continue;
    rows.push(row);
    if (bundleKey(row) !== rowKey(row)) {
      const group = nested.get(bundleKey(row));
      if (group) group.push(row);
      else nested.set(bundleKey(row), [row]);
    }
  }
  const displayed = new Set(rows.map(rowKey));
  const roots = rows.filter(
    (row) => rowKey(row) === bundleKey(row) || !displayed.has(bundleKey(row)),
  );
  const teams = new Set(allRows.map((row) => row.team_id));

  async function apply(
    row: TrashRow,
    action: { type: "restore"; mode: RestoreMode } | { type: "purge"; count: number },
  ) {
    setError("");
    setNotice("");
    try {
      const target: TrashAction = { id: row.id, kind: row.kind, revision: row.revision, ...action };
      await mutation.mutateAsync(target);
      setIntent(undefined);
      setNotice(
        t(
          action.type === "purge"
            ? "purged"
            : action.mode === "single" && row.blocker_kind
              ? "restoredWithout"
              : "restored",
        ),
      );
    } catch (reason) {
      setError(
        t(reason instanceof TimeTrashError && reason.code === "PT409" ? "changed" : "actionError"),
      );
    }
  }

  function restore(row: TrashRow, isBundle: boolean) {
    setError("");
    if (row.kind === "task") {
      if (row.blocker_kind) {
        setIntent({ type: "bindings", row });
        return;
      }
      if (row.kept_count) {
        setIntent({ type: "kept", row });
        return;
      }
    }
    void apply(row, { type: "restore", mode: isBundle ? "bundle" : "single" });
  }

  function renderRow(row: TrashRow, children: TrashRow[]) {
    const root = allByKey.get(bundleKey(row));
    const isNested = root && rowKey(root) !== rowKey(row);
    const isBundle = !isNested && (bundleSizes.get(rowKey(row)) ?? 0) > 1;
    const breadcrumb = [row.project_title, row.direction_title, row.parent_title]
      .filter(Boolean)
      .join(" › ");
    const date = new Date(row.deleted_at);
    const days = Math.max(0, Math.floor((today - Date.parse(dayFormat.format(date))) / 86_400_000));
    const actorName =
      row.actor_name ?? t(row.actor_kind === "system" ? "automation" : "unknownActor");
    const attribution = row.confirmed_by_name
      ? t("agentBy", { agent: actorName, person: row.confirmed_by_name })
      : actorName;
    return (
      <li key={rowKey(row)} className="min-w-0 px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-start gap-2 sm:items-center">
          {kind === "task" && row.can_restore && (
            <input
              type="checkbox"
              className="mt-2 size-4 shrink-0 accent-teal-700 sm:mt-0"
              aria-label={t("selectTask", { name: row.title })}
              checked={selectedIds.has(row.id)}
              disabled={busy}
              onChange={(event) => {
                const checked = event.target.checked;
                setSelectedIds((ids) => {
                  const next = new Set(ids);
                  if (checked) next.add(row.id);
                  else next.delete(row.id);
                  return next;
                });
              }}
            />
          )}
          <div className="min-w-48 flex-1 space-y-0.5">
            <p className="break-words text-sm font-medium">{row.title}</p>
            <p className="break-words text-xs text-muted-foreground">
              {row.kind === "task" ? t("taskType") : catalog(row.kind)} · {row.identifier}
              {breadcrumb && ` · ${breadcrumb}`}
            </p>
            <p className="text-xs text-muted-foreground">
              {attribution} ·{" "}
              {format.dateTime(date, { dateStyle: "medium", timeStyle: "short", timeZone: zone })} ·{" "}
              {t("age", { count: days })}
            </p>
            {row.blocker_kind && row.kind !== "task" && (
              <p className="text-xs text-muted-foreground">{catalog("restoreParent")}</p>
            )}
          </div>
          {row.can_restore && (!row.blocker_kind || row.kind === "task") && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => restore(row, isBundle)}
            >
              {catalog("restore")}
            </Button>
          )}
          {isNested && root.can_restore && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void apply(root, { type: "restore", mode: "bundle" })}
            >
              {t("restoreBundle")}
            </Button>
          )}
          {(row.can_purge || (row.can_restore && isBundle)) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={busy}
                  aria-label={catalog("actions", { name: row.title })}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {row.can_restore && isBundle && (
                  <DropdownMenuItem
                    onSelect={() => void apply(row, { type: "restore", mode: "single" })}
                  >
                    {t("restoreSingle")}
                  </DropdownMenuItem>
                )}
                {row.can_purge && (
                  <DropdownMenuItem
                    onSelect={() => {
                      setError("");
                      setIntent({ type: "purge", row });
                    }}
                  >
                    {catalog("purge")}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {children.length > 0 && (
          <details className="mt-2 rounded-md border bg-muted/25" open={term ? true : undefined}>
            <summary className="cursor-pointer rounded px-2 py-2 text-xs font-medium">
              {catalog("nested", { count: children.length })}
            </summary>
            <ul className="divide-y border-t">{children.map((child) => renderRow(child, []))}</ul>
          </details>
        )}
      </li>
    );
  }

  const intentTitle = intent?.type === "purge" ? catalog("purge") : catalog("restore");
  const intentText = !intent
    ? ""
    : intent.type === "purge"
      ? t("purgeCount", { name: intent.row.title, count: intent.row.purge_count - 1 })
      : intent.type === "bindings"
        ? intent.row.blocker_title
          ? t("blockedBy", { name: intent.row.blocker_title })
          : t("unavailableBinding")
        : t("keptChoice", { count: intent.row.kept_count });

  const heading = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{t("heading")}</h2>
        {onBack && (
          <Button variant="ghost" onClick={onBack}>
            <ArrowLeft aria-hidden />
            {backLabel ?? common("back")}
          </Button>
        )}
      </div>
      <div role="group" aria-label={t("type")} className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <Button
            key={tab}
            size="sm"
            variant={kind === tab ? "default" : "outline"}
            aria-pressed={kind === tab}
            onClick={() => {
              setKind(tab);
              setSelectedIds(new Set());
            }}
          >
            {t(tab)} <span className="tabular-nums">{counts[tab]}</span>
          </Button>
        ))}
        {data.settings?.show_time_tracking &&
          data.me.kind === "human" &&
          data.me.role !== "guest" && (
            <Button
              size="sm"
              aria-pressed={kind === "work"}
              variant={kind === "work" ? "default" : "outline"}
              onClick={() => setKind("work")}
            >
              {tracking("actual")}
            </Button>
          )}
      </div>
    </>
  );

  if (kind === "work")
    return (
      <section className="space-y-5">
        {heading}
        <TrackingTrash data={data} />
      </section>
    );
  return (
    <section className="space-y-5">
      {heading}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Label className="grid gap-1">
          {t("search")}
          <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Label>
        <Label className="grid gap-1">
          {t("team")}
          <select
            className={selectClass}
            value={team}
            onChange={(event) => setTeam(event.target.value)}
          >
            <option value="">{t("allTeams")}</option>
            {data.teams
              .filter((team) => teams.has(team.id))
              .map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
          </select>
        </Label>
        <Label className="grid gap-1">
          {t("actor")}
          <select
            className={selectClass}
            value={actor}
            onChange={(event) => setActor(event.target.value as ActorFilter)}
          >
            {actorFilters.map((filter) => (
              <option key={filter} value={filter}>
                {t(filter)}
              </option>
            ))}
          </select>
        </Label>
        <Label className="grid gap-1">
          {t("after")}
          <Input type="date" value={after} onChange={(event) => setAfter(event.target.value)} />
        </Label>
        <Label className="grid gap-1">
          {t("before")}
          <Input type="date" value={before} onChange={(event) => setBefore(event.target.value)} />
        </Label>
      </div>
      {kind === "task" && (
        <TaskBatchRestore
          workspaceId={data.workspace.id}
          items={rows
            .filter((row) => row.can_restore && selectedIds.has(row.id))
            .map((row) => ({
              task_id: row.id,
              revision: row.revision,
              title: row.title,
              identifier: row.identifier,
            }))}
          onRestored={() => setSelectedIds(new Set())}
          disabled={busy}
        />
      )}
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {error && !intent && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          {common("loading")}
        </p>
      ) : list.isError ? (
        <div role="alert" className="grid justify-items-start gap-2 text-sm">
          <p>{t("loadError")}</p>
          <Button variant="outline" onClick={() => void list.refetch()}>
            {common("retry")}
          </Button>
        </div>
      ) : roots.length ? (
        <ul className="divide-y rounded-xl border bg-card">
          {roots.map((row) => renderRow(row, nested.get(rowKey(row)) ?? []))}
        </ul>
      ) : (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground">
          {allRows.length ? t("emptyResults") : catalog("emptyTrash")}
        </p>
      )}
      {intent && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setIntent(undefined);
          }}
        >
          <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl p-5">
            <DialogHeader>
              <DialogTitle>{intentTitle}</DialogTitle>
              <DialogDescription>{intentText}</DialogDescription>
            </DialogHeader>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setIntent(undefined)}>
                {common("cancel")}
              </Button>
              {intent.type === "purge" ? (
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() =>
                    void apply(intent.row, { type: "purge", count: intent.row.purge_count })
                  }
                >
                  {catalog("purge")}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => void apply(intent.row, { type: "restore", mode: "single" })}
                  >
                    {t(intent.type === "bindings" ? "restoreWithout" : "restoreSingle")}
                  </Button>
                  {(intent.type !== "bindings" || intent.row.blocker_title) && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void apply(intent.row, {
                          type: "restore",
                          mode: intent.type === "bindings" ? "bindings" : "kept_children",
                        })
                      }
                    >
                      {t(intent.type === "bindings" ? "restoreWith" : "restoreKept")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
