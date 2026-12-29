"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { TimeTask, TimeTaskState } from "@/hooks/use-time-tasks";

export type TaskTransition = {
  task: TimeTask;
  state: TimeTaskState;
  family: boolean;
  openCount: number;
  blockers: string[];
};

export function TaskTransitionDialog({
  transition,
  busy,
  offline,
  error,
  close,
  proceed,
}: {
  transition: TaskTransition;
  busy: boolean;
  offline: boolean;
  error: string | null;
  close: () => void;
  proceed: (mode?: "all" | "parent") => void;
}) {
  const t = useTranslations("time.task");
  const common = useTranslations("common");
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5">
        <DialogHeader>
          <DialogTitle>
            {t(
              transition.family
                ? transition.state.type === "canceled"
                  ? "cancelParent"
                  : "completeParent"
                : "taskBlocked",
            )}
          </DialogTitle>
          <DialogDescription className="break-words">{transition.task.title}</DialogDescription>
        </DialogHeader>
        {transition.family && (
          <p className="text-sm">{t("openSubtasks", { count: transition.openCount })}</p>
        )}
        {transition.blockers.length > 0 && (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <p>{t("blockedWarning")}</p>
            <ul className="list-disc space-y-1 pl-4">
              {transition.blockers.map((blocker) => (
                <li key={blocker} className="break-words">
                  {blocker}
                </li>
              ))}
            </ul>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={close}>
            {common("cancel")}
          </Button>
          {transition.family ? (
            <>
              <Button
                variant="outline"
                disabled={busy || offline}
                onClick={() => proceed("parent")}
              >
                {t("onlyParent")}
              </Button>
              <Button disabled={busy || offline} onClick={() => proceed("all")}>
                {t(transition.state.type === "canceled" ? "cancelWholeFamily" : "completeAll")}
              </Button>
            </>
          ) : (
            <Button disabled={busy || offline} onClick={() => proceed()}>
              {t("continueTransition")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
