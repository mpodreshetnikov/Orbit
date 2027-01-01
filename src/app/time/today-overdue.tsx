"use client";

import React, { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { MoreHorizontal } from "lucide-react";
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
import { useTimePlanMutation, type TimePlan, type TimePlanAction } from "@/hooks/use-time-plans";
import { overduePlanMove } from "./today-model";
import { PlanSlotClock } from "./week-plan-day";
import { shiftPlanDate, type PlanSlot } from "./week-plan-model";

type ReviewAction = { moveTo: string } | { type: "trash" | "cancel" };

export function TodayOverdue({
  workspaceId,
  slots,
  today,
  zone,
  onClose,
}: {
  workspaceId: string;
  slots: PlanSlot[];
  today: string;
  zone: string;
  onClose: () => void;
}) {
  const t = useTranslations("time.today");
  const format = useFormatter();
  const common = useTranslations("common");
  const mutation = useTimePlanMutation(workspaceId);
  const [pickedDate, setPickedDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState(0);
  const allEditable = slots.filter((slot) => slot.editable).map((slot) => slot.plan);

  async function apply(plans: TimePlan[], command: ReviewAction) {
    setBusy(true);
    setFailures(0);
    const now = new Date();
    const writes = plans.map(
      (plan): TimePlanAction =>
        "moveTo" in command
          ? overduePlanMove(plan, command.moveTo, zone, now)
          : { type: "apply", plan, change: command },
    );
    const results = await Promise.allSettled(writes.map((write) => mutation.mutateAsync(write)));
    setFailures(results.filter((result) => result.status === "rejected").length);
    setBusy(false);
  }

  function actions(plans: TimePlan[], title?: string) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size={title ? "icon" : "sm"}
            variant="outline"
            disabled={!plans.length || busy}
            aria-label={title ? t("reviewActions", { title }) : undefined}
          >
            {title ? <MoreHorizontal aria-hidden /> : t("reviewAll", { count: plans.length })}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void apply(plans, { moveTo: today })}>
            {t("moveToday")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void apply(plans, { moveTo: shiftPlanDate(today, 1) })}>
            {t("moveTomorrow")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!pickedDate || pickedDate < today}
            onSelect={() => void apply(plans, { moveTo: pickedDate })}
          >
            {t("moveSelected")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void apply(plans, { type: "trash" })}>
            {t("returnToTasks")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void apply(plans, { type: "cancel" })}>
            {t("cancelSlot")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto motion-reduce:animate-none">
        <DialogHeader>
          <DialogTitle>{t("reviewOverdue")}</DialogTitle>
          <DialogDescription>{t("overdueCount", { count: slots.length })}</DialogDescription>
        </DialogHeader>
        {allEditable.length > 0 && (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
              {t("moveDate")}
              <Input
                type="date"
                min={today}
                value={pickedDate}
                onChange={(event) => setPickedDate(event.target.value)}
                disabled={busy}
              />
            </label>
            {actions(allEditable)}
          </div>
        )}
        {busy && (
          <p role="status" className="text-sm text-muted-foreground">
            {common("loading")}
          </p>
        )}
        {failures > 0 && (
          <p role="alert" className="text-sm text-destructive">
            {t("reviewError", { count: failures })}
          </p>
        )}
        {slots.length > 0 && (
          <ul className="divide-y rounded-lg border px-3">
            {slots.map((slot) => {
              const title = slot.title ?? t("task");
              return (
                <li key={slot.plan.id} className="flex min-w-0 items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{title}</p>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {format.dateTime(new Date(`${slot.plan.plan_date}T00:00:00Z`), {
                        dateStyle: "medium",
                        timeZone: "UTC",
                      })}{" "}
                      · <PlanSlotClock plan={slot.plan} />
                    </p>
                  </div>
                  {slot.editable && actions([slot.plan], title)}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
