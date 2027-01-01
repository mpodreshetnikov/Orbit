"use client";

import React, { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { taskViews, type TaskDueFilter, type TaskView } from "./task-views";
import { WorkDuration } from "./time-report-records";
import { useTrackingToday } from "./tracking-today";
import { trackingDayTotals } from "./tracking-today-model";

const emptyFilterValue = "__empty__";

export function TaskFilterSelect({
  label,
  value,
  onValueChange,
  emptyLabel,
  disabled,
  compact,
  children,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  emptyLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-end gap-1.5">
      <Label htmlFor={id} className={cn(compact && "sr-only")}>
        {label}
      </Label>
      <Select
        value={value || emptyFilterValue}
        onValueChange={(next) => onValueChange(next === emptyFilterValue ? "" : next)}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          className={cn(
            "h-10 min-w-0 gap-2 bg-background px-2 font-normal [&>span]:min-w-0 [&>span]:truncate [&>svg]:shrink-0",
            compact && "h-9 text-sm",
          )}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-[var(--radix-select-content-available-height)] min-w-[var(--radix-select-trigger-width)] max-w-[var(--radix-select-content-available-width)] break-words">
          {emptyLabel !== undefined && (
            <SelectItem value={emptyFilterValue}>{emptyLabel}</SelectItem>
          )}
          {children}
        </SelectContent>
      </Select>
    </div>
  );
}

const quickViews: TaskView[] = ["active", "done", "canceled", "all"];

export function TaskQuickViews({
  view,
  setView,
  disabled,
  showBlocked,
  onOpenTrash,
}: {
  view: TaskView;
  setView: (view: TaskView) => void;
  disabled?: boolean;
  showBlocked: boolean;
  onOpenTrash?: () => void;
}) {
  const t = useTranslations("time.task");
  const batch = useTranslations("time.batch");
  if (disabled)
    return (
      <span role="group" aria-label={t("view")} className="text-sm font-medium">
        {t(`views.${view}`)}
      </span>
    );
  return (
    <div
      role="group"
      aria-label={t("view")}
      className="contents sm:flex sm:min-w-0 sm:flex-wrap sm:items-center sm:gap-1"
    >
      <div className="flex w-full min-w-0 gap-0.5 overflow-x-auto rounded-lg bg-muted/50 p-0.5 sm:w-auto sm:flex-wrap">
        {quickViews.map((item) => (
          <Button
            key={item}
            type="button"
            size="sm"
            variant={view === item ? "secondary" : "ghost"}
            aria-pressed={view === item}
            className="h-8 px-1.5 sm:px-2.5"
            onClick={() => setView(item)}
          >
            {t(`views.${item}`)}
          </Button>
        ))}
        {onOpenTrash && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-1.5 sm:px-2"
            title={batch("deleted")}
            onClick={onOpenTrash}
          >
            <Trash2 aria-hidden className="sm:hidden" />
            <span className="max-sm:sr-only">{batch("deleted")}</span>
          </Button>
        )}
      </div>
      <TaskFilterSelect
        compact
        label={t("moreViews")}
        value={quickViews.includes(view) ? "" : view}
        emptyLabel={t("moreViews")}
        onValueChange={(value) => {
          if (value) setView(value as TaskView);
        }}
      >
        {taskViews
          .filter((item) => !quickViews.includes(item) && (showBlocked || item !== "blocked"))
          .map((item) => (
            <SelectItem value={item} key={item}>
              {t(`views.${item}`)}
            </SelectItem>
          ))}
      </TaskFilterSelect>
    </div>
  );
}

export function TaskDueDateFilter({
  value,
  onChange,
}: {
  value?: TaskDueFilter;
  onChange: (value?: TaskDueFilter) => void;
}) {
  const t = useTranslations("time.task");
  const modes = ["none", "overdue", "today", "range"] as const;
  return (
    <>
      <TaskFilterSelect
        label={t("dueDate")}
        value={value?.mode ?? ""}
        emptyLabel={t("any")}
        onValueChange={(mode) =>
          onChange(mode ? { mode: mode as TaskDueFilter["mode"] } : undefined)
        }
      >
        {modes.map((mode) => (
          <SelectItem key={mode} value={mode}>
            {t(`dueFilters.${mode}`)}
          </SelectItem>
        ))}
      </TaskFilterSelect>
      {value?.mode === "range" && (
        <>
          <Label className="grid gap-1.5">
            {t("dueFilters.from")}{" "}
            <Input
              type="date"
              value={value.from ?? ""}
              max={value.to || undefined}
              onChange={(event) => onChange({ ...value, from: event.target.value })}
            />
          </Label>
          <Label className="grid gap-1.5">
            {t("dueFilters.to")}{" "}
            <Input
              type="date"
              value={value.to ?? ""}
              min={value.from || undefined}
              onChange={(event) => onChange({ ...value, to: event.target.value })}
            />
          </Label>
        </>
      )}
    </>
  );
}

export function TaskListToday({
  workspaceId,
  memberId,
  date,
}: {
  workspaceId: string;
  memberId: string;
  date: string;
}) {
  const { query, slices, now } = useTrackingToday(workspaceId, memberId, date);
  const tracking = useTranslations("time.tracking");
  const common = useTranslations("common");
  return (
    <span className="col-start-3 row-start-1 flex items-center gap-1 text-xs text-muted-foreground">
      {tracking("today")}
      {query.isError ? (
        <span className="text-destructive">{tracking("recordUnavailable")}</span>
      ) : query.isPending ? (
        common("loading")
      ) : (
        <WorkDuration seconds={trackingDayTotals(slices, now).actual} />
      )}
    </span>
  );
}

export function TaskFilters({
  search,
  setSearch,
  count,
  heading,
  actions,
  createAction,
  onReset,
  primary,
  advanced,
}: {
  search: string;
  setSearch: (value: string) => void;
  count: number;
  heading?: ReactNode;
  actions?: ReactNode;
  createAction?: ReactNode;
  onReset: () => void;
  primary: ReactNode;
  advanced: ReactNode;
}) {
  const t = useTranslations("time.task");
  const catalog = useTranslations("time.catalog");
  const [open, setOpen] = useState(false);
  const extra = useId();
  return (
    <div className="space-y-2 sm:space-y-3">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 sm:flex sm:flex-wrap sm:justify-between">
        {heading}
        <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          {actions}
          <Button
            type="button"
            size="sm"
            variant={count ? "secondary" : "outline"}
            className="col-span-2 col-start-3 row-start-2 h-9 justify-self-end"
            aria-controls={extra}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <SlidersHorizontal aria-hidden />
            {t("compactFilters")}
            {count > 0 && ` · ${count}`}
          </Button>
          {createAction}
        </div>
      </div>
      <div className="relative min-w-0">
        <Search aria-hidden className="absolute top-3 left-3 size-4 text-muted-foreground" />
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={t("search")}
          placeholder={t("searchPlaceholder")}
          className="h-10 min-w-0 px-9 [&::-webkit-search-cancel-button]:appearance-none"
        />
        {search && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="absolute inset-y-0 right-0 size-10"
            aria-label={catalog("clearSearch")}
            onClick={() => setSearch("")}
          >
            <X aria-hidden />
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-between">{primary}</div>
      <div id={extra} hidden={!open} className="space-y-3 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2 text-sm font-medium">
          {t("filters")}
          <Button type="button" size="sm" variant="ghost" disabled={!count} onClick={onReset}>
            {t("resetFilters")}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {open && advanced}
        </div>
      </div>
    </div>
  );
}
