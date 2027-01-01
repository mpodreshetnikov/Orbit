"use client";

import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowDownUp,
  BarChart3,
  CalendarCheck2,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Cloud,
  Clock3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  Info,
  List,
  LoaderCircle,
  MoreHorizontal,
  Plus,
  Repeat2,
  Settings2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTimeCatalog } from "@/hooks/use-time-catalog";
import {
  useTimeCalendarAvailability,
  useTimeCalendarRange,
  useTimeCalendarRoster,
} from "@/hooks/use-time-calendar";
import {
  plannerDefaults,
  TimePlanError,
  useTimePlannerPreferences,
  useTimePlanMutation,
  useTimePlans,
  type PlannerAgenda,
  type PlannerSort,
  type TimePlan,
  type TimePlanAction,
} from "@/hooks/use-time-plans";
import { useTimeRecurrenceBackfill } from "@/hooks/use-time-recurrences";
import { useTimePlannerMemberZone } from "@/hooks/use-time-planner-member-zone";
import { useTimeTasks } from "@/hooks/use-time-tasks";
import type { TimeWorkspace } from "@/hooks/use-time-workspace";
import { localDateTimeUtc } from "@/lib/mcp/local-day";
import { cn } from "@/lib/utils";
import { CalendarSettingsDialog, calendarFeedback } from "./calendar-settings";
import { PlannerWeekGoals } from "./planner-week-goals";
import { PlannerWorkSummary } from "./planner-work-summary";
import { PlannerAddTasks } from "./planner-add-tasks";
import { localDay } from "./task-views";
import { isCalendarDay } from "./time-day";
import { useTrackingTimer } from "./tracking-timer";
import { PlanDayList, usePlanDuration, type PlanCommand } from "./week-plan-day";
import { WeekPlanEditor, plannerSelectClass, type PlanEditorTarget } from "./week-plan-editor";
import { gridClock, PlanWeekGrid } from "./week-plan-grid";
import { CalendarAgenda, CalendarMonth } from "./week-calendar";
import { WeekCalendarDate } from "./week-calendar-date";
import {
  calendarDates,
  calendarViews,
  calendarWindow,
  googleRangeCalendars,
  parseCalendarView,
  shiftCalendarPeriod,
  type CalendarView,
} from "./week-calendar-model";
import { WeekRepeatEditor, type RepeatTarget } from "./week-repeat-editor";
import { WeekRepeatList } from "./week-repeat-list";
import {
  makePlanSlots,
  plannerMembers,
  planAppearsOn,
  planClock,
  planTotals,
  planWeekday,
  shiftPlanDate,
  sortPlanSlots,
  weekDates,
  type PlanSlot,
} from "./week-plan-model";

const compactQuery = "(max-width: 639px) and (orientation: portrait)";
const compact = () => window.matchMedia?.(compactQuery).matches ?? false;
const notCompact = () => false;
function watchCompact(update: () => void) {
  const query = window.matchMedia?.(compactQuery);
  query?.addEventListener("change", update);
  return () => query?.removeEventListener("change", update);
}

const sorts = ["manual", "project", "priority", "time"] as const;
const allProjectsValue = "all-projects";
const viewLabels = {
  week: ["week", CalendarRange],
  day: ["dayView", Clock3],
  month: ["monthView", CalendarDays],
  list: ["byDays", List],
} as const;

function readPlannerStorage(key: string) {
  if (typeof window !== "undefined") {
    try {
      return localStorage.getItem(key);
    } catch {
      // Storage restrictions leave the planner on its default preferences.
    }
  }
}

function rememberedView(key: string) {
  if (typeof window === "undefined") return undefined;
  const params = new URLSearchParams(window.location.search);
  const requested =
    params.get("section") === "planner" ? parseCalendarView(params.get("view")) : undefined;
  return requested ?? parseCalendarView(readPlannerStorage(key));
}

export function WeekPlanner({
  data,
  initialDate,
  initialPlanId,
}: {
  data: TimeWorkspace;
  initialDate?: string;
  initialPlanId?: string;
}) {
  const t = useTranslations("time.planner");
  const google = useTranslations("time.googleCalendar");
  const repeatText = useTranslations("time.repeat");
  const common = useTranslations("common");
  const locale = useLocale();
  const narrow = useSyncExternalStore(watchCompact, compact, notCompact);
  const myZone = data.settings.time_zone ?? data.workspace.time_zone;
  const [selected, setSelected] = useState(() => initialDate ?? localDay(new Date(), myZone));
  const [pickedMember, setMemberId] = useState(data.me.id);
  const { teammates, memberId } = plannerMembers(data, pickedMember);
  const [editor, setEditor] = useState<PlanEditorTarget>();
  const dirtyEditor = useRef<string>(undefined);
  const [pendingNavigation, setPendingNavigation] = useState<() => void>();
  const [dismissedLink, setDismissedLink] = useState(false);
  const [settings, setSettings] = useState(false);
  const [calendarResult, setCalendarResult] = useState(() =>
    typeof window === "undefined" ? undefined : calendarFeedback(window.location.search),
  );
  const [calendarOpen, setCalendarOpen] = useState(Boolean(calendarResult));
  const [repeats, setRepeats] = useState(false);
  const [repeat, setRepeat] = useState<RepeatTarget>();
  const [trash, setTrash] = useState(false);
  const [source, setSource] = useState("all");
  const [projectId, setProjectId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [expandedDays, setExpandedDays] = useState<Record<string, boolean>>({});
  const [highlightId, setHighlightId] = useState<string>();
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [addTasksOpen, setAddTasksOpen] = useState(false);
  const tracking = useTrackingTimer()?.query.data;
  const workspaceId = data.workspace.id;
  const calendarEligible =
    data.me.kind === "human" && ["member", "admin", "owner"].includes(data.me.role);
  const calendarAvailability = useTimeCalendarAvailability(calendarEligible);
  const calendarEnabled = calendarEligible && calendarAvailability.data === true;
  useEffect(
    () => {
      if (!calendarResult) return;
      const url = new URL(window.location.href);
      url.searchParams.delete("calendar");
      window.history.replaceState(window.history.state, "", url);
    },
    // Stryker disable next-line ArrayDeclaration: the feedback only changes by clearing it, when the effect returns without updating the URL.
    [calendarResult],
  );
  const viewKey = `time:calendar:view:${workspaceId}:${data.me.id}`;
  const [view, setView] = useState<CalendarView | undefined>(() => rememberedView(viewKey));
  const [extended, setExtended] = useState({ earlier: 0, later: 0 });
  const weekendsKey = `time:calendar:hide-weekends:${workspaceId}:${data.me.id}`;
  const [hideWeekends, setHideWeekends] = useState(() => readPlannerStorage(weekendsKey) === "1");
  const [notice, setNotice] = useState<
    "saveError" | "stale" | "removed" | "invalidTime" | "invalidDuration"
  >();
  const own = memberId === data.me.id;
  const memberZone = useTimePlannerMemberZone(workspaceId, own ? undefined : memberId);
  const today = localDay(new Date(), memberZone.data ?? myZone);
  const preferenceQuery = useTimePlannerPreferences(workspaceId, data.me.id);
  const preferences = preferenceQuery.data ?? plannerDefaults;
  const agenda = view ?? (narrow || preferences.planner_agenda === "by_day" ? "list" : "week");
  const days = calendarDates(agenda, selected);
  const period = calendarWindow(agenda, selected, days);
  const range = {
    memberId,
    from: shiftPlanDate(days[0], agenda === "list" ? -7 * extended.earlier : 0),
    to: shiftPlanDate(days[days.length - 1], agenda === "list" ? 7 * extended.later : 0),
  };
  const visibleDays =
    hideWeekends && (agenda === "week" || agenda === "month")
      ? days.filter((date) => planWeekday(date) < 6)
      : days;
  const googleDates =
    agenda === "list"
      ? { from: range.from, to: range.to }
      : { from: visibleDays[0], to: visibleDays[visibleDays.length - 1] };
  const checkGoogleRange =
    calendarEnabled &&
    own &&
    (source === "all" || source === "calendar") &&
    !projectId &&
    (googleDates.from < today || googleDates.to > shiftPlanDate(today, 90));
  const calendarRoster = useTimeCalendarRoster(workspaceId, checkGoogleRange);
  const googleRange = useTimeCalendarRange(
    workspaceId,
    googleDates,
    { today, zone: myZone },
    checkGoogleRange && calendarRoster.data
      ? googleRangeCalendars(today, googleDates, calendarRoster.data)
      : [],
  );
  const googleLimit =
    googleRange.status === "outside"
      ? "rangeOutside"
      : googleRange.clipped
        ? "rangeClipped"
        : undefined;
  const retryingRoster =
    checkGoogleRange &&
    !calendarRoster.data &&
    calendarRoster.errorUpdatedAt > 0 &&
    calendarRoster.isFetching;
  const googleLoading = googleRange.status === "pending" || retryingRoster;
  const googleIssue =
    checkGoogleRange && calendarRoster.isLoadingError
      ? "rangeRosterError"
      : googleRange.status === "error"
        ? googleRange.connectionError
          ? "rangeConnectionError"
          : "rangeError"
        : undefined;
  const lastBackfill = shiftPlanDate(today, 366);
  const through =
    own && range.to > shiftPlanDate(today, 90) && range.from <= lastBackfill
      ? [range.to, lastBackfill].sort()[0]
      : undefined;
  const backfill = useTimeRecurrenceBackfill(workspaceId, through);
  const plans = useTimePlans(workspaceId, range);
  const tasks = useTimeTasks(workspaceId);
  const catalog = useTimeCatalog(workspaceId);
  const mutation = useTimePlanMutation(workspaceId);
  const sorted = sortPlanSlots(
    // Stryker disable next-line ArrayDeclaration: a fallback string has no slot date or ID, and the calendar body is loading while plans are absent.
    makePlanSlots(plans.data ?? [], data, tasks.data, catalog.data, google("busy")),
    preferences.planner_sort,
    locale,
  );
  const linkedSlot =
    !dismissedLink && initialPlanId
      ? sorted.find(
          (slot) => slot.plan.id === initialPlanId && (slot.editable || slot.plan.calendar),
        )
      : undefined;
  let editorTarget: PlanEditorTarget | undefined =
    editor ?? (linkedSlot && { date: linkedSlot.plan.plan_date, plan: linkedSlot.plan });
  if (editor?.plan) {
    const editedPlan = editor.plan;
    const currentPlan = plans.data?.find(({ id }) => id === editedPlan.id);
    if (currentPlan) {
      editorTarget = {
        ...editor,
        plan: {
          ...editedPlan,
          calendar: currentPlan.calendar,
          is_read_only: currentPlan.is_read_only,
        },
      };
    }
  }
  const editorKey = editorTarget
    ? `${editorTarget.plan?.id}:${editorTarget.taskId}:${editorTarget.date}:${editorTarget.intent}`
    : undefined;
  const slots = sorted.filter(
    ({ plan, task }) =>
      (source === "all" || plan.source === source) &&
      (!teamId || plan.team_id === teamId) &&
      (!projectId || task?.project_id === projectId),
  );
  const activeFilters =
    Number(!own) +
    Number(Boolean(teamId)) +
    Number(Boolean(projectId)) +
    Number(source !== "all") +
    Number(preferences.planner_sort !== "manual");
  const filtered = Boolean(teamId || projectId || source !== "all");
  const active = slots.filter(({ plan }) => planAppearsOn(plan, selected));
  const periodPlans = slots
    .map(({ plan }) => plan)
    .filter((plan) => plan.plan_date >= period.from && plan.plan_date <= period.to);
  const totals = planTotals(periodPlans);
  const duration = usePlanDuration(totals.minutes);
  const dateFormatter = new Intl.DateTimeFormat(locale, {
    month: narrow ? "short" : "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const dateRange =
    agenda === "month"
      ? new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
          new Date(`${selected}T00:00:00Z`),
        )
      : dateFormatter.formatRange(
          new Date(`${period.from}T00:00:00Z`),
          new Date(`${period.to}T00:00:00Z`),
        );
  const canAdd = own && ["member", "admin", "owner"].includes(data.me.role);
  const loading =
    plans.isPending || tasks.isPending || catalog.isPending || preferenceQuery.isPending;
  const failed = plans.isError || tasks.isError || catalog.isError || preferenceQuery.isError;

  function canMove(plan: TimePlan) {
    return (
      !tracking?.state ||
      !tracking.sessions.some((session) => session.plan_id === plan.id && !session.finished_at)
    );
  }

  async function save(action: TimePlanAction) {
    setNotice(undefined);
    try {
      await mutation.mutateAsync(action);
      if (action.type === "apply" && action.change.type === "trash") setNotice("removed");
      return true;
    } catch (error) {
      setNotice(error instanceof TimePlanError && error.code === "PT409" ? "stale" : "saveError");
      return false;
    }
  }

  function act(plan: TimePlan, command: PlanCommand) {
    void save({ type: "apply", plan, change: { type: command } });
  }

  function reorder(plan: TimePlan, by: -1 | 1) {
    const list = slots
      .filter((slot) => slot.editable && slot.plan.plan_date === plan.plan_date)
      .map((slot) => slot.plan);
    const index = list.findIndex(({ id }) => id === plan.id);
    const moving = list[index];
    const neighbor = list[index + by];
    if (!moving || !neighbor) return;
    [list[index], list[index + by]] = [neighbor, moving];
    void save({
      type: "reorder",
      memberId: moving.member_id,
      date: moving.plan_date,
      plans: list,
    });
  }

  function drag(event: DragEvent, slot: PlanSlot) {
    if (!slot.editable || !canMove(slot.plan) || mutation.isPending) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-orbit-plan", slot.plan.id);
  }

  function drop(event: DragEvent, date: string, startTime?: string) {
    const taskId = event.dataTransfer.getData("application/x-orbit-task");
    if (taskId && canAdd) {
      event.preventDefault();
      setEditor({ date, taskId, startTime });
      return;
    }
    const slot = sorted.find(
      ({ plan }) => plan.id === event.dataTransfer.getData("application/x-orbit-plan"),
    );
    if (
      !slot?.editable ||
      !canMove(slot.plan) ||
      mutation.isPending ||
      slot.plan.plan_date === date
    )
      return;
    event.preventDefault();
    if (
      date < today ||
      (slot.task?.due_date && date > slot.task.due_date) ||
      !preferences.work_weekdays.includes(planWeekday(date))
    ) {
      setEditor({ date, plan: slot.plan, intent: "move" });
    } else {
      void save({ type: "apply", plan: slot.plan, change: { type: "move", plan_date: date } }).then(
        (saved) => {
          if (!saved) return;
          setExpandedDays((previous) => ({ ...previous, [date]: true }));
          setHighlightId(slot.plan.id);
        },
      );
    }
  }

  function resizeSlot(slot: PlanSlot, date: string, edge: "start" | "end", minute: number) {
    const { plan } = slot;
    // The grid exposes handles only for movable timed slots with both timing fields.
    const startsAt = plan.starts_at!;
    const durationMinutes = plan.duration_minutes!;
    const time = gridClock(minute);
    const changedAt = localDateTimeUtc(
      `${minute === 1440 ? shiftPlanDate(date, 1) : date}T${time}`,
      plan.time_zone,
    );
    if (!changedAt) {
      setNotice("invalidTime");
      return;
    }
    const previousStart = Date.parse(startsAt);
    const start = edge === "start" ? Date.parse(changedAt) : previousStart;
    const end = edge === "end" ? Date.parse(changedAt) : previousStart + durationMinutes * 60_000;
    const duration = (end - start) / 60_000;
    if (duration < 1 || duration > 1440) {
      setNotice("invalidDuration");
      return;
    }
    void save({
      type: "apply",
      plan,
      change: {
        type: "update",
        plan_date: plan.plan_date,
        time_mode: "timed",
        start_time: edge === "start" ? time : planClock(startsAt, plan.time_zone),
        duration_minutes: duration,
      },
    });
  }

  function updateAddress(date: string, view: CalendarView) {
    const url = new URL(window.location.href);
    url.searchParams.set("section", "planner");
    url.searchParams.set("date", date);
    url.searchParams.set("view", view);
    url.searchParams.delete("plan");
    window.history.replaceState(null, "", url);
  }

  function closeEditor() {
    dirtyEditor.current = undefined;
    setPendingNavigation(undefined);
    setEditor(undefined);
    setDismissedLink(true);
  }

  function navigateAfterDraft(navigate: () => void) {
    if (editorKey && dirtyEditor.current === editorKey) {
      setPendingNavigation(() => navigate);
      return;
    }
    if (editorTarget) closeEditor();
    navigate();
  }

  function selectDate(date: string) {
    if (weekDates(date)[0] !== weekDates(selected)[0]) setExtended({ earlier: 0, later: 0 });
    setSelected(date);
    setDismissedLink(true);
    updateAddress(date, agenda);
  }

  function navigateDate(date: string) {
    if (isCalendarDay(date) && (!editorTarget || date !== selected))
      navigateAfterDraft(() => selectDate(date));
  }

  function selectView(next: CalendarView, date: string) {
    setView(next);
    if (weekDates(date)[0] !== weekDates(selected)[0]) setExtended({ earlier: 0, later: 0 });
    setSelected(date);
    setDismissedLink(true);
    updateAddress(date, next);
    try {
      localStorage.setItem(viewKey, next);
    } catch {
      /* The current calendar view still applies. */
    }
    const plannerAgenda: PlannerAgenda | undefined =
      next === "week" ? "week_grid" : next === "list" ? "by_day" : undefined;
    if (plannerAgenda && plannerAgenda !== preferences.planner_agenda)
      void save({ type: "preferences", patch: { planner_agenda: plannerAgenda } });
  }

  function changeView(next: CalendarView, date = selected) {
    if (mutation.isPending || (editorTarget && next === agenda && date === selected)) return;
    navigateAfterDraft(() => selectView(next, date));
  }

  function keyboard(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      target.closest(
        "input,select,textarea,[contenteditable=true],[role=menu],[role=combobox],[role=listbox]",
      ) ||
      (target.closest("[role=dialog]") && !target.closest("[data-planner-slot-editor]"))
    )
      return;
    const view = calendarViews[Number(event.key) - 1];
    if (view) changeView(view);
    else if (event.key.toLowerCase() === "t") navigateDate(today);
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
      navigateDate(shiftCalendarPeriod(agenda, selected, event.key === "ArrowLeft" ? -1 : 1));
    else return;
    event.preventDefault();
  }

  const controls = {
    onOpen: setEditor,
    onAction: act,
    onRepeat: own ? setRepeat : undefined,
    onDragStart: drag,
    onReorder: preferences.planner_sort === "manual" ? reorder : undefined,
    pending: mutation.isPending,
    empty:
      googleLoading || googleIssue || googleLimit
        ? null
        : filtered
          ? t("noMatchingSlots")
          : undefined,
  };
  const goal = own ? preferences.goal_minutes : undefined;
  const heading = t(
    agenda === "month" ? "monthHeading" : agenda === "day" ? "dayHeading" : "weekHeading",
  );
  const menu = [
    ...(canAdd
      ? [{ label: repeatText("heading"), icon: Repeat2, open: () => setRepeats(true) }]
      : []),
    { label: t("settings"), icon: Settings2, open: () => setSettings(true) },
    ...(calendarEligible
      ? [{ label: google("title"), icon: Cloud, open: () => setCalendarOpen(true) }]
      : []),
    { label: t("trash"), icon: Trash2, open: () => setTrash(true) },
  ];
  const weekNavigation = agenda === "week" || agenda === "list";
  const dayView = agenda === "day";
  const noticeIsError = notice !== undefined && notice !== "removed";

  return (
    <section className="min-w-0 space-y-2 sm:space-y-3" aria-label={heading} onKeyDown={keyboard}>
      <header className="flex min-w-0 items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0 sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-3">
          <h2 className="sr-only sm:not-sr-only sm:text-xl sm:font-semibold sm:tracking-tight">
            {heading}
          </h2>
          <p
            aria-live="polite"
            className="text-[13px] font-semibold text-balance first-letter:uppercase sm:text-sm sm:font-normal sm:text-muted-foreground"
          >
            {dateRange}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden gap-2 sm:flex">
            {menu.map(({ label, icon: Icon, open }) => (
              <Button key={label} variant="outline" size="icon" aria-label={label} onClick={open}>
                <Icon aria-hidden />
              </Button>
            ))}
          </div>
          {canAdd && (
            <Button
              onClick={() => setEditor({ date: selected })}
              className="size-11 px-0 sm:h-9 sm:w-auto sm:px-4"
            >
              <Plus aria-hidden />
              <span className="sr-only sm:not-sr-only">{t("add")}</span>
            </Button>
          )}
          <div className="sm:hidden">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  className="size-11"
                  aria-label={t("plannerActions")}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {menu.map(({ label, icon: Icon, open }) => (
                  <DropdownMenuItem key={label} onSelect={open}>
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-xl border bg-card p-1">
        <div
          className="flex flex-wrap items-center gap-0.5 sm:gap-1"
          role="group"
          aria-label={t("calendarNavigation")}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-11 min-[480px]:size-9"
            aria-label={t(weekNavigation ? "previousWeek" : "previousPeriod")}
            onClick={() => navigateDate(shiftCalendarPeriod(agenda, selected, -1))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="max-[479px]:size-11 max-[479px]:px-0"
            onClick={() => navigateDate(today)}
          >
            <CalendarCheck2 aria-hidden className="min-[480px]:hidden" />
            <span className="max-[479px]:sr-only">
              {t(weekNavigation ? "currentWeek" : "today")}
            </span>
          </Button>
          {weekNavigation && (
            <Button
              variant="ghost"
              size="sm"
              className="max-[479px]:size-11 max-[479px]:px-0"
              onClick={() => navigateDate(shiftPlanDate(today, 7))}
            >
              <CalendarPlus aria-hidden className="min-[480px]:hidden" />
              <span className="max-[479px]:sr-only">{t("nextWeek")}</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="size-11 min-[480px]:size-9"
            aria-label={t(weekNavigation ? "followingWeek" : "followingPeriod")}
            onClick={() => navigateDate(shiftCalendarPeriod(agenda, selected, 1))}
          >
            <ChevronRight aria-hidden />
          </Button>
          <WeekCalendarDate date={selected} choose={navigateDate} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex min-w-0 flex-wrap rounded-lg bg-muted p-0.5"
            role="group"
            aria-label={t("agenda")}
          >
            {calendarViews.map((value) => {
              const [name, Icon] = viewLabels[value];
              const selectedView = agenda === value;
              return (
                <Button
                  key={value}
                  variant={selectedView ? "secondary" : "ghost"}
                  size="sm"
                  className="gap-1 px-2 text-xs sm:px-2.5 sm:text-sm max-[479px]:min-h-11 max-[479px]:[&_svg]:hidden"
                  aria-pressed={selectedView}
                  disabled={mutation.isPending}
                  onClick={() => changeView(value)}
                >
                  <Icon aria-hidden />
                  {t(name)}
                </Button>
              );
            })}
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant={activeFilters ? "secondary" : "outline"}
                size="sm"
                className="gap-1 px-2 sm:px-3 max-[479px]:min-h-11 max-[479px]:min-w-11"
              >
                <SlidersHorizontal aria-hidden />
                <span className="max-[419px]:sr-only">{t("filters")}</span>
                {activeFilters > 0 && <span className="tabular-nums">{activeFilters}</span>}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="grid max-w-[calc(100vw-1.5rem)] gap-2">
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={memberId}
                aria-label={t("person")}
                onChange={(event) => setMemberId(event.target.value)}
              >
                {teammates.map((member) => (
                  <option value={member.id} key={member.id}>
                    {member.id === data.me.id ? t("myPlanner") : member.display_name}
                  </option>
                ))}
              </select>
              <select
                className={cn(plannerSelectClass, "text-sm")}
                value={teamId}
                aria-label={t("team")}
                onChange={(event) => setTeamId(event.target.value)}
              >
                <option value="">{t("allTeams")}</option>
                {data.teams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div
          className="flex shrink-0 rounded-lg border bg-card p-0.5"
          role="group"
          aria-label={t("source")}
        >
          {(
            [
              ["all", "allSourcesShort"],
              ["native", "internal"],
              ["calendar", "calendar"],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              className="min-h-11 px-2 text-xs sm:min-h-8 sm:px-3 sm:text-sm"
              variant={source === value ? "secondary" : "ghost"}
              aria-pressed={source === value}
              onClick={() => setSource(value)}
            >
              {t(label)}
            </Button>
          ))}
        </div>
        <div className="order-last flex w-full min-w-0 gap-2 sm:order-none sm:w-auto">
          <Select
            value={projectId || allProjectsValue}
            onValueChange={(id) => setProjectId(id === allProjectsValue ? "" : id)}
          >
            <SelectTrigger
              aria-label={t("project")}
              className="min-h-11 min-w-0 flex-1 gap-1.5 bg-card px-2 sm:min-h-9 sm:w-40 sm:flex-none [&>span]:min-w-0 [&>svg]:shrink-0"
            >
              <Folder aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={allProjectsValue}>{t("allProjects")}</SelectItem>
              {catalog.data?.projects
                .filter((project) => !project.deleted_at)
                .map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          {agenda === "list" && (
            <Select
              value={preferences.planner_sort}
              disabled={mutation.isPending}
              onValueChange={(sort) =>
                void save({ type: "preferences", patch: { planner_sort: sort as PlannerSort } })
              }
            >
              <SelectTrigger
                aria-label={t("sort")}
                className="min-h-11 min-w-0 flex-1 gap-1.5 bg-card px-2 sm:min-h-9 sm:w-44 sm:flex-none [&>span]:min-w-0 [&>svg]:shrink-0"
              >
                <ArrowDownUp aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sorts.map((sort) => (
                  <SelectItem key={sort} value={sort}>
                    {t(`sorts.${sort}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ms-auto min-h-11 shrink-0 gap-1.5 px-2 text-xs sm:min-h-9 sm:gap-2 sm:px-3"
          aria-expanded={summaryOpen}
          onClick={() => setSummaryOpen(!summaryOpen)}
        >
          <BarChart3 aria-hidden className="hidden text-muted-foreground sm:block" />
          <span className="flex gap-x-1.5 tabular-nums sm:gap-x-2" role="status">
            <span className="sr-only sm:not-sr-only">
              {t(
                agenda === "month" ? "monthProgress" : dayView ? "dayProgress" : "weekProgress",
                totals,
              )}
            </span>
            <span className="sm:hidden" aria-hidden>
              {totals.done}/{totals.total}
            </span>
            <span className="text-muted-foreground">{duration}</span>
          </span>
          <ChevronDown aria-hidden className={cn(summaryOpen && "rotate-180")} />
        </Button>
      </div>
      {summaryOpen && (
        <PlannerWorkSummary
          data={data}
          period={period}
          plans={periodPlans}
          totals={totals}
          own={own}
        />
      )}
      {googleLoading && (
        <p role="status" className="flex items-start gap-2 px-2 text-sm text-muted-foreground">
          <LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin" />
          {google("rangeLoading")}
        </p>
      )}
      {googleIssue && !googleLoading && (
        <div className="flex flex-wrap items-center gap-x-2 px-2 text-sm">
          <p role="alert" className="text-destructive">
            {google(googleIssue)}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void (googleIssue === "rangeRosterError"
                ? calendarRoster.refetch()
                : googleRange.retry())
            }
          >
            {google("rangeRetry")}
          </Button>
        </div>
      )}
      {googleLimit && (
        <p role="status" className="flex items-start gap-2 px-2 text-sm text-muted-foreground">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {google(googleLimit)}
        </p>
      )}
      {backfill.isError && (
        <p role="alert" className="text-sm text-destructive">
          {repeatText("backfillError")}
        </p>
      )}
      {notice && (
        <p
          role={noticeIsError ? "alert" : "status"}
          className={noticeIsError ? "text-sm text-destructive" : "text-sm"}
        >
          {t(notice)}
        </p>
      )}
      {loading && (
        <p role="status" className="py-8 text-center text-muted-foreground">
          {common("loading")}
        </p>
      )}
      {failed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
          <Button
            variant="outline"
            onClick={() =>
              void Promise.all([
                plans.refetch(),
                tasks.refetch(),
                catalog.refetch(),
                preferenceQuery.refetch(),
              ])
            }
          >
            {common("retry")}
          </Button>
        </div>
      )}
      {weekNavigation && (
        <PlannerWeekGoals
          data={data}
          week={days[0]}
          projectId={projectId}
          catalog={catalog.data}
          tasks={tasks.data?.tasks ?? []}
          onChooseWeek={navigateDate}
        />
      )}
      {!loading && !failed && (agenda === "week" || dayView) && (
        <div
          className={cn(
            "min-w-0",
            dayView && "grid gap-3 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]",
          )}
        >
          <PlanWeekGrid
            selected={selected}
            days={visibleDays}
            today={today}
            slots={slots}
            goal={goal}
            onOpen={setEditor}
            onAction={act}
            onRepeat={controls.onRepeat}
            canAdd={canAdd}
            onDrop={drop}
            onDragStart={drag}
            canMove={canMove}
            pending={mutation.isPending}
            zone={memberZone.data ?? myZone}
            scrollTarget={initialPlanId ?? highlightId}
            onResize={resizeSlot}
          />
          {dayView && (
            <section className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold">{t("daySlots")}</h3>
              <PlanDayList slots={active} {...controls} showNotes />
            </section>
          )}
        </div>
      )}
      {!loading && !failed && agenda === "month" && (
        <CalendarMonth
          dates={days}
          selected={selected}
          today={today}
          slots={slots}
          goal={goal}
          select={navigateDate}
          openDay={(date) => changeView("day", date)}
          onDrop={drop}
          controls={controls}
          hideWeekends={hideWeekends}
          narrow={narrow}
        />
      )}
      {!loading && !failed && agenda === "list" && (
        <>
          <CalendarAgenda
            dates={days}
            selected={selected}
            today={today}
            slots={slots}
            goal={goal}
            select={navigateDate}
            onDrop={drop}
            controls={controls}
            visibleRange={range}
            expanded={expandedDays}
            setExpanded={(date, value) =>
              setExpandedDays((previous) => ({ ...previous, [date]: value }))
            }
            add={canAdd ? (date) => setEditor({ date }) : undefined}
            highlightId={highlightId}
          />
          <div className="flex flex-wrap justify-between gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExtended({ ...extended, earlier: extended.earlier + 1 })}
            >
              {t("loadEarlierDays")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setExtended({ ...extended, later: extended.later + 1 })}
            >
              {t("loadLaterDays")}
            </Button>
          </div>
        </>
      )}
      {canAdd && tasks.data && !failed && (
        <Button type="button" size="sm" variant="outline" onClick={() => setAddTasksOpen(true)}>
          <Plus aria-hidden />
          {t("addToPlan")}
        </Button>
      )}
      {addTasksOpen && canAdd && tasks.data && (
        <PlannerAddTasks
          data={data}
          tasks={tasks.data}
          selected={selected}
          projectId={projectId}
          plans={sorted
            .map(({ plan }) => plan)
            .filter((plan) => plan.plan_date >= period.from && plan.plan_date <= period.to)}
          narrow={narrow}
          onAdd={(taskId) => setEditor({ date: selected, taskId })}
          close={() => setAddTasksOpen(false)}
        />
      )}
      {editorTarget && (
        <WeekPlanEditor
          key={editorKey}
          data={data}
          target={editorTarget}
          onClose={closeEditor}
          onDraftChange={() => {
            dirtyEditor.current = editorKey;
          }}
          navigation={
            pendingNavigation && {
              stay: () => setPendingNavigation(undefined),
              discard: () => {
                closeEditor();
                pendingNavigation();
              },
            }
          }
          onSaved={(date, planId) => {
            setExpandedDays((previous) => ({ ...previous, [date]: true }));
            setHighlightId(planId);
            if (pendingNavigation) pendingNavigation();
            else selectDate(date);
          }}
          calendarEnabled={calendarEnabled}
          onCalendarReview={() => {
            closeEditor();
            setCalendarOpen(true);
          }}
        />
      )}
      {repeat && (
        <WeekRepeatEditor data={data} target={repeat} onClose={() => setRepeat(undefined)} />
      )}
      {repeats && <WeekRepeatList data={data} today={today} onClose={() => setRepeats(false)} />}
      {settings && (
        <PlannerSettings
          goal={preferences.goal_minutes}
          weekendsHidden={hideWeekends}
          busy={mutation.isPending}
          error={noticeIsError}
          onClose={() => setSettings(false)}
          onSave={async (goal, weekendsHidden) => {
            if (!(await save({ type: "preferences", patch: { goal_minutes: goal } }))) return;
            setHideWeekends(weekendsHidden);
            try {
              localStorage.setItem(weekendsKey, weekendsHidden ? "1" : "0");
            } catch {
              /* The current setting still applies. */
            }
            setSettings(false);
          }}
        />
      )}
      {trash && (
        <PlannerTrash data={data} week={{ memberId, ...period }} onClose={() => setTrash(false)} />
      )}
      {calendarOpen && calendarEligible && (
        <CalendarSettingsDialog
          data={data}
          enabled={calendarEnabled}
          checking={calendarAvailability.isPending}
          feedback={calendarResult}
          onClose={() => {
            setCalendarOpen(false);
            setCalendarResult(undefined);
          }}
        />
      )}
    </section>
  );
}

function PlannerSettings({
  goal,
  weekendsHidden,
  busy,
  error,
  onClose,
  onSave,
}: {
  goal: number;
  weekendsHidden: boolean;
  busy: boolean;
  error: boolean;
  onClose: () => void;
  onSave: (goal: number, weekendsHidden: boolean) => void;
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const [minutes, setMinutes] = useState(String(goal));
  const [hidden, setHidden] = useState(weekendsHidden);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="w-[calc(100%-1.5rem)] rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("settings")}</DialogTitle>
          <DialogDescription>{t("settingsHint")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            onSave(Number(minutes), hidden);
          }}
        >
          <label className="grid gap-2 text-sm font-medium">
            {t("dayGoalMinutes")}
            <Input
              type="number"
              min="60"
              max="960"
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              required
            />
          </label>
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={hidden}
              onChange={(event) => setHidden(event.target.checked)}
            />
            {t("hideWeekends")}
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t("saveError")}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={onClose}>
              {common("cancel")}
            </Button>
            <Button disabled={busy}>{t("save")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PlannerTrash({
  data,
  week,
  onClose,
}: {
  data: TimeWorkspace;
  week: { memberId: string; from: string; to: string };
  onClose: () => void;
}) {
  const t = useTranslations("time.planner");
  const common = useTranslations("common");
  const workspaceId = data.workspace.id;
  const plans = useTimePlans(workspaceId, { ...week, trash: true });
  const tasks = useTimeTasks(workspaceId);
  const mutation = useTimePlanMutation(workspaceId);
  const [error, setError] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl">
        <DialogHeader>
          <DialogTitle>{t("trash")}</DialogTitle>
          <DialogDescription>{t("trashPeriodHint")}</DialogDescription>
        </DialogHeader>
        {(plans.isPending || tasks.isPending) && <p role="status">{common("loading")}</p>}
        {(error || plans.isError || tasks.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {t(error ? "saveError" : "loadError")}
          </p>
        )}
        {plans.data &&
          tasks.data &&
          (!plans.data.length ? (
            <p className="text-sm text-muted-foreground">{t("emptyPeriodTrash")}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {makePlanSlots(plans.data, data, tasks.data).map(({ plan, title, editable }) => (
                <li className="flex items-center justify-between gap-2 p-2 text-sm" key={plan.id}>
                  <div className="min-w-0 break-words">
                    <p className="font-medium">{title ?? t("taskSlot")}</p>
                    <time dateTime={plan.plan_date} className="text-xs text-muted-foreground">
                      {plan.plan_date}
                    </time>
                  </div>
                  {editable && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={mutation.isPending}
                      onClick={() => {
                        setError(false);
                        mutation.mutate(
                          { type: "apply", plan, change: { type: "restore" } },
                          { onError: () => setError(true) },
                        );
                      }}
                    >
                      {t("restore")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ))}
      </DialogContent>
    </Dialog>
  );
}
