import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import TimeLayout from "./layout";
import TimePage from "./page";

const hooks = vi.hoisted(() => ({ useTimeWorkspace: vi.fn(), useTimeMutation: vi.fn() }));
vi.mock("@/hooks/use-time-workspace", () => hooks);
vi.mock("@/hooks/use-time-live-updates", () => ({ useTimeLiveUpdates: () => undefined }));
vi.mock("./time-inbox", () => ({
  TimeInbox: ({ open }: { open: boolean }) => (open ? <h2>Inbox opened</h2> : null),
}));
vi.mock("./today", () => ({ TimeToday: () => <h2>Day plan</h2> }));
vi.mock("./time-reports", () => ({ TimeReports: () => <h2>Time reports</h2> }));
vi.mock("./tracking-timer", () => ({
  TrackingTimerProvider: ({ children }: { children: React.ReactNode }) => children,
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

function show(role = "owner", overrides = {}, state = {}) {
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
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <TimePage />
    </NextIntlClientProvider>,
  );
  return { user: userEvent.setup(), mutate, reset };
}

describe("Time workspace", () => {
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
