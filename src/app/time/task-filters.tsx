"use client";

import React, { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ChevronDown, Search, SlidersHorizontal } from "lucide-react";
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

const emptyFilterValue = "__empty__";

export function TaskFilterSelect({
  label,
  value,
  onValueChange,
  emptyLabel,
  disabled,
  children,
}: {
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  emptyLabel?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 content-end gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select
        value={value || emptyFilterValue}
        onValueChange={(next) => onValueChange(next === emptyFilterValue ? "" : next)}
        disabled={disabled}
      >
        <SelectTrigger
          id={id}
          className="h-10 min-w-0 gap-2 bg-background px-2 font-normal [&>span]:min-w-0 [&>span]:truncate [&>svg]:shrink-0"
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

export function TaskFilters({
  search,
  setSearch,
  count,
  primary,
  advanced,
}: {
  search: string;
  setSearch: (value: string) => void;
  count: number;
  primary: ReactNode;
  advanced: ReactNode;
}) {
  const t = useTranslations("time.task");
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const controls = useId();
  const extra = useId();
  return (
    <div className="space-y-2 rounded-xl border bg-card p-2.5 sm:space-y-3 sm:p-4">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="absolute top-3 left-3 size-4 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t("search")}
            placeholder={t("searchPlaceholder")}
            className="h-10 min-w-0 pl-9"
          />
        </div>
        <Button
          type="button"
          className="h-10 shrink-0 gap-1.5 px-2.5 sm:hidden"
          variant={count ? "secondary" : "outline"}
          aria-expanded={phoneOpen}
          aria-controls={controls}
          onClick={() => setPhoneOpen(!phoneOpen)}
        >
          <SlidersHorizontal aria-hidden />
          {t("compactFilters")}
          {count > 0 && ` · ${count}`}
        </Button>
      </div>
      <div id={controls} className={cn("space-y-2 sm:block sm:space-y-3", !phoneOpen && "hidden")}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{primary}</div>
        <button
          type="button"
          className="hidden min-h-8 items-center gap-1 rounded text-sm text-muted-foreground hover:text-foreground sm:inline-flex"
          aria-controls={extra}
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen(!advancedOpen)}
        >
          <ChevronDown aria-hidden className={cn("size-4", advancedOpen && "rotate-180")} />
          {t("filters")}
          {count > 0 && ` · ${count}`}
        </button>
        <div
          id={extra}
          className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3", !advancedOpen && "sm:hidden")}
        >
          {(advancedOpen || phoneOpen) && advanced}
        </div>
      </div>
    </div>
  );
}
