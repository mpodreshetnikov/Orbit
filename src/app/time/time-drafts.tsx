"use client";

import React, { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, ChevronRight, ClipboardList } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTimeDrafts, type TimeDraft } from "@/hooks/use-time-drafts";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { DraftReview } from "./time-draft-review";

function awaiting(draft: TimeDraft) {
  return (
    (draft.status === "proposed" || draft.status === "stale") &&
    Date.parse(draft.expires_at) > Date.now()
  );
}

export function DraftInboxEntry({ data, onOpen }: { data: TimeWorkspace; onOpen: () => void }) {
  const t = useTranslations("time.drafts");
  const query = useTimeDrafts(data.workspace.id);
  const hasAgent = data.members.some(
    (member) => member.kind === "agent" && member.status === "active",
  );
  const count = query.data?.filter(awaiting).length ?? 0;
  if (!hasAgent && !query.data?.length) return null;
  return (
    <Button variant="outline" size="sm" className="w-fit" onClick={onOpen}>
      <ClipboardList aria-hidden />
      {t("heading")}
      {count > 0 && ` · ${count}`}
    </Button>
  );
}

export function TimeDrafts({
  data,
  initialId,
  onBack,
}: {
  data: TimeWorkspace;
  initialId?: string;
  onBack: () => void;
}) {
  const t = useTranslations("time.drafts");
  const inbox = useTranslations("time.inbox");
  const common = useTranslations("common");
  const locale = useLocale();
  const [filter, setFilter] = useState<"awaiting" | "all" | "decided">("awaiting");
  const [open, setOpen] = useState(initialId);
  const query = useTimeDrafts(data.workspace.id);
  const selected = open && query.data?.find((draft) => draft.id === open);
  const drafts = query.data?.filter(
    (draft) => filter === "all" || (filter === "awaiting" ? awaiting(draft) : !awaiting(draft)),
  );
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: data.settings.time_zone ?? data.workspace.time_zone,
  });
  if (selected)
    return (
      <DraftReview
        key={selected.id}
        data={data}
        draft={selected}
        onBack={() => setOpen(undefined)}
      />
    );
  return (
    <div className="grid min-w-0 gap-3">
      {(!open || !query.data) && (
        <Button className="w-fit" variant="ghost" onClick={onBack}>
          <ArrowLeft aria-hidden />
          {inbox("back")}
        </Button>
      )}
      {open && query.data && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setOpen(undefined)}>
            <ArrowLeft aria-hidden />
            {t("back")}
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            {t("unavailable")}
          </p>
        </div>
      )}
      <div
        className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.5"
        role="group"
        aria-label={t("filter")}
      >
        {(["awaiting", "all", "decided"] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={filter === value ? "secondary" : "ghost"}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {t(value)}
          </Button>
        ))}
      </div>
      {query.isPending && <p role="status">{common("loading")}</p>}
      {query.isError && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {common("retry")}
          </Button>
        </div>
      )}
      {drafts && !drafts.length && (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">
          {t(filter === "awaiting" ? "emptyAwaiting" : "empty")}
        </p>
      )}
      {!!drafts?.length && (
        <ul className="divide-y rounded-xl border bg-card">
          {drafts.map((draft) => {
            const assistant =
              data.members.find((member) => member.id === draft.agent_member_id)?.display_name ??
              t("assistant");
            const status =
              draft.status === "proposed" && !awaiting(draft) ? "expired" : draft.status;
            return (
              <li key={draft.id}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 rounded-lg p-2.5 text-start hover:bg-muted/50 sm:p-3"
                  onClick={() => setOpen(draft.id)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium">{draft.title}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {assistant} · {t("operationCount", { count: draft.ops_total })}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t(`statuses.${status}`)}
                      {awaiting(draft) && (
                        <> · {t("deadline", { at: date.format(new Date(draft.expires_at)) })}</>
                      )}
                    </p>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
