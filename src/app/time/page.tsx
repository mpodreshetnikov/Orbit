"use client";

import React, { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, ChevronDown, Layers, LockKeyhole, Plus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useTimeLiveUpdates } from "@/hooks/use-time-live-updates";
import {
  useTimeMutation,
  useTimeWorkspace,
  type TimeAction,
  type TimeWorkspace,
} from "@/hooks/use-time-workspace";
import { TimeCatalog } from "./catalog";
import type { LeaveInlineTask } from "./task-inline-editor";
import { TimeTasksWithFeatures, type TaskListSettings } from "./tasks";
import { TeamProcessEntry } from "./team-process";
import { TimeTrash } from "./trash";
import { TimeInbox } from "./time-inbox";
import { parseTimeRoute, type TimeRoute } from "./time-notice-model";
import { TimeNavigation, type TimeSection } from "./time-navigation";
import { TimeReports } from "./time-reports";
import { TimeToday } from "./today";
import { TrackingTimerHeader, TrackingTimerProvider } from "./tracking-timer";
import { WeekGoals } from "./week-goals";
import { WeekPlanner } from "./week-plan";

type Context = { data: TimeWorkspace };

const colors = [
  "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  "bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200",
];

export default function TimePage() {
  const t = useTranslations("time");
  const common = useTranslations("common");
  const { data, isPending, isError, refetch } = useTimeWorkspace();

  if (isPending)
    return (
      <p role="status" className="py-16 text-center text-muted-foreground">
        {common("loading")}
      </p>
    );
  if (isError || !data)
    return (
      <section className="mx-auto max-w-sm py-16 text-center">
        <LockKeyhole className="mx-auto mb-4 size-8 text-muted-foreground" aria-hidden />
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="mt-4 font-medium" role={isError ? "alert" : "status"}>
          {t(isError ? "loadError" : "noAccess")}
        </p>
        {!isError && <p className="mt-1 text-sm text-muted-foreground">{t("private")}</p>}
        <Button variant="outline" className="mt-6" onClick={() => void refetch()}>
          {common(isError ? "retry" : "refresh")}
        </Button>
      </section>
    );
  return <WorkspaceTabs key={`${data.workspace.id}:${data.me.id}`} data={data} />;
}

function opensInbox(
  route: TimeRoute | undefined,
): route is Extract<TimeRoute, { section: "inbox" | "drafts" }> {
  return route?.section === "inbox" || route?.section === "drafts";
}

function WorkspaceTabs({ data }: Context) {
  const t = useTranslations("time");
  useTimeLiveUpdates(data.workspace.id, data.me.kind === "human" ? data.me.id : undefined);
  const memberTeams = new Set(
    data.links.filter((link) => link.member_id === data.me.id).map((link) => link.team_id),
  );
  const defaultTab =
    data.me.role !== "guest" &&
    data.teams.some((team) => !team.archived_at && memberTeams.has(team.id))
      ? "today"
      : "teams";
  const [route, setRoute] = useState(() =>
    typeof window === "undefined" ? undefined : parseTimeRoute(window.location.search),
  );
  const [tab, setTab] = useState<TimeSection>(
    route && !opensInbox(route) ? route.section : defaultTab,
  );
  const [projectsVisited, setProjectsVisited] = useState(tab === "projects");
  const [inboxOpen, setInboxOpen] = useState(() => opensInbox(route));
  useEffect(() => {
    function restoreRoute() {
      const restored = parseTimeRoute(window.location.search);
      setRoute(restored);
      setTab(restored && !opensInbox(restored) ? restored.section : defaultTab);
      setInboxOpen(opensInbox(restored));
    }
    window.addEventListener("popstate", restoreRoute);
    return () => window.removeEventListener("popstate", restoreRoute);
  }, [defaultTab]);
  const [trashEntry, setTrashEntry] = useState<
    | { origin: "projects" | "goals"; week: string; kind?: "goal" }
    | { origin: "tasks"; kind: "task" }
  >();
  const [goalEntry, setGoalEntry] = useState<{ id: string; week: string; projectId: string }>();
  function openTrash(entry: NonNullable<typeof trashEntry>) {
    clearRoute();
    setTrashEntry(entry);
    setTab("trash");
  }
  function openGoal(id: string, week: string, projectId: string) {
    clearRoute();
    setGoalEntry({ id, week, projectId });
    setTrashEntry(undefined);
    setTab("goals");
  }
  const [projectContext, setProjectContext] = useState<{
    id: string;
    create: boolean;
    directionId?: string;
  }>();
  const mainTaskList = useState<TaskListSettings>();
  const projectInlineGuard = useRef<LeaveInlineTask | null>(null);
  const [projectPath, setProjectPath] = useState<{ projectId: string; directionId?: string }>();
  const sections = (
    [
      "today",
      "planner",
      "goals",
      "tasks",
      "projects",
      "reports",
      "teams",
      "members",
      "trash",
      "profile",
    ] as TimeSection[]
  ).filter((section) => section !== "reports" || data.settings.show_time_tracking);
  function clearRoute() {
    const url = new URL(window.location.href);
    if (!route && !parseTimeRoute(url.search)) return;
    for (const key of ["section", "plan", "date", "draft", "view"]) url.searchParams.delete(key);
    window.history.replaceState(null, "", url);
    setRoute(undefined);
  }
  function openNoticeRoute(href: string) {
    const next = parseTimeRoute(new URL(href, window.location.origin).search);
    if (!next) return;
    window.history.pushState(null, "", href);
    if (opensInbox(next)) setInboxOpen(true);
    else setTab(next.section);
    setRoute(next);
  }
  function changeSection(value: string) {
    const section = sections.find((key) => key === value);
    if (!section) return;
    const navigate = () => {
      clearRoute();
      if (section === "projects") setProjectsVisited(true);
      setTab(section);
      setTrashEntry(undefined);
      setGoalEntry(undefined);
      setProjectContext(undefined);
    };
    const guard = tab === "projects" && section !== tab ? projectInlineGuard.current : null;
    if (guard) guard(navigate);
    else navigate();
  }
  const contents = (
    <Tabs
      value={tab}
      onValueChange={changeSection}
      orientation="vertical"
      className="grid min-w-0 items-start gap-4 lg:grid-cols-[10.75rem_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[11.5rem_minmax(0,1fr)] xl:gap-10 [&:has([data-tracking-active])]:max-lg:pb-20"
    >
      <h1 className="sr-only">{t("title")}</h1>
      <TimeNavigation
        section={tab}
        available={sections}
        onChange={changeSection}
        tracking={<TrackingTimerHeader />}
        inbox={
          data.me.kind === "human" && (
            <TimeInbox
              key={route?.section === "drafts" ? `drafts:${route.id ?? "all"}` : "inbox"}
              data={data}
              initialDrafts={route?.section === "drafts"}
              initialDraftId={route?.section === "drafts" ? route.id : undefined}
              open={inboxOpen}
              onOpenChange={(open) => {
                if (!open && opensInbox(route)) clearRoute();
                setInboxOpen(open);
              }}
              onNavigate={openNoticeRoute}
            />
          )
        }
      />
      <div className="min-w-0 [&>[role=tabpanel]]:mt-0">
        <TabsContent value="today">
          <TimeToday data={data} />
        </TabsContent>
        <TabsContent value="goals">
          <WeekGoals
            data={data}
            key={goalEntry?.id}
            initialWeek={trashEntry?.origin === "goals" ? trashEntry.week : goalEntry?.week}
            initialGoalId={goalEntry?.id}
            initialProjectId={goalEntry?.projectId}
            onOpenTrash={(week) => openTrash({ origin: "goals", week, kind: "goal" })}
          />
        </TabsContent>
        <TabsContent value="teams">
          <Directory data={data} teams />
        </TabsContent>
        {projectsVisited && (
          <TabsContent value="projects" forceMount hidden={tab !== "projects"}>
            <TimeCatalog
              data={data}
              active={tab === "projects"}
              projectPath={projectPath}
              inlineTaskGuard={projectInlineGuard}
              initialWeek={trashEntry?.origin === "projects" ? trashEntry.week : undefined}
              onOpenTrash={(week, kind) => openTrash({ origin: "projects", week, kind })}
              onOpenGoal={openGoal}
              onShowTasks={(id, create, directionId) => {
                clearRoute();
                setProjectContext({ id, create, directionId });
                setTab("tasks");
              }}
            />
          </TabsContent>
        )}
        <TabsContent value="tasks">
          {projectContext && (
            <Button
              variant="ghost"
              size="sm"
              className="mb-3"
              onClick={() => changeSection("projects")}
            >
              <ArrowLeft aria-hidden />
              {t("catalog.back")}
            </Button>
          )}
          <TimeTasksWithFeatures
            key={projectContext ? `project:${projectContext.id}` : "main"}
            data={data}
            projectContext={projectContext}
            mainListState={projectContext ? undefined : mainTaskList}
            onOpenTrash={() => openTrash({ origin: "tasks", kind: "task" })}
            onOpenGoal={openGoal}
            onOpenProjectPath={(projectId, directionId) => {
              changeSection("projects");
              setProjectPath({ projectId, directionId });
            }}
          />
        </TabsContent>
        <TabsContent value="planner">
          <WeekPlanner
            data={data}
            key={route?.section === "planner" ? `${route.date}:${route.id}` : "planner"}
            initialDate={route?.section === "planner" ? route.date : undefined}
            initialPlanId={route?.section === "planner" ? route.id : undefined}
          />
        </TabsContent>
        <TabsContent value="reports">
          <TimeReports data={data} />
        </TabsContent>
        <TabsContent value="trash">
          <TimeTrash
            data={data}
            key={trashEntry?.kind}
            initialKind={trashEntry?.kind}
            onBack={trashEntry && (() => setTab(trashEntry.origin))}
            backLabel={
              trashEntry &&
              t(
                trashEntry.origin === "tasks"
                  ? "trash.backToTasks"
                  : trashEntry.origin === "goals"
                    ? "goals.heading"
                    : "catalog.back",
              )
            }
          />
        </TabsContent>
        <TabsContent value="members">
          <Directory data={data} />
        </TabsContent>
        <TabsContent value="profile">
          <Profile data={data} />
        </TabsContent>
      </div>
    </Tabs>
  );
  return (
    <TrackingTimerProvider data={data} keyboardEnabled={tab === "today"}>
      {contents}
    </TrackingTimerProvider>
  );
}

function Member({ data, person }: Context & { person: TimeWorkspace["members"][number] }) {
  const t = useTranslations("time");
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted font-medium"
        aria-hidden
      >
        {person.display_name.slice(0, 1).toUpperCase()}
      </span>
      <div className="min-w-0">
        <p className="break-words font-medium">
          {person.display_name}
          {person.id === data.me.id && (
            <span className="ml-2 text-xs text-teal-700 dark:text-teal-400">{t("you")}</span>
          )}
        </p>
        <p className="break-words text-xs text-muted-foreground">
          @{person.handle}
          {person.email && ` · ${person.email}`}
          {person.kind === "agent" && ` · ${t("agent")}`}
          {person.status !== "active" && ` · ${t("inactive")}`}
        </p>
      </div>
    </div>
  );
}

function Directory({ data, teams = false }: Context & { teams?: boolean }) {
  const t = useTranslations("time");
  const [open, setOpen] = useState(false);
  const admin = data.me.role === "owner" || data.me.role === "admin";
  const canCreate =
    admin ||
    (teams && data.me.role === "member" && data.workspace.team_creation_policy === "members");

  return (
    <section>
      <div className="mb-4 flex min-h-10 items-center justify-between gap-2">
        <h2 className="font-medium tabular-nums">
          {teams
            ? t("teamCount", { count: data.teams.length })
            : t("memberCount", { count: data.members.length })}
        </h2>
        {canCreate && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button className="h-10 px-3">
                {teams ? <Plus aria-hidden /> : <UserPlus aria-hidden />}
                {t(teams ? "newTeam" : "addMember")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl p-5">
              <DialogHeader>
                <DialogTitle>{t(teams ? "newTeam" : "addMember")}</DialogTitle>
                <DialogDescription>{t(teams ? "autoJoin" : "addHint")}</DialogDescription>
              </DialogHeader>
              {teams ? (
                <NewTeam data={data} close={() => setOpen(false)} />
              ) : (
                <AddMember data={data} close={() => setOpen(false)} />
              )}
            </DialogContent>
          </Dialog>
        )}
      </div>
      <ul className="divide-y rounded-xl border bg-card text-sm">
        {teams
          ? data.teams.map((team) => {
              const ids = new Set(
                data.links.filter((link) => link.team_id === team.id).map((link) => link.member_id),
              );
              const people = data.members.filter(
                (person) => ids.has(person.id) && person.status === "active",
              );
              return (
                <li key={team.id}>
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-4 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
                      <span
                        className={`grid size-10 shrink-0 place-items-center rounded-lg ${colors[team.color_index]}`}
                      >
                        <Layers className="size-5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2">
                          <span className="min-w-0 break-words font-medium">{team.name}</span>
                          <code className="rounded border px-1.5 text-xs">{team.key}</code>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t("memberCount", { count: people.length })}
                          {team.archived_at
                            ? ` · ${t("archived")}`
                            : team.id === data.settings.default_team_id && ` · ${t("default")}`}
                        </p>
                      </div>
                      <ChevronDown
                        className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                        aria-hidden
                      />
                    </summary>
                    <TeamProcessEntry data={data} team={team} />
                    <div className="grid gap-3 px-4 pb-4 sm:grid-cols-2 sm:pl-[4.25rem]">
                      {people.map((person) => (
                        <Member key={person.id} person={person} data={data} />
                      ))}
                      {!people.length && <span>{t("emptyMembers")}</span>}
                    </div>
                  </details>
                </li>
              );
            })
          : data.members.map((person) => {
              const teamIds = new Set(
                data.links
                  .filter((link) => link.member_id === person.id)
                  .map((link) => link.team_id),
              );
              return (
                <li
                  key={person.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <Member person={person} data={data} />
                  <div className="flex flex-wrap gap-1">
                    {data.teams
                      .filter((team) => teamIds.has(team.id))
                      .map((team) => (
                        <code
                          key={team.id}
                          className={`rounded px-2 py-1 text-xs ${colors[team.color_index]}`}
                        >
                          {team.key}
                        </code>
                      ))}
                  </div>
                </li>
              );
            })}
        {!(teams ? data.teams.length : data.members.length) && (
          <li className="p-6 text-center text-muted-foreground">
            {t(teams ? "emptyTeams" : "emptyMembers")}
          </li>
        )}
      </ul>
    </section>
  );
}

type FormProps = Context & {
  children: React.ReactNode;
  action: (values: FormData) => TimeAction;
  submit: string;
  disabled?: boolean;
  close?: () => void;
};

function TimeForm({ data, children, action, submit, disabled, close }: FormProps) {
  const t = useTranslations("time");
  const mutation = useTimeMutation(data.workspace.id);
  return (
    <form
      className="space-y-4"
      onChange={mutation.isError || mutation.isSuccess ? mutation.reset : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate(action(new FormData(event.currentTarget)), { onSuccess: close });
      }}
    >
      <fieldset disabled={mutation.isPending} className="min-w-0 space-y-4">
        {children}
      </fieldset>
      {mutation.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t("saveError")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {mutation.isSuccess && (
          <span role="status" className="text-sm text-teal-700 dark:text-teal-400">
            {t("saved")}
          </span>
        )}
        <Button type="submit" className="h-10" disabled={disabled || mutation.isPending}>
          {mutation.isPending ? t("saving") : submit}
        </Button>
      </div>
    </form>
  );
}

function NewTeam({ data, close }: Context & { close: () => void }) {
  const t = useTranslations("time");
  const [key, setKey] = useState("");
  return (
    <TimeForm
      data={data}
      close={close}
      submit={t("createTeam")}
      action={(form) => ({
        type: "createTeam",
        name: String(form.get("name")).trim(),
        key,
      })}
    >
      <div className="space-y-2">
        <Label htmlFor="team-name">{t("teamName")}</Label>
        <Input id="team-name" name="name" required maxLength={100} pattern=".*\S.*" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="team-key">{t("teamKey")}</Label>
        <Input
          id="team-key"
          className="font-mono"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value.toUpperCase())}
          pattern="(?!ADR$|PRJ$|INI$)[A-Z]{2,5}"
          maxLength={5}
          required
          aria-describedby="key-help"
        />
        <p id="key-help" className="text-sm text-muted-foreground">
          {t("keyHelp")}
        </p>
      </div>
    </TimeForm>
  );
}

function AddMember({ data, close }: Context & { close: () => void }) {
  const t = useTranslations("time");
  const common = useTranslations("common");
  const [search, setSearch] = useState("");
  const [email, setEmail] = useState("");
  const people = data.candidates.filter((person) =>
    person.email.includes(search.trim().toLowerCase()),
  );
  if (!data.candidates.length) return <p className="text-sm">{t("noCandidates")}</p>;
  return (
    <TimeForm
      data={data}
      close={close}
      submit={common("add")}
      disabled={!email}
      action={() => ({ type: "addMember", email })}
    >
      <Input
        type="search"
        aria-label={t("searchEmail")}
        placeholder={t("searchEmail")}
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setEmail("");
        }}
      />
      <div className="max-h-60 overflow-y-auto rounded-lg border">
        {people.map((person) => (
          <label
            key={person.email}
            className="flex cursor-pointer items-center gap-3 px-3 py-3 text-sm hover:bg-muted has-[:checked]:bg-muted"
          >
            <input
              type="radio"
              name="email"
              checked={email === person.email}
              onChange={() => setEmail(person.email)}
              required
            />
            <span className="min-w-0 break-words">{person.email}</span>
          </label>
        ))}
        {!people.length && <p className="p-3 text-sm">{common("noResults")}</p>}
      </div>
    </TimeForm>
  );
}

function Profile({ data }: Context) {
  const { me, settings } = data;
  const t = useTranslations("time");
  const joined = new Set(
    data.links.filter((link) => link.member_id === me.id).map((link) => link.team_id),
  );
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      <section className="space-y-5 rounded-xl border p-5">
        <h2 className="font-semibold">{t("profile")}</h2>
        <TimeForm
          data={data}
          submit={t("saveProfile")}
          action={(values) => ({
            type: "updateProfile",
            member_id: me.id,
            display_name: String(values.get("name")).trim(),
            handle: String(values.get("handle")),
          })}
        >
          <Label className="grid gap-2">
            {t("displayName")}
            <Input
              name="name"
              defaultValue={me.display_name}
              required
              maxLength={100}
              pattern="[^@]*[^@\s][^@]*"
            />
          </Label>
          <Label className="grid gap-2">
            {t("handle")}
            <Input
              name="handle"
              defaultValue={me.handle}
              required
              maxLength={32}
              pattern="[a-z0-9._\-]{2,32}"
              aria-describedby="handle-help"
            />
          </Label>
          <p id="handle-help" className="text-sm text-muted-foreground">
            {t("handleHelp")}
          </p>
        </TimeForm>
      </section>
      <section className="space-y-5 rounded-xl border p-5">
        <h2 className="font-semibold">{t("preferences")}</h2>
        <TimeForm
          data={data}
          submit={t("savePreferences")}
          action={(values) => ({
            type: "updatePreferences",
            closed_on_top: values.has("closed"),
            show_time_tracking: values.has("tracking"),
            time_zone: String(values.get("zone")).trim() || null,
            default_team_id: String(values.get("team")) || null,
          })}
        >
          <Label className="grid gap-2">
            {t("zone")}
            <Input
              name="zone"
              list="time-zones"
              placeholder={data.workspace.time_zone}
              defaultValue={settings.time_zone ?? ""}
              aria-describedby="zone-info"
            />
          </Label>
          <datalist id="time-zones">
            {["UTC", ...Intl.supportedValuesOf("timeZone")].map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
          <p id="zone-info" className="text-sm text-muted-foreground">
            {t("zoneDefault", { zone: data.workspace.time_zone })}
          </p>
          <Label className="grid min-w-0 gap-2">
            {t("defaultTeam")}
            <select
              name="team"
              className="block h-10 w-full rounded-md border bg-background px-2 font-normal"
              defaultValue={settings.default_team_id ?? ""}
            >
              <option value="">{t("inherited")}</option>
              {data.teams
                .filter((team) => joined.has(team.id) && !team.archived_at)
                .map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
            </select>
          </Label>
          <Label className="flex min-h-8 items-center gap-3">
            <input
              type="checkbox"
              name="closed"
              className="size-4 accent-teal-700"
              defaultChecked={settings.closed_on_top}
            />
            {t("closedFirst")}
          </Label>
          <Label className="flex min-h-8 items-center gap-3">
            <input
              type="checkbox"
              name="tracking"
              className="size-4 accent-teal-700"
              defaultChecked={settings.show_time_tracking}
            />
            {t("showTracking")}
          </Label>
        </TimeForm>
      </section>
    </div>
  );
}
