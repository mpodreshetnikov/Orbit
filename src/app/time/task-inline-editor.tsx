"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function TaskInlineEditor({
  value,
  kind,
  busy,
  error,
  onChange,
  onSave,
  onCancel,
}: {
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
          autoFocus
          required
          aria-label={label}
          placeholder={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={500}
          className="h-9 min-w-0"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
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
