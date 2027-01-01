"use client";

import React from "react";
import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TimeTask } from "@/hooks/use-time-tasks";
import { useTrackingTimer } from "./tracking-timer";

type TaskRowAction = { label: string; run: () => void; destructive?: boolean };

export function TaskRowMenu({
  task,
  actions,
  busy,
}: {
  task: TimeTask;
  actions: (TaskRowAction | false | undefined)[];
  busy: boolean;
}) {
  const t = useTranslations("time.task");
  const trackingText = useTranslations("time.tracking");
  const tracking = useTrackingTimer();
  const items = actions.filter((action): action is TaskRowAction => Boolean(action));
  if (tracking?.canUse && tracking.show && !task.archived_at) {
    const timer = tracking.query?.data;
    if (
      timer?.state &&
      !timer.sessions.some(
        (session) => session.task_id === task.id && !session.finished_at && !session.deleted_at,
      )
    ) {
      items.unshift({
        label: trackingText("parallel"),
        run: () =>
          tracking.open({ kind: "picker", mode: "add_parallel", target: { taskId: task.id } }),
      });
    }
    items.unshift({
      label: trackingText("start"),
      run: () => tracking.openStart({ taskId: task.id }),
    });
  }
  if (!items.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-11 shrink-0 sm:size-9"
          disabled={busy}
          aria-label={t("taskActions", { title: task.title })}
        >
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            className={item.destructive ? "text-destructive focus:text-destructive" : undefined}
            onSelect={item.run}
          >
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
