"use client";

import React, { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Bell, MoreHorizontal, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  useTimeNoticeCount,
  useTimeNoticeMutation,
  useTimeNotices,
  useTimeNoticeSettings,
  type NoticeAction,
  type NoticeScope,
  type TimeNotice,
} from "@/hooks/use-time-notices";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { cn } from "@/lib/utils";
import { notificationHref, noticePayload, snoozeAt, timerNoticeTitle } from "./time-notice-model";
import { TimeNoticeSettings } from "./time-notice-settings";
import { DraftInboxEntry, TimeDrafts } from "./time-drafts";

export function TimeInbox({
  data,
  open,
  onOpenChange,
  onNavigate,
  initialDrafts = false,
  initialDraftId,
}: {
  data: TimeWorkspace;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: (href: string) => void;
  initialDrafts?: boolean;
  initialDraftId?: string;
}) {
  const t = useTranslations("time.inbox");
  const common = useTranslations("common");
  const draftText = useTranslations("time.drafts");
  const scope = { workspaceId: data.workspace.id, memberId: data.me.id };
  const preferences = useTimeNoticeSettings(scope);
  const badge = preferences.data?.badge ?? "important";
  const countQuery = useTimeNoticeCount(scope, badge);
  const count = badge === "off" ? 0 : (countQuery.data ?? 0);
  const [settings, setSettings] = useState(false);
  const [drafts, setDrafts] = useState(initialDrafts);
  useEffect(() => {
    if (!preferences.data || (badge !== "off" && countQuery.data === undefined)) return;
    const update = count > 0 ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.();
    void update?.catch(() => undefined);
  }, [badge, count, countQuery.data, preferences.data]);
  return (
    <Sheet
      open={open}
      onOpenChange={(value) => {
        if (!value) {
          setSettings(false);
          setDrafts(false);
        }
        onOpenChange(value);
      }}
    >
      <SheetTrigger asChild>
        <Button
          type="button"
          variant={open ? "secondary" : "ghost"}
          className="relative h-11 min-w-11 shrink-0 gap-2 px-2.5 lg:w-full lg:justify-start"
          aria-label={count ? t("badgeLabel", { count }) : t("heading")}
        >
          <Bell aria-hidden className="text-teal-700 dark:text-teal-300" />
          <span className="hidden lg:inline">{t("heading")}</span>
          {count > 0 && (
            <span
              aria-hidden
              className="absolute -top-0.5 right-0 inline-flex min-w-5 items-center justify-center rounded-full bg-teal-700 px-1 text-[10px] font-semibold text-white dark:bg-teal-300 dark:text-teal-950 lg:static lg:ml-auto"
            >
              {count > 99 ? "99+" : count}
            </span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="grid h-dvh w-full min-w-0 auto-rows-max grid-cols-1 content-start gap-4 overflow-y-auto p-4 sm:max-w-xl sm:p-6"
      >
        <SheetHeader className="mr-7 text-left">
          <SheetTitle>
            {drafts ? draftText("heading") : t(settings ? "settings" : "heading")}
          </SheetTitle>
          <SheetDescription>
            {drafts ? draftText("hint") : t(settings ? "settingsHint" : "inboxHint")}
          </SheetDescription>
        </SheetHeader>
        {drafts ? (
          <>
            <Button className="w-fit" variant="ghost" onClick={() => setDrafts(false)}>
              <ArrowLeft aria-hidden />
              {t("back")}
            </Button>
            <TimeDrafts data={data} initialId={initialDraftId} />
          </>
        ) : settings ? (
          <>
            <Button className="w-fit" variant="ghost" onClick={() => setSettings(false)}>
              <ArrowLeft aria-hidden />
              {t("back")}
            </Button>
            {preferences.data ? (
              <TimeNoticeSettings key={scope.memberId} scope={scope} initial={preferences.data} />
            ) : preferences.isError ? (
              <div className="flex items-center justify-between gap-2">
                <p role="alert" className="text-sm text-destructive">
                  {t("loadError")}
                </p>
                <Button variant="outline" onClick={() => void preferences.refetch()}>
                  {common("retry")}
                </Button>
              </div>
            ) : (
              <p role="status">{common("loading")}</p>
            )}
          </>
        ) : (
          open && (
            <>
              {data.members.some((member) => member.kind === "agent") && (
                <DraftInboxEntry data={data} onOpen={() => setDrafts(true)} />
              )}
              <NoticeList
                scope={scope}
                zone={data.settings.time_zone ?? data.workspace.time_zone}
                onSettings={() => setSettings(true)}
                onNavigate={(href) => {
                  onOpenChange(false);
                  onNavigate(href);
                }}
              />
            </>
          )
        )}
      </SheetContent>
    </Sheet>
  );
}

function NoticeList({
  scope,
  zone,
  onSettings,
  onNavigate,
}: {
  scope: NoticeScope;
  zone: string;
  onSettings: () => void;
  onNavigate: (href: string) => void;
}) {
  const t = useTranslations("time.inbox");
  const common = useTranslations("common");
  const [important, setImportant] = useState(true);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const query = useTimeNotices(scope, { important, showSnoozed });
  const mutation = useTimeNoticeMutation(scope.workspaceId);
  const list = [...new Map(query.data?.pages.flat().map((notice) => [notice.id, notice])).values()];
  const urgent = list.filter(
    (notice) => notice.class === "transient" && !notice.resolved_at && !notice.snoozed_until,
  );
  const currentIds = new Set(urgent.map(({ id }) => id));
  const history = list.filter(({ id }) => !currentIds.has(id));
  const unread = list
    .filter((notice) => !notice.read_at && !notice.snoozed_until)
    .map(({ id }) => id);
  const read = list.filter((notice) => notice.read_at && !notice.snoozed_until).map(({ id }) => id);

  function act(action: NoticeAction) {
    mutation.mutate(action);
  }
  function openNotice(notice: TimeNotice, href: string) {
    if (!notice.read_at) act({ type: "read", ids: [notice.id] });
    onNavigate(href);
  }
  function rows(items: TimeNotice[]) {
    return (
      <ul className="divide-y rounded-xl border bg-card">
        {items.map((notice) => (
          <NoticeRow
            notice={notice}
            key={notice.id}
            zone={zone}
            act={act}
            onNavigate={openNotice}
            busy={mutation.isPending}
          />
        ))}
      </ul>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex rounded-lg bg-muted p-0.5" role="group" aria-label={t("filter")}>
          <Button
            size="sm"
            variant={important ? "secondary" : "ghost"}
            aria-pressed={important}
            onClick={() => setImportant(true)}
          >
            {t("important")}
          </Button>
          <Button
            size="sm"
            variant={!important ? "secondary" : "ghost"}
            aria-pressed={!important}
            onClick={() => setImportant(false)}
          >
            {t("all")}
          </Button>
        </div>
        <Button
          variant="outline"
          size="icon"
          className="size-11"
          aria-label={t("settings")}
          onClick={onSettings}
        >
          <Settings2 aria-hidden />
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <label className="flex min-h-10 items-center gap-2">
          <input
            type="checkbox"
            checked={showSnoozed}
            onChange={(event) => setShowSnoozed(event.target.checked)}
          />
          {t("showSnoozed")}
        </label>
        {unread.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={mutation.isPending}
            onClick={() => act({ type: "read", ids: unread })}
          >
            {t("markShownRead")}
          </Button>
        )}
        {read.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            disabled={mutation.isPending}
            onClick={() => act({ type: "delete", ids: read })}
          >
            {t("deleteShownRead")}
          </Button>
        )}
      </div>
      {query.isPending && <p role="status">{common("loading")}</p>}
      {(query.isError || mutation.isError) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t(mutation.isError ? "saveError" : "loadError")}
          </p>
          {query.isError && (
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              {common("retry")}
            </Button>
          )}
        </div>
      )}
      {query.data && !list.length && (
        <p className="rounded-xl border p-5 text-sm text-muted-foreground">{t("empty")}</p>
      )}
      {urgent.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t("now")}</h3>
          {rows(urgent)}
        </section>
      )}
      {history.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-sm font-semibold">{t("earlier")}</h3>
          {rows(history)}
        </section>
      )}
      {query.hasNextPage && (
        <Button
          variant="outline"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t("more")}
        </Button>
      )}
    </>
  );
}

function NoticeRow({
  notice,
  zone,
  act,
  onNavigate,
  busy,
}: {
  notice: TimeNotice;
  zone: string;
  act: (action: NoticeAction) => void;
  onNavigate: (notice: TimeNotice, href: string) => void;
  busy: boolean;
}) {
  const t = useTranslations("time.inbox");
  const locale = useLocale();
  const payload = noticePayload(notice.payload);
  const href = notificationHref(notice);
  const date = new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const reminder = notice.type === "plan.reminder";
  const digest = notice.type === "plan.morning_digest";
  const timer = timerNoticeTitle(notice.type);
  const title = timer
    ? t(timer)
    : reminder && typeof payload.title === "string" && payload.title.trim()
      ? payload.title
      : t(
          reminder
            ? "reminder"
            : digest
              ? "digest"
              : notice.type === "system.test_notification"
                ? "testTitle"
                : "notice",
        );
  const meta =
    timer && typeof payload.title === "string"
      ? payload.title
      : reminder
        ? [
            typeof payload.project === "string" ? payload.project : "",
            typeof payload.starts_at === "string" && Number.isFinite(Date.parse(payload.starts_at))
              ? date.format(new Date(payload.starts_at))
              : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : digest
          ? t("digestDetails", {
              planned: Number(payload.planned) || 0,
              overdue: Number(payload.overdue) || 0,
            })
          : notice.type === "system.test_notification"
            ? t("testHint")
            : "";
  const keyboard = (event: React.KeyboardEvent) => {
    if (busy) return;
    if (event.key.toLowerCase() === "u") {
      event.preventDefault();
      act({ type: notice.read_at ? "unread" : "read", ids: [notice.id] });
    }
    if (event.key === "Backspace") {
      event.preventDefault();
      act({ type: "delete", ids: [notice.id] });
    }
  };
  return (
    <li
      onKeyDown={keyboard}
      className={cn(
        "flex min-w-0 items-start gap-2 p-2.5",
        !notice.read_at && "bg-teal-50/60 dark:bg-teal-950/25",
      )}
    >
      <div className="min-w-0 flex-1 self-center">
        {href ? (
          <a
            href={href}
            className="break-words text-sm font-semibold underline-offset-2 hover:underline"
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
              event.preventDefault();
              onNavigate(notice, href);
            }}
          >
            {title}
          </a>
        ) : (
          <p className="break-words text-sm font-semibold">{title}</p>
        )}
        {meta && <p className="break-words text-sm text-muted-foreground">{meta}</p>}
        <p className="text-xs text-muted-foreground">
          {notice.snoozed_until ? (
            t("snoozedUntil", { time: date.format(new Date(notice.snoozed_until)) })
          ) : (
            <time dateTime={notice.created_at}>{date.format(new Date(notice.created_at))}</time>
          )}
          {!notice.read_at && ` · ${t("unread")}`}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            disabled={busy}
            className="size-11 shrink-0"
            aria-label={t("actions", { title })}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {href && (
            <DropdownMenuItem onSelect={() => onNavigate(notice, href)}>
              {t("open")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => act({ type: notice.read_at ? "unread" : "read", ids: [notice.id] })}
          >
            {t(notice.read_at ? "markUnread" : "markRead")}
          </DropdownMenuItem>
          {[5, 10, 60, 1440]
            .filter((minutes) => snoozeAt(notice, minutes))
            .map((minutes) => (
              <DropdownMenuItem
                key={minutes}
                onSelect={() => {
                  const until = snoozeAt(notice, minutes);
                  if (until) act({ type: "snooze", ids: [notice.id], until });
                }}
              >
                {t(`snoozes.m${minutes}`)}
              </DropdownMenuItem>
            ))}
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => act({ type: "delete", ids: [notice.id] })}
          >
            {t("delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
