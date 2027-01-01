import { renderToString } from "react-dom/server";
import * as navigation from "./time-navigation";
import React, { useEffect, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import TimeLayout from "./layout";
import TimePage from "./page";
import type { LeaveInlineTask } from "./task-inline-editor";
import type { TimeTasksWithFeatures } from "./tasks";

const hooks = vi.hoisted(() => ({
  useTimeWorkspace: vi.fn(),
  useTimeMutation: vi.fn(),
  useTimeLiveUpdates: vi.fn(),
}));
const projectGuard = vi.hoisted(() => vi.fn((run: () => void) => run()));
vi.mock("@/hooks/use-time-workspace", () => hooks);
vi.mock("@/hooks/use-time-live-updates", () => ({ useTimeLiveUpdates: hooks.useTimeLiveUpdates }));
vi.mock("./time-inbox", () => ({
  TimeInbox: ({
    open,
    initialDrafts,
    initialDraftId,
    onOpenChange,
    onNavigate,
  }: {
    open: boolean;
    initialDrafts?: boolean;
    initialDraftId?: string;
    onOpenChange: (open: boolean) => void;
    onNavigate: (href: string) => void;
  }) => {
    const [draft] = useState(initialDraftId);
    return (
      <>
        <button onClick={() => onOpenChange(true)}>Open test inbox</button>
        <button onClick={() => onNavigate("/time?section=inbox")}>Open inbox notice</button>
        <button onClick={() => onNavigate("/time?section=drafts")}>Open draft notice</button>
        {open && (
          <section aria-label="Test inbox">
            <h2>{initialDrafts ? "Drafts opened" : "Inbox opened"}</h2>
            {draft && <p>{draft}</p>}
            <button onClick={() => onNavigate("/time?section=reports")}>Open report notice</button>
            <button onClick={() => onNavigate("/time?section=unknown")}>Open invalid notice</button>
            <button onClick={() => onOpenChange(false)}>Close test inbox</button>
          </section>
        )}
      </>
    );
  },
}));
vi.mock("./week-plan", () => ({
  WeekPlanner: ({
    initialDate,
    initialPlanId,
  }: {
    initialDate?: string;
    initialPlanId?: string;
  }) => {
    const [selection] = useState({ initialDate, initialPlanId });
    return (
      <p>
        {selection.initialDate ?? "Current week"} {selection.initialPlanId ?? "Weekly overview"}
      </p>
    );
  },
}));
vi.mock("./catalog", () => ({
  TimeCatalog: ({
    active,
    initialWeek,
    inlineTaskGuard,
    onShowTasks,
    onOpenTrash,
  }: {
    active: boolean;
    initialWeek?: string;
    inlineTaskGuard?: React.RefObject<LeaveInlineTask | null>;
    onShowTasks: (id: string, create: boolean, directionId?: string) => void;
    onOpenTrash: (week: string, kind?: "goal") => void;
  }) => {
    const [query, setQuery] = useState("");
    useEffect(() => {
      if (!inlineTaskGuard) return;
      inlineTaskGuard.current = projectGuard;
      return () => {
        inlineTaskGuard.current = null;
      };
    }, [inlineTaskGuard]);
    return (
      <>
        <p>{initialWeek ?? "Current project week"}</p>
        <input
          aria-label="Project query"
          value={query}
          disabled={!active}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button onClick={() => onShowTasks("project-1", true, "direction-1")}>
          Create a project task
        </button>
        <button onClick={() => onShowTasks("project-1", false)}>Open project tasks</button>
        <button onClick={() => onOpenTrash("2027-01-11")}>Open project trash</button>
      </>
    );
  },
}));
vi.mock("./tasks", () => ({
  TimeTasksWithFeatures: ({
    projectContext,
    mainListState,
    onOpenTrash,
    onOpenGoal,
  }: React.ComponentProps<typeof TimeTasksWithFeatures>) => (
    <>
      <p>
        {projectContext
          ? `${projectContext.id} ${projectContext.create ? "create" : "list"} ${projectContext.directionId}`
          : "All tasks"}
      </p>
      {mainListState && (
        <button
          onClick={() =>
            mainListState[1]({
              view: "mine",
              group: "state",
              sort: "order",
              search: "",
              teamFilter: "",
              projectFilter: "",
              directionFilter: "",
              stateFilter: "",
              assigneeFilter: "",
              priorityFilter: "",
              labelFilter: "",
            })
          }
        >
          {mainListState[0]?.view === "mine" ? "My tasks selected" : "Select my tasks"}
        </button>
      )}
      <button onClick={onOpenTrash}>Open task trash</button>
      <button onClick={() => onOpenGoal?.("goal-1", "2027-01-18", "project-1")}>
        Open task goal
      </button>
    </>
  ),
}));
vi.mock("./week-goals", () => ({
  WeekGoals: ({
    initialWeek,
    initialGoalId,
    initialProjectId,
    onOpenTrash,
  }: {
    initialWeek?: string;
    initialGoalId?: string;
    initialProjectId?: string;
    onOpenTrash: (week: string) => void;
  }) => (
    <>
      <p>
        {initialWeek ?? "Current goal week"} {initialGoalId} {initialProjectId}
      </p>
      <button onClick={() => onOpenTrash("2027-01-25")}>Open goal trash</button>
    </>
  ),
}));
vi.mock("./trash", () => ({
  TimeTrash: ({
    initialKind,
    onBack,
    backLabel,
  }: {
    initialKind?: string;
    onBack?: () => void;
    backLabel?: string;
  }) => (
    <>
      <p>{initialKind ?? "All deleted items"}</p>
      {onBack && <button onClick={onBack}>{backLabel}</button>}
    </>
  ),
}));
vi.mock("./today", () => ({ TimeToday: () => <h2>Day plan</h2> }));
vi.mock("./time-reports", () => ({ TimeReports: () => <h2>Time reports</h2> }));
vi.mock("./tracking-timer", () => ({
  TrackingTimerProvider: ({
    children,
    keyboardEnabled,
  }: {
    children: React.ReactNode;
    keyboardEnabled: boolean;
  }) => <div data-timer-shortcuts={keyboardEnabled}>{children}</div>,
  TrackingTimerHeader: () => null,
  useTrackingTimer: () => undefined,
}));
vi.mock("@/components/layout", () => ({
  LanguageSync: () => null,
  TopNav: () => <nav aria-label="Orbit" />,
}));

const ana = { id: "m", status: "active", display_name: "Ana", handle: "ana", kind: "human" };
const home = { id: "t", name: "Home", key: "HOME", color_index: 0 };
const work = { id: "w2", name: "Work", key: "WORK", color_index: 1 };
const links = [
  { member_id: "m", team_id: "t" },
  { member_id: "b", team_id: "w2" },
  { member_id: "past", team_id: "t" },
];

function setupWorkspace(role = "owner", overrides = {}, state = {}) {
  const me = { ...ana, role };
  const data = {
    workspace: {
      id: "w",
      name: "Family",
      time_zone: "UTC",
      mode: "family",
      team_creation_policy: "admins",
    },
    me,
    members: [me],
    candidates: [{ email: "ben@example.com" }],
    links: [{ member_id: "m", team_id: "t", team_role: "member" }],
    teams: [home],
    settings: {
      time_zone: null,
      closed_on_top: false,
      show_time_tracking: true,
      default_team_id: "t",
    },
  };
  const mutate = vi.fn((_: unknown, callbacks: { onSuccess?: () => void }) =>
    callbacks.onSuccess?.(),
  );
  const reset = vi.fn();
  hooks.useTimeWorkspace.mockReturnValue({ data: { ...data, ...overrides }, ...state });
  hooks.useTimeMutation.mockReturnValue({ mutate, reset });
  return { data, mutate, reset };
}

function show(role = "owner", overrides = {}, state = {}) {
  const { data, mutate, reset } = setupWorkspace(role, overrides, state);
  const { unmount, rerender } = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimePage />
    </NextIntlClientProvider>,
  );
  return {
    user: userEvent.setup(),
    mutate,
    reset,
    unmount,
    refreshTeamAccess() {
      hooks.useTimeWorkspace.mockReturnValue({ data });
      rerender(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TimePage />
        </NextIntlClientProvider>,
      );
    },
  };
}

afterEach(() => {
  window.history.replaceState(null, "", "/");
  hooks.useTimeLiveUpdates.mockClear();
  projectGuard.mockReset();
});

function popTo(query: string) {
  act(() => {
    window.history.replaceState(null, "", `/time${query}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

describe("Time workspace", () => {
  it("renders the member's default section before the browser location is available", () => {
    setupWorkspace();
    let markup: string;
    vi.stubGlobal("window", undefined);
    try {
      markup = renderToString(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <TimePage />
        </NextIntlClientProvider>,
      );
    } finally {
      vi.unstubAllGlobals();
    }
    const body = new DOMParser().parseFromString(markup, "text/html").body;
    expect(body.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Today");
    expect(body.querySelector('[role="tabpanel"] h2')?.textContent).toBe("Day plan");
  });

  it("ignores a stale navigation request for disabled reports", () => {
    const menu = vi.spyOn(navigation, "TimeNavigation");
    try {
      show("member", { settings: { show_time_tracking: false } });
      const { onChange } = menu.mock.calls.at(-1)![0];
      act(() => onChange("reports"));
      expect(screen.getByRole("tab", { name: "Today" })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("heading", { name: "Day plan" })).toBeVisible();
    } finally {
      menu.mockRestore();
    }
  });

  it.each([
    ["guest with a team", "guest", [home], links, "Teams"],
    [
      "member of an archived team",
      "member",
      [{ ...home, archived_at: "2027-01-01" }],
      links,
      "Teams",
    ],
    ["member with only another person's team", "member", [work], links, "Teams"],
    ["member of an active team", "member", [home], links, "Today"],
  ])("opens the right starting section for a %s", (_label, role, teams, memberLinks, tab) => {
    const active = show(role, { teams, links: memberLinks });
    const panel = screen.getByRole("tabpanel", { name: tab });
    expect(panel).toBeVisible();
    expect(panel.closest("[data-timer-shortcuts]")).toHaveAttribute(
      "data-timer-shortcuts",
      String(tab === "Today"),
    );
    active.unmount();
  });

  it("uses private member updates and the inbox only for a human identity", () => {
    const active = show();
    expect(screen.getByRole("button", { name: "Open test inbox" })).toBeVisible();
    expect(hooks.useTimeLiveUpdates).toHaveBeenLastCalledWith("w", "m");
    active.unmount();
    show("member", { me: { ...ana, role: "member", kind: "agent" } });
    expect(screen.queryByRole("button", { name: "Open test inbox" })).not.toBeInTheDocument();
    expect(hooks.useTimeLiveUpdates).toHaveBeenLastCalledWith("w", undefined);
  });

  it("treats an initial inbox link as an overlay and restores the current default after joining", () => {
    window.history.replaceState(null, "", "/time?section=inbox&source=mail");
    const { refreshTeamAccess } = show("member", { links: [] });
    expect(screen.getByRole("tabpanel", { name: "Teams" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Test inbox" })).toBeVisible();
    refreshTeamAccess();
    popTo("?section=reports");
    expect(screen.queryByRole("region", { name: "Test inbox" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: messages.time.reports.heading, selected: true }),
    ).toBeVisible();
    popTo("?section=inbox");
    expect(screen.getByRole("tabpanel", { name: "Today" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Inbox opened" })).toBeVisible();
  });

  it("clears notification links on close without discarding the underlying page or unrelated parameters", () => {
    window.history.replaceState(null, "", "/time?section=reports&source=mail");
    show();
    const inbox = () => screen.queryByRole("region", { name: "Test inbox" });
    const close = () => fireEvent.click(screen.getByRole("button", { name: "Close test inbox" }));
    expect(inbox()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open test inbox" }));
    close();
    expect(window.location.search).toBe("?section=reports&source=mail");
    fireEvent.click(screen.getByRole("button", { name: "Open inbox notice" }));
    expect(inbox()).toBeVisible();
    close();
    expect(window.location.search).toBe("");
    expect(screen.getByRole("heading", { name: "Time reports" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open test inbox" }));
    close();
    expect(inbox()).not.toBeInTheDocument();
    popTo("?section=drafts&source=mail");
    fireEvent.click(screen.getByRole("button", { name: "Open test inbox" }));
    expect(window.location.search).toBe("?section=drafts&source=mail");
    close();
    expect(window.location.search).toBe("?source=mail");
  });

  it("clears an address-bar deep link even when it arrived after mount without popstate", async () => {
    const { user } = show();
    window.history.replaceState(null, "", "/time?section=planner&date=2027-01-18&source=mail");
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(screen.getByRole("tabpanel", { name: "Teams" })).toBeVisible();
    expect(window.location.search).toBe("?source=mail");
  });

  it("restores dated planner links and resets the view when leaving the link", async () => {
    const plan = "f9385012-f7ae-48fe-9d8b-32aada445a1f";
    window.history.replaceState(
      null,
      "",
      `/time?section=planner&date=2027-01-11&plan=${plan}&source=notice`,
    );
    const { user, unmount } = show();
    expect(screen.getByText(`2027-01-11 ${plan}`)).toBeVisible();
    popTo("?section=planner&date=2027-01-18&source=notice");
    expect(screen.getByText("2027-01-18 Weekly overview")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Today" }));
    expect(window.location.search).toBe("?source=notice");
    expect(screen.getByRole("tabpanel", { name: "Today" })).toBeVisible();
    popTo("?section=planner");
    expect(screen.getByText("Current week Weekly overview")).toBeVisible();
    popTo("");
    expect(screen.getByRole("tabpanel", { name: "Today" })).toBeVisible();
    const removeListener = vi.spyOn(window, "removeEventListener");
    try {
      unmount();
      expect(removeListener).toHaveBeenCalledWith("popstate", expect.any(Function));
    } finally {
      removeListener.mockRestore();
    }
  });

  it("restores draft and inbox links, closes them, and opens notification destinations", async () => {
    const first = "f9385012-f7ae-48fe-9d8b-32aada445a1f";
    const second = "a18ebc61-bac4-4798-b218-a621d36d8f12";
    window.history.replaceState(null, "", `/time?section=drafts&draft=${first}&view=mine`);
    const { user } = show();
    expect(screen.getByRole("tabpanel", { name: "Today" })).toBeVisible();
    expect(screen.getByText(first)).toBeVisible();
    popTo(`?section=drafts&draft=${second}`);
    expect(screen.getByRole("heading", { name: "Drafts opened" })).toBeVisible();
    expect(screen.getByText(second)).toBeVisible();
    popTo("?section=inbox");
    expect(screen.getByRole("heading", { name: "Inbox opened" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open invalid notice" }));
    expect(window.location.search).toBe("?section=inbox");
    await user.click(screen.getByRole("button", { name: "Close test inbox" }));
    expect(screen.queryByRole("region", { name: "Test inbox" })).not.toBeInTheDocument();
    expect(window.location.search).toBe("");
    await user.click(screen.getByRole("button", { name: "Open draft notice" }));
    expect(screen.getByRole("heading", { name: "Drafts opened" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open report notice" }));
    expect(screen.getByRole("heading", { name: "Time reports" })).toBeVisible();
    expect(window.location.search).toBe("?section=reports");
  });

  it("preserves unrelated parameters and omits the reports tab when tracking is off", async () => {
    window.history.replaceState(null, "", "/time?view=mine&source=notice");
    const { user } = show("owner", { settings: { show_time_tracking: false } });
    expect(
      screen.queryByRole("tab", { name: messages.time.reports.heading }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(screen.getByRole("tabpanel", { name: "Teams" })).toBeVisible();
    expect(window.location.search).toBe("?view=mine&source=notice");
  });

  it("preserves project, task, and goal context when following their secondary destinations", async () => {
    const { user } = show();
    await user.click(screen.getByRole("tab", { name: "Projects" }));
    await user.click(screen.getByRole("button", { name: "Open project trash" }));
    expect(screen.getByText("All deleted items")).toBeVisible();
    await user.click(screen.getByRole("button", { name: messages.time.catalog.back }));
    expect(screen.getByText("2027-01-11")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Create a project task" }));
    expect(screen.getByText("project-1 create direction-1")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open task trash" }));
    expect(screen.getByText("task", { selector: "p" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: messages.time.trash.backToTasks }));
    expect(screen.getByText("project-1 create direction-1")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open task goal" }));
    expect(screen.getByText("2027-01-18 goal-1 project-1")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open goal trash" }));
    expect(screen.getByText("goal", { selector: "p" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: messages.time.goals.heading }));
    expect(screen.getByText("2027-01-25 goal-1 project-1")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Tasks" }));
    expect(screen.getByText("All tasks")).toBeVisible();
  });

  it("retains the project after returning from scoped tasks and restores the main task settings", async () => {
    const { user } = show();
    expect(screen.queryByLabelText("Project query")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Tasks" }));
    expect(screen.queryByLabelText("Project query")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Select my tasks" }));
    await user.click(screen.getByRole("tab", { name: "Projects" }));
    await user.type(screen.getByLabelText("Project query"), "Orchard");
    await user.click(screen.getByRole("button", { name: "Open project tasks" }));

    expect(screen.getByText("project-1 list undefined")).toBeVisible();
    expect(screen.getByLabelText("Project query")).not.toBeVisible();
    expect(screen.getByLabelText("Project query")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "My tasks selected" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: messages.time.catalog.back }));
    expect(screen.getByLabelText("Project query")).toHaveValue("Orchard");
    expect(screen.getByLabelText("Project query")).toBeEnabled();
    await user.click(screen.getByRole("tab", { name: "Tasks" }));
    expect(screen.getByRole("button", { name: "My tasks selected" })).toBeVisible();
  });

  it("defers navigation away from Projects until the inline editor allows it", async () => {
    const menu = vi.spyOn(navigation, "TimeNavigation");
    try {
      const { user } = show();
      await user.click(screen.getByRole("tab", { name: "Projects" }));
      await user.type(screen.getByLabelText("Project query"), "Orchard");
      act(() => menu.mock.calls.at(-1)![0].onChange("projects"));
      expect(projectGuard).not.toHaveBeenCalled();

      projectGuard.mockImplementationOnce(() => undefined);
      const tasks = screen.getByRole("tab", { name: "Tasks" });
      fireEvent.mouseDown(tasks, { button: 0 });
      expect(projectGuard).toHaveBeenCalledOnce();
      expect(screen.getByRole("tabpanel", { name: "Projects" })).toBeVisible();
      expect(screen.getByLabelText("Project query")).toHaveValue("Orchard");

      fireEvent.mouseDown(tasks, { button: 0 });
      expect(projectGuard).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("tabpanel", { name: "Tasks" })).toBeVisible();
      await user.click(screen.getByRole("tab", { name: "Teams" }));
      expect(projectGuard).toHaveBeenCalledTimes(2);
      expect(screen.getByRole("tabpanel", { name: "Teams" })).toBeVisible();
    } finally {
      menu.mockRestore();
    }
  });

  it("keeps the workspace in its own landmark outside the shared navigation", () => {
    render(<TimeLayout>Family workspace</TimeLayout>);
    const main = screen.getByRole("main");
    expect(main).toHaveTextContent("Family workspace");
    expect(main).not.toContainElement(screen.getByRole("navigation", { name: "Orbit" }));
  });

  it("changes the current section with the sidebar keyboard controls and phone menu", async () => {
    const { user } = show();
    const tabs = within(screen.getByRole("tablist", { name: "Time sections" }));
    expect(tabs.getByRole("tab", { name: "Today", selected: true })).toBeVisible();
    await user.click(tabs.getByRole("tab", { name: "Teams" }));
    const teams = tabs.getByRole("tab", { name: "Teams", selected: true });
    teams.focus();
    await user.keyboard("{ArrowDown}");
    expect(tabs.getByRole("tab", { name: "Members", selected: true })).toHaveFocus();
    await user.click(
      screen.getByRole("button", { name: "Time sections, current section Members" }),
    );
    await user.click(screen.getByRole("menuitemradio", { name: "My profile" }));
    expect(screen.getByRole("tabpanel", { name: "My profile" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Time sections, current section My profile" }),
    ).toHaveFocus();
  });

  it("does not mistake loading for a membership denial", () => {
    hooks.useTimeWorkspace.mockReturnValueOnce({ isPending: true });
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByText(/Ask the owner/)).not.toBeInTheDocument();
  });

  it("keeps unavailable teams and identities distinct from addable people", async () => {
    const { user } = show("admin", {
      teams: [{ id: "s", key: "OLD", name: "Old team", archived_at: "2026-01-01", color_index: 1 }],
      members: [
        {
          id: "past",
          display_name: "Helper",
          handle: "helper",
          kind: "agent",
          status: "deactivated",
        },
      ],
      candidates: [],
    });
    expect(screen.getByText(/Archived/)).toBeInTheDocument();
    await user.click(screen.getByText("Old team"));
    expect(screen.getByText("No visible members.")).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByText(/@helper/)).toHaveTextContent("Agent · Deactivated");
    await user.click(screen.getByRole("button", { name: "Add member" }));
    expect(screen.getByText("All eligible people have joined.")).toBeVisible();
  });

  it("shows failed preferences separately from an in-flight profile edit", async () => {
    const { user } = show("member", { teams: [] });
    expect(screen.getByText("No teams are available yet.")).toBeVisible();
    const reset = vi.fn();
    hooks.useTimeMutation
      .mockReturnValueOnce({ isPending: true })
      .mockReturnValueOnce({ isError: true, reset });
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Changes were not saved.");
    expect(screen.getByRole("button", { name: "Save preferences" })).toBeEnabled();
    expect(screen.getByLabelText("Display name")).toBeDisabled();
    await user.click(screen.getByLabelText("Show time tracking"));
    expect(reset).toHaveBeenCalledOnce();
  });

  it("retries a failed query without disclosing stale membership", async () => {
    const refetch = vi.fn();
    const { user } = show("owner", {}, { isError: true, refetch });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load the workspace");
    expect(screen.queryByText("Family · UTC")).not.toBeInTheDocument();
    expect(screen.queryByText(messages.time.private)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("lets a non-member refresh after the owner has granted access", async () => {
    const refetch = vi.fn();
    const { user } = show("member", {}, { data: null, refetch });
    expect(screen.getByRole("status")).toHaveTextContent("Ask the owner to add you");
    expect(screen.getByText(messages.time.private)).toBeVisible();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("never exposes candidates or management actions to a member", async () => {
    const { user } = show("member");
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(screen.queryByRole("button", { name: "New team" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByText("@ana")).toBeInTheDocument();
    expect(screen.queryByText("ben@example.com")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add member" })).not.toBeInTheDocument();
  });

  it.each(["member", "guest"])(
    "applies the members-only team creation policy to a %s",
    async (role) => {
      const { user } = show(role, {
        workspace: { id: "w", name: "Org", time_zone: "UTC", team_creation_policy: "members" },
      });
      await user.click(screen.getByRole("tab", { name: "Teams" }));
      expect(screen.queryByRole("button", { name: "New team" }) !== null).toBe(role === "member");
      await user.click(screen.getByRole("tab", { name: "Members" }));
      expect(screen.queryByRole("button", { name: "Add member" })).not.toBeInTheDocument();
    },
  );

  it("counts active teammates and shows each person's own team badges", async () => {
    const { user } = show("admin", {
      teams: [home, work],
      links,
      members: [
        { ...ana, email: "ana@example.com" },
        { ...ana, id: "b", display_name: "ben", handle: "ben" },
        { ...ana, id: "past", display_name: "Jo", handle: "jo", status: "deactivated" },
      ],
    });
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(screen.getByRole("heading", { name: "2 teams" })).toBeVisible();
    expect(screen.queryByText("No teams are available yet.")).not.toBeInTheDocument();
    const [first, second] = screen.getAllByRole("listitem").map((row) => within(row));
    expect(first.getByText("1 member · Default")).toBeVisible();
    expect(second.getByText("1 member")).toBeVisible();
    await user.click(first.getByText("Home"));
    expect(first.getByText("@ana · ana@example.com")).toBeVisible();
    expect(first.queryByText("No visible members.")).not.toBeInTheDocument();
    expect(first.queryByText(/@ben|@jo/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByRole("heading", { name: "3 members" })).toBeVisible();
    const [me, ben] = screen.getAllByRole("listitem").map((row) => within(row));
    expect(me.getByText("You")).toBeVisible();
    expect(me.getByText("Ana")).toHaveTextContent("AnaYou");
    expect(ben.queryByText("You")).not.toBeInTheDocument();
    expect(ben.getByText("ben")).toBeVisible();
    expect(ben.getByText("B")).toBeVisible();
    expect(me.getByText("HOME")).toHaveClass("bg-teal-100");
    expect(ben.getByText("WORK")).toHaveClass("bg-blue-100");
    expect(ben.queryByText("HOME")).not.toBeInTheDocument();
  });

  it("shows a separate directory empty state even with a nonempty team list", async () => {
    const { user } = show("member", { members: [] });
    await user.click(screen.getByRole("tab", { name: "Members" }));
    expect(screen.getByRole("heading", { name: "0 members" })).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent("No visible members.");
  });

  it("normalizes the team key and rejects reserved names before saving", async () => {
    const { user, mutate, reset } = show();
    await user.click(screen.getByRole("tab", { name: "Teams" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New team" }));
    fireEvent.change(screen.getByLabelText("Team name"), { target: { value: " Work " } });
    const key = screen.getByLabelText("Team key");
    fireEvent.change(key, { target: { value: "adr" } });
    expect(key).toBeInvalid();
    fireEvent.change(key, { target: { value: "work" } });
    expect(key).toHaveValue("WORK");
    expect(reset).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create team" }));
    expect(mutate.mock.calls[0][0]).toEqual({ type: "createTeam", key: "WORK", name: "Work" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("clears the selection on a new partial search, even if the person still matches", async () => {
    const { user, mutate } = show("owner", {
      candidates: [{ email: "ben@example.com" }, { email: "ivy@example.com" }],
    });
    await user.click(screen.getByRole("tab", { name: "Members" }));
    await user.click(screen.getByRole("button", { name: "Add member" }));
    const dialog = within(screen.getByRole("dialog"));
    const search = dialog.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "unknown" } });
    expect(dialog.queryByRole("radio")).not.toBeInTheDocument();
    expect(dialog.getByText("No results found")).toBeVisible();
    const add = dialog.getByRole("button", { name: "Add" });
    await user.clear(search);
    const ben = dialog.getByRole("radio", { name: "ben@example.com" });
    expect(ben).not.toBeChecked();
    await user.click(ben);
    expect(ben).toBeChecked();
    expect(add).toBeEnabled();
    fireEvent.change(search, { target: { value: "  EN@EX  " } });
    expect(dialog.getByRole("radio")).toHaveAccessibleName("ben@example.com");
    expect(dialog.queryByText("No results found")).not.toBeInTheDocument();
    expect(dialog.getByRole("radio")).not.toBeChecked();
    expect(add).toBeDisabled();
    await user.click(dialog.getByRole("radio"));
    await user.click(add);
    expect(mutate.mock.calls[0][0]).toEqual({ type: "addMember", email: "ben@example.com" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("updates only the current member's preferences and preserves unchanged values", async () => {
    const { user, mutate } = show("member");
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: " Ana Smith " } });
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "ana-new" } });
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      type: "updateProfile",
      member_id: "m",
      display_name: "Ana Smith",
      handle: "ana-new",
    });
    await user.click(screen.getByLabelText("Closed tasks first"));
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    expect(mutate.mock.calls[1][0]).toEqual({
      type: "updatePreferences",
      closed_on_top: true,
      show_time_tracking: true,
      time_zone: null,
      default_team_id: "t",
    });
  });

  it("lets a newly added member override the workspace default team", async () => {
    const { user, mutate } = show("member", {
      settings: {
        time_zone: null,
        default_team_id: null,
        closed_on_top: false,
        show_time_tracking: true,
      },
    });
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    const team = screen.getByLabelText("Default team");
    expect(team).toHaveDisplayValue("Workspace default");
    await user.selectOptions(team, "t");
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      type: "updatePreferences",
      time_zone: null,
      default_team_id: "t",
      show_time_tracking: true,
      closed_on_top: false,
    });
  });

  it("limits choices to active joined teams and allows returning to workspace defaults", async () => {
    const { user, mutate } = show("member", {
      teams: [home, work, { ...work, id: "old", name: "Old", archived_at: "2026-01-01" }],
      links: [...links, { member_id: "m", team_id: "old" }],
      settings: {
        time_zone: "Europe/Paris",
        default_team_id: "t",
        closed_on_top: true,
        show_time_tracking: false,
      },
    });
    const reset = vi.fn();
    hooks.useTimeMutation.mockReturnValueOnce({ isSuccess: true, reset });
    await user.click(screen.getByRole("tab", { name: "My profile" }));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");
    fireEvent.change(screen.getByLabelText("Handle"), { target: { value: "anax" } });
    expect(reset).toHaveBeenCalledOnce();
    const zone = screen.getByLabelText<HTMLInputElement>("Time zone");
    expect(zone).toHaveValue("Europe/Paris");
    expect(zone).toHaveAccessibleDescription("Leave empty to use UTC.");
    expect(Array.from(zone.list?.options ?? [], (o) => o.value)).toEqual(
      expect.arrayContaining(["UTC", "Europe/Paris"]),
    );
    const team = screen.getByLabelText("Default team");
    expect(team).toHaveDisplayValue("Home");
    expect(
      within(team)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Workspace default", "Home"]);
    await user.selectOptions(team, "");
    fireEvent.change(zone, { target: { value: "  Europe/Berlin  " } });
    await user.click(screen.getByRole("button", { name: "Save preferences" }));
    expect(mutate.mock.calls[0][0]).toEqual({
      type: "updatePreferences",
      closed_on_top: true,
      show_time_tracking: false,
      time_zone: "Europe/Berlin",
      default_team_id: null,
    });
  });
});
